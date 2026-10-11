import { describe, expect, it } from 'vitest'

import {
  TEMPLATE_IDENTITY,
  type Identity,
  type RewriteSpec,
  applyRewrite,
  buildRewriteSpecs,
  residuePatterns,
  rewriteProject,
  scanResidue,
} from '../src/identity.js'

const NEW: Identity = {
  workerName: 'acme-app',
  dbName: 'acme-db',
  dbId: 'aaaaaaaa-1111-2222-3333-444444444444',
  bucketName: 'acme-assets',
  origin: 'https://acme-app.acme-sub.workers.dev',
  originHost: 'acme-app.acme-sub.workers.dev',
}

const CF_CONFIG_SNIPPET = `export default defineConfig({
  worker: {
    name: "tanship-template-1",
    compatibilityDate: "2026-07-16",
    entrypoint: "./src/server.ts",
    env: {
      DB: bindings.d1({
        name: "tanship-template-1",
        id: "2394e152-1427-4299-9d68-52e7044a349d",
      }),
      ASSETS_R2: bindings.r2({
        name: "tanship-template-1-assets",
      }),
    },
  },
})
`

const DEPLOY_CHECK_SNIPPET = `const PRODUCTION_WORKER_NAME = 'tanship-template-1'
const PRODUCTION_DATABASE_NAME = 'tanship-template-1'
const PRODUCTION_DATABASE_ID = '2394e152-1427-4299-9d68-52e7044a349d'
`

const PRODUCTION_SCRIPT_SNIPPET = `function createSecretsFile(env) {
  const directory = mkdtempSync(join(tmpdir(), 'tanship-template-1-deploy-'))
  return directory
}
`

const PACKAGE_JSON_SNIPPET = `    "db:migrate:local": "cf d1 migrations apply 2394e152-1427-4299-9d68-52e7044a349d --local --persist-to .cloudflare/state",
    "db:migrate:remote": "cf d1 migrations apply 2394e152-1427-4299-9d68-52e7044a349d",`

const BASE_URL_SNIPPET = `const PRODUCTION_BASE_URL = 'https://tanship-template-1.pang3fan.workers.dev'
`

const ORIGIN_FIXTURE = `function signUpRequest(
  body: Record<string, unknown>,
  origin = 'https://tanship-template-1.pang3fan.workers.dev',
) {
  return new Request('https://tanship-template-1.pang3fan.workers.dev/api/auth/sign-up/email', {
    method: 'POST',
  })
}
`

const PREFLIGHT_FIXTURE = `const validConfig = {
  worker: {
    name: 'tanship-template-1',
    workersDev: true,
    env: {
      DB: { type: 'd1', name: 'tanship-template-1', id: '2394e152-1427-4299-9d68-52e7044a349d' },
    },
  },
}

it('requires the production Worker name to be tanship-template-1', () => {
  const workerConfig = { ...validConfig, worker: { ...validConfig.worker, name: 'tanship' } }
})

it('requires a DB binding with a real UUID database id', () => {
      config: { worker: { env: { DB: { type: 'd1', name: 'tanship-template-1', id: 'not-an-id' } } } },
})

it('requires the DB binding database name to be tanship-template-1', () => {
            DB: { type: 'd1', name: 'tanship', id: '2394e152-1427-4299-9d68-52e7044a349d' },
})

it('requires the DB binding to use the production tanship-template-1 database id', () => {
            DB: { type: 'd1', name: 'tanship-template-1', id: '0dd01623-205b-46ab-a854-7bb252d195f0' },
})
`

const README_FIXTURE = `The first deployment uses the existing Cloudflare Worker and D1 database named \`tanship-template-1\` from \`cloudflare.config.ts\`.

5. Verify \`https://tanship-template-1.pang3fan.workers.dev\` and its core routes. Inspect Worker logs with:

   \`\`\`bash
   npx wrangler tail tanship-template-1
   \`\`\`

\`tanship-template-1.pang3fan.workers.dev\` is the canonical production origin.
`

