import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import type { Identity, ResidueMatch, RewriteRule, RewriteSpec } from './identity-core.js'
import { TEMPLATE_IDENTITY } from './identity-core.js'

export { TEMPLATE_IDENTITY, residuePatterns } from './identity-core.js'
export type { Identity, RewriteRule, RewriteSpec, ResidueMatch } from './identity-core.js'

export interface AppliedRule {
  label: string
  count: number
}

function baseLine(origin: string): string {
  return `const PRODUCTION_BASE_URL = '${origin}'`
}

interface ConfigSnippets {
  d1Block: string
  r2Block: string
  workerNameLine: string
}

function configSnippets(dbName: string, dbId: string, bucketName: string, workerName: string): ConfigSnippets {
  return {
    d1Block: [
      '      DB: bindings.d1({',
      `        name: "${dbName}",`,
      `        id: "${dbId}",`,
      '      }),',
    ].join('\n'),
    r2Block: [
      '      ASSETS_R2: bindings.r2({',
      `        name: "${bucketName}",`,
      '      }),',
    ].join('\n'),
    workerNameLine: [
      `    name: "${workerName}",`,
      '    compatibilityDate: "2026-07-16",',
    ].join('\n'),
  }
}

/**
 * The full identity surface (plan §3 Step 5, verified against the template).
 * Sequential exact-literal replacement. Order matters: longer contexts
 * (origin host, bucket, DB block) must be rewritten before the bare template
 * worker/database name.
 */
export function buildRewriteSpecs(identity: Identity): RewriteSpec[] {
  const t = TEMPLATE_IDENTITY
  const old = configSnippets(t.dbName, t.dbId, t.bucketName, t.workerName)
  const neu = configSnippets(identity.dbName, identity.dbId, identity.bucketName, identity.workerName)

  return [
    {
      file: 'cloudflare.config.ts',
      rules: [
        { label: 'D1 binding name + id', from: old.d1Block, to: neu.d1Block },
        { label: 'R2 bucket name', from: old.r2Block, to: neu.r2Block },
        { label: 'worker name', from: old.workerNameLine, to: neu.workerNameLine },
      ],
    },
    {
      file: 'scripts/cloudflare-env.mjs',
      rules: [{ label: 'PRODUCTION_BASE_URL', from: baseLine(t.origin), to: baseLine(identity.origin) }],
    },
    {
      file: 'scripts/build-cloudflare.mjs',
      rules: [{ label: 'PRODUCTION_BASE_URL', from: baseLine(t.origin), to: baseLine(identity.origin) }],
    },
    {
      file: 'scripts/deploy-check.mjs',
      rules: [
        { label: 'PRODUCTION_WORKER_NAME', from: `const PRODUCTION_WORKER_NAME = '${t.workerName}'`, to: `const PRODUCTION_WORKER_NAME = '${identity.workerName}'` },
        { label: 'PRODUCTION_DATABASE_NAME', from: `const PRODUCTION_DATABASE_NAME = '${t.dbName}'`, to: `const PRODUCTION_DATABASE_NAME = '${identity.dbName}'` },
        { label: 'PRODUCTION_DATABASE_ID', from: `const PRODUCTION_DATABASE_ID = '${t.dbId}'`, to: `const PRODUCTION_DATABASE_ID = '${identity.dbId}'` },
      ],
    },
    {
      file: 'package.json',
      rules: [{ label: 'db:migrate D1 ids', from: t.dbId, to: identity.dbId }],
    },
    {
      file: 'scripts/deploy-production.mjs',
      rules: [{ label: 'secrets tmpdir prefix', from: `${t.workerName}-deploy-`, to: `${identity.workerName}-deploy-` }],
    },
    {
      file: 'src/tests/cloudflare-build.test.ts',
      rules: [{ label: 'origin fixtures', from: t.origin, to: identity.origin }],
    },
    {
      file: 'src/tests/cloudflare-env-sync.test.ts',
      rules: [{ label: 'origin fixture', from: t.origin, to: identity.origin }],
    },
    {
      file: 'src/tests/deploy-preflight.test.ts',
      rules: [
        { label: 'DB-name fixture contexts', from: `type: 'd1', name: '${t.dbName}'`, to: `type: 'd1', name: '${identity.dbName}'` },
        { label: 'correct DB id fixtures', from: `id: '${t.dbId}'`, to: `id: '${identity.dbId}'` },
        { label: 'worker name + test descriptions', from: t.workerName, to: identity.workerName },
      ],
    },
    {
      file: 'src/tests/analytics-host.test.tsx',
      rules: [{ label: 'origin fixture', from: t.origin, to: identity.origin }],
    },
    {
      file: 'src/tests/auth-handler-identity.test.ts',
      rules: [{ label: 'origin fixtures', from: t.origin, to: identity.origin }],
    },
    {
      file: 'README.md',
      rules: [
        { label: 'canonical origin host', from: t.originHost, to: identity.originHost },
        { label: 'R2 bucket example', from: t.bucketName, to: identity.bucketName, optional: true },
        { label: 'worker/db/tail name', from: t.workerName, to: identity.workerName },
      ],
    },
    {
      file: 'src/server/AGENTS.md',
      rules: [
        { label: 'R2 bucket example', from: t.bucketName, to: identity.bucketName },
        { label: 'tail name', from: t.workerName, to: identity.workerName },
      ],
    },
  ]
}