const AGENTS_FIXTURE = `- **Setup:** Create an R2 bucket (e.g., \`tanship-template-1-assets\`) in the Cloudflare Dashboard.
- **cf cannot stream live logs**; tail on demand with \`npx wrangler tail tanship-template-1\` (see README).
`

function specFor(specs: RewriteSpec[], file: string): RewriteSpec {
  const spec = specs.find((s) => s.file === file)
  expect(spec, `no rewrite spec for ${file}`).toBeTruthy()
  return spec as RewriteSpec
}

function rewriteFixture(specs: RewriteSpec[], file: string, content: string): string {
  return applyRewrite(content, specFor(specs, file).rules, file).content
}

describe('buildRewriteSpecs + applyRewrite', () => {
  const specs = buildRewriteSpecs(NEW)

  it('covers the full plan §3 Step 5 file list', () => {
    const files = specs.map((s) => s.file)
    expect(files).toContain('cloudflare.config.ts')
    expect(files).toContain('scripts/cloudflare-env.mjs')
    expect(files).toContain('scripts/build-cloudflare.mjs')
    expect(files).toContain('scripts/deploy-check.mjs')
    expect(files).toContain('package.json')
    expect(files).toContain('src/tests/cloudflare-build.test.ts')
    expect(files).toContain('src/tests/cloudflare-env-sync.test.ts')
    expect(files).toContain('src/tests/deploy-preflight.test.ts')
    expect(files).toContain('src/tests/analytics-host.test.tsx')
    expect(files).toContain('src/tests/auth-handler-identity.test.ts')
    expect(files).toContain('README.md')
    expect(files).toContain('src/server/AGENTS.md')
    expect(files).toContain('scripts/deploy-production.mjs')
    // .env is generated in Step 6, not rewritten in Step 5
    expect(files).not.toContain('.env')
  })

  it('rewrites cloudflare.config.ts: worker name, DB name+id, R2 bucket', () => {
    const out = rewriteFixture(specs, 'cloudflare.config.ts', CF_CONFIG_SNIPPET)
    expect(out).toContain('    name: "acme-app",\n    compatibilityDate: "2026-07-16",')
    expect(out).toContain('        name: "acme-db",\n        id: "aaaaaaaa-1111-2222-3333-444444444444",')
    expect(out).toContain('        name: "acme-assets",')
    expect(out).not.toContain(TEMPLATE_IDENTITY.workerName)
    expect(out).not.toContain(TEMPLATE_IDENTITY.dbId)
    expect(out).toContain('compatibilityDate: "2026-07-16"')
  })

  it('rewrites deploy-check.mjs production constants', () => {
    const out = rewriteFixture(specs, 'scripts/deploy-check.mjs', DEPLOY_CHECK_SNIPPET)
    expect(out).toContain("const PRODUCTION_WORKER_NAME = 'acme-app'")
    expect(out).toContain("const PRODUCTION_DATABASE_NAME = 'acme-db'")
    expect(out).toContain("const PRODUCTION_DATABASE_ID = 'aaaaaaaa-1111-2222-3333-444444444444'")
  })

  it('rewrites PRODUCTION_BASE_URL in env + build scripts', () => {
    for (const file of ['scripts/cloudflare-env.mjs', 'scripts/build-cloudflare.mjs']) {
      const out = rewriteFixture(
        specs,
        file,
        `const PRODUCTION_BASE_URL = '${TEMPLATE_IDENTITY.origin}'\n`,
      )
      expect(out).toContain(`const PRODUCTION_BASE_URL = '${NEW.origin}'`)
    }
  })

  it('rewrites both db:migrate ids in package.json', () => {
    const out = rewriteFixture(specs, 'package.json', PACKAGE_JSON_SNIPPET)
    expect(out.match(/aaaaaaaa-1111-2222-3333-444444444444/g)?.length).toBe(2)
    expect(out).not.toContain(TEMPLATE_IDENTITY.dbId)
  })

  it('rewrites the deploy tmp prefix in deploy-production.mjs', () => {
    const out = rewriteFixture(specs, 'scripts/deploy-production.mjs', PRODUCTION_SCRIPT_SNIPPET)
    expect(out).toContain("mkdtempSync(join(tmpdir(), 'acme-app-deploy-'))")
    expect(out).not.toContain('tanship-template-1-deploy-')
  })

  it('rewrites origin fixtures in test files', () => {
    const out = rewriteFixture(specs, 'src/tests/auth-handler-identity.test.ts', ORIGIN_FIXTURE)
    expect(out.match(/acme-app\.acme-sub\.workers\.dev/g)?.length).toBe(2)
    expect(out).not.toContain(TEMPLATE_IDENTITY.origin)
  })

  it('rewrites deploy-preflight fixtures: DB-name contexts, ids, then worker name; negative fixture `tanship` untouched', () => {
    const out = rewriteFixture(specs, 'src/tests/deploy-preflight.test.ts', PREFLIGHT_FIXTURE)
    expect(out).toContain("name: 'acme-app',")
    expect(out).toContain("DB: { type: 'd1', name: 'acme-db', id: 'aaaaaaaa-1111-2222-3333-444444444444' }")
    expect(out).toContain("id: 'not-an-id'")
    expect(out).toContain("name: 'tanship'")
    expect(out).toContain("id: '0dd01623-205b-46ab-a854-7bb252d195f0'")
    expect(out).toContain("name: 'acme-db', id: 'not-an-id'")
    expect(out).not.toContain(TEMPLATE_IDENTITY.workerName)
    expect(out).not.toContain(TEMPLATE_IDENTITY.dbId)
  })

  it('rewrites README: origin host first, then remaining names', () => {
    const out = rewriteFixture(specs, 'README.md', README_FIXTURE)
    expect(out).toContain('named `acme-app` from `cloudflare.config.ts`')
    expect(out).toContain('`https://acme-app.acme-sub.workers.dev`')
    expect(out).toContain('npx wrangler tail acme-app')
    expect(out).toContain('`acme-app.acme-sub.workers.dev` is the canonical production origin')
    expect(out).not.toContain(TEMPLATE_IDENTITY.workerName)
    expect(out).not.toContain(TEMPLATE_IDENTITY.originHost)
  })

  it('README bucket mention: rewritten when present (future-proof), optional when absent', () => {
    const withBucket = README_FIXTURE.replace(
      '`tanship-template-1` from',
      '`tanship-template-1` (bucket `tanship-template-1-assets`) from',
    )
    const rewritten = rewriteFixture(specs, 'README.md', withBucket)
    expect(rewritten).toContain('`acme-assets`')
    expect(rewritten).not.toContain(TEMPLATE_IDENTITY.bucketName)
    // absent stays silent — no strict failure, no residue (bucket prefix never
    // leaks because the optional rule runs BEFORE the bare-name rule)
    const summary = applyRewrite(README_FIXTURE, specFor(specs, 'README.md').rules, 'README.md')
    expect(summary.applied.some((a) => a.label.includes('R2 bucket example'))).toBe(true)
  })

  it('rewrites AGENTS.md bucket example before bare worker name', () => {
    const out = rewriteFixture(specs, 'src/server/AGENTS.md', AGENTS_FIXTURE)
    expect(out).toContain('`acme-assets`')
    expect(out).toContain('npx wrangler tail acme-app')
    expect(out).not.toContain(TEMPLATE_IDENTITY.workerName)
  })

  it('errors when a pattern is not found (找不到即报错)', () => {
    expect(() => rewriteFixture(specs, 'cloudflare.config.ts', 'name: "something-else"')).toThrow()
    expect(() => rewriteFixture(specs, 'package.json', 'no ids here')).toThrow()
  })

  it('error message names the file and the missing label', () => {
    try {
      rewriteFixture(specs, 'package.json', 'no ids here')
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as Error).message).toContain('package.json')
    }
  })

  it('resume mode: an already-applied rule counts as satisfied, a genuinely bad file still fails', () => {
    const fullyRewritten = PACKAGE_JSON_SNIPPET.split(TEMPLATE_IDENTITY.dbId).join(NEW.dbId)
    const ok = applyRewrite(
      fullyRewritten,
      specFor(specs, 'package.json').rules,
      'package.json',
      { resumeMode: true },
    )
    expect(ok.applied[0]?.label).toContain('already applied')
    // not rewritten, not matching `to` → still fails in resume mode
    expect(() =>
      applyRewrite('nothing here', specFor(specs, 'package.json').rules, 'package.json', { resumeMode: true }),
    ).toThrow()
  })

  it('resume-mode rewriteProject on a temp tree applies once, then a second pass is a clean no-op', () => {
    const dir = makeTempProject({
      'cloudflare.config.ts': CF_CONFIG_SNIPPET,
      'scripts/cloudflare-env.mjs': BASE_URL_SNIPPET,
      'scripts/build-cloudflare.mjs': BASE_URL_SNIPPET,
      'scripts/deploy-check.mjs': DEPLOY_CHECK_SNIPPET,
      'package.json': PACKAGE_JSON_SNIPPET,
      'scripts/deploy-production.mjs': PRODUCTION_SCRIPT_SNIPPET,
      'src/tests/cloudflare-build.test.ts': ORIGIN_FIXTURE,
      'src/tests/cloudflare-env-sync.test.ts': ORIGIN_FIXTURE,
      'src/tests/deploy-preflight.test.ts': PREFLIGHT_FIXTURE,
      'src/tests/analytics-host.test.tsx': ORIGIN_FIXTURE,
      'src/tests/auth-handler-identity.test.ts': ORIGIN_FIXTURE,
      'README.md': README_FIXTURE,
      'src/server/AGENTS.md': AGENTS_FIXTURE,
    })
    rewriteProject(dir, NEW, { resumeMode: true })
    const second = rewriteProject(dir, NEW, { resumeMode: true })
    expect(second.find((s) => s.file === 'cloudflare.config.ts')?.applied.every((a) => a.label.includes('already applied'))).toBe(true)
    expect(scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))).toHaveLength(0)
  })
})

describe('scanResidue', () => {
  it('finds leftovers of worker name, db id and origin host', () => {
    const dir = makeTempProject({
      'cloudflare.config.ts': CF_CONFIG_SNIPPET,
      'scripts/cloudflare-env.mjs': `const PRODUCTION_BASE_URL = '${TEMPLATE_IDENTITY.origin}'\n`,
    })
    const matches = scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))
    expect(matches.length).toBeGreaterThanOrEqual(3)
    expect(matches.some((m) => m.file.endsWith('cloudflare.config.ts') && m.pattern === TEMPLATE_IDENTITY.workerName)).toBe(true)
    expect(matches.some((m) => m.pattern === TEMPLATE_IDENTITY.dbId)).toBe(true)
    expect(matches.some((m) => m.pattern === TEMPLATE_IDENTITY.originHost)).toBe(true)
  })

  it('does not flag the @pang3fan-creator dependency (bare pang3fan is not a pattern)', () => {
    const dir = makeTempProject({
      'package.json': JSON.stringify({ dependencies: { '@pang3fan-creator/analytics-kit': '^0.5.0' } }),
    })
    const matches = scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))
    expect(matches).toHaveLength(0)
  })

  it('passes on a fully rewritten project and skips ignored dirs', () => {
    const dir = makeTempProject({
      'README.md': 'clean, uses acme-app',
      'node_modules/pkg/index.js': `${TEMPLATE_IDENTITY.workerName} inside node_modules must be ignored`,
    })
    const matches = scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))
    expect(matches).toHaveLength(0)
  })
})

// --- tiny temp-tree helper -------------------------------------------------
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

const tempDirs: string[] = []

function makeTempProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'tanship-identity-'))
  tempDirs.push(dir)
  for (const [file, content] of Object.entries(files)) {
    const full = join(dir, file)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  return dir
}

process.on?.('exit', () => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