// engine ----------------------------------------------------------------------

function patternPreview(value: string): string {
  const preview = value.length > 72 ? `${value.slice(0, 72)}…` : value
  return JSON.stringify(preview)
}

export interface ApplyOptions {
  /**
   * Resume mode: a pattern that is already replaced (its `to` value present)
   * counts as satisfied instead of failing. Strict 默认 (fresh run) per plan:
   * 找到即改，找不到即报错.
   */
  resumeMode?: boolean
}

export function applyRewrite(content: string, rules: RewriteRule[], fileName = '', options: ApplyOptions = {}): { content: string; applied: AppliedRule[] } {
  let current = content
  const applied: AppliedRule[] = []
  for (const rule of rules) {
    const parts = current.split(rule.from)
    const count = parts.length - 1
    if (count === 0) {
      if (options.resumeMode && current.includes(rule.to)) {
        applied.push({ label: `${rule.label} (already applied)`, count: 0 })
        continue
      }
      if (rule.optional) {
        applied.push({ label: `${rule.label} (absent — optional)`, count: 0 })
        continue
      }
      const where = fileName ? ` in ${fileName}` : ''
      throw new Error(
        `Identity rewrite failed${where}: template no longer contains the expected ${JSON.stringify(rule.label)} (pattern ${patternPreview(rule.from)}). Template contract changed?`,
      )
    }
    current = parts.join(rule.to)
    applied.push({ label: rule.label, count })
  }
  return { content: current, applied }
}

export interface RewriteSummary {
  file: string
  applied: AppliedRule[]
}

/** Apply all specs to the real project tree; a missing file = contract drift = error. */
export function rewriteProject(root: string, identity: Identity, options: { resumeMode?: boolean } = {}): RewriteSummary[] {
  const specs = buildRewriteSpecs(identity)
  const summaries: RewriteSummary[] = []
  for (const spec of specs) {
    const path = join(root, spec.file)
    if (!existsSync(path)) {
      throw new Error(`Template contract drift: expected file is missing from the cloned project: ${spec.file}`)
    }
    const before = readFileSync(path, 'utf8')
    const { content, applied } = applyRewrite(before, spec.rules, spec.file, options)
    if (!options.resumeMode && content === before) {
      throw new Error(`Identity rewrite had no effect for ${spec.file}: template contract changed?`)
    }
    if (content !== before) {
      writeFileSync(path, content, 'utf8')
    }
    summaries.push({ file: spec.file, applied })
  }
  return summaries
}

// residue scan ----------------------------------------------------------------

export interface ScanOptions {
  skipDirs?: string[]
  maxFileBytes?: number
}

const DEFAULT_SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', '.cloudflare', '.tanship', '.wrangler',
  'playwright-report', 'test-results', '.nitro', '.tanstack', '.output',
  '.vinxi', '.superpowers', '.vscode', '.pi', '.opencode', 'docs', '.venv',
])

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx', '.html',
  '.css', '.scss', '.yml', '.yaml', '.txt', '.csv', '.sql', '.svg', '.xml',
])

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.woff', '.woff2',
  '.ttf', '.otf', '.eot', '.zip', '.gz', '.mp4', '.mp3', '.wasm', '.pdf',
])

/**
 * Residue scan across the project tree. Reports file:line + matched pattern
 * only — never file content, because the tree may hold `.env` secrets.
 * Precise patterns only: bare `pang3fan` is banned as a pattern so the
 * dependency name `@pang3fan-creator/analytics-kit` is never mis-hit.
 */
export function scanResidue(root: string, patterns: string[], options: ScanOptions = {}): ResidueMatch[] {
  const skip = new Set([...DEFAULT_SKIP_DIRS, ...(options.skipDirs ?? [])])
  const maxBytes = options.maxFileBytes ?? 2_000_000
  const matches: ResidueMatch[] = []

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue
        walk(join(dir, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      const dot = entry.name.lastIndexOf('.')
      const ext = dot > 0 ? entry.name.slice(dot).toLowerCase() : ''
      if (BINARY_EXTENSIONS.has(ext)) continue
      if (ext !== '' && !TEXT_EXTENSIONS.has(ext)) continue
      const full = join(dir, entry.name)
      if (statSync(full).size > maxBytes) continue
      const rel = relative(root, full).split(sep).join('/')
      const lines = readFileSync(full, 'utf8').split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]
        if (line === undefined) continue
        for (const pattern of patterns) {
          if (line.includes(pattern)) {
            matches.push({ file: rel, line: index + 1, pattern })
          }
        }
      }
    }
  }

  walk(root)
  return matches
}
