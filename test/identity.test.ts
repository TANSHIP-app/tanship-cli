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

// The template keeps its Cloudflare resource identity in `.env` (Step 6 writes
// it). What is left in checked-in files is the shipped D1 id in two test
// fixtures and the shipped origin in two more — both are rewritten here.
const DB_ID_FIXTURE = `const DATABASE_ID = '2394e152-1427-4299-9d68-52e7044a349d'

const resources = { databaseId: '2394e152-1427-4299-9d68-52e7044a349d' }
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

  it('rewrites only the files that still carry shipped identity', () => {
    expect(specs.map((s) => s.file)).toEqual([
      'src/tests/cloudflare-env-sync.test.ts',
      'src/tests/deploy-preflight.test.ts',
      'src/tests/analytics-host.test.tsx',
      'src/tests/auth-handler-identity.test.ts',
      'README.md',
      'src/server/AGENTS.md',
    ])
    // the resource identity lives in .env now: config and deploy scripts read
    // it through scripts/cloudflare-resources.mjs and carry no literals
    expect(specs.map((s) => s.file)).not.toContain('cloudflare.config.ts')
    expect(specs.map((s) => s.file)).not.toContain('scripts/deploy-check.mjs')
    expect(specs.map((s) => s.file)).not.toContain('package.json')
    // .env is generated in Step 6, not rewritten in Step 5
    expect(specs.map((s) => s.file)).not.toContain('.env')
  })

  it('rewrites every D1 id left in test fixtures', () => {
    for (const file of ['src/tests/cloudflare-env-sync.test.ts', 'src/tests/deploy-preflight.test.ts']) {
      const out = rewriteFixture(specs, file, DB_ID_FIXTURE)
      expect(out.match(/aaaaaaaa-1111-2222-3333-444444444444/g)?.length).toBe(2)
      expect(out).not.toContain(TEMPLATE_IDENTITY.dbId)
    }
  })

  it('rewrites origin fixtures in test files', () => {
    for (const file of ['src/tests/analytics-host.test.tsx', 'src/tests/auth-handler-identity.test.ts']) {
      const out = rewriteFixture(specs, file, ORIGIN_FIXTURE)
      expect(out.match(/acme-app\.acme-sub\.workers\.dev/g)?.length).toBe(2)
      expect(out).not.toContain(TEMPLATE_IDENTITY.origin)
    }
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
    expect(() => rewriteFixture(specs, 'README.md', 'nothing from the template here')).toThrow()
    expect(() => rewriteFixture(specs, 'src/tests/deploy-preflight.test.ts', 'no ids here')).toThrow()
  })

  it('error message names the file and the missing label', () => {
    try {
      rewriteFixture(specs, 'src/tests/deploy-preflight.test.ts', 'no ids here')
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as Error).message).toContain('src/tests/deploy-preflight.test.ts')
    }
  })

  it('resume mode: an already-applied rule counts as satisfied, a genuinely bad file still fails', () => {
    const file = 'src/tests/deploy-preflight.test.ts'
    const fullyRewritten = DB_ID_FIXTURE.split(TEMPLATE_IDENTITY.dbId).join(NEW.dbId)
    const ok = applyRewrite(fullyRewritten, specFor(specs, file).rules, file, { resumeMode: true })
    expect(ok.applied[0]?.label).toContain('already applied')
    // not rewritten, not matching `to` → still fails in resume mode
    expect(() =>
      applyRewrite('nothing here', specFor(specs, file).rules, file, { resumeMode: true }),
    ).toThrow()
  })

  it('resume-mode rewriteProject on a temp tree applies once, then a second pass is a clean no-op', () => {
    const dir = makeTempProject({
      'src/tests/cloudflare-env-sync.test.ts': DB_ID_FIXTURE,
      'src/tests/deploy-preflight.test.ts': DB_ID_FIXTURE,
      'src/tests/analytics-host.test.tsx': ORIGIN_FIXTURE,
      'src/tests/auth-handler-identity.test.ts': ORIGIN_FIXTURE,
      'README.md': README_FIXTURE,
      'src/server/AGENTS.md': AGENTS_FIXTURE,
    })
    rewriteProject(dir, NEW, { resumeMode: true })
    const second = rewriteProject(dir, NEW, { resumeMode: true })
    expect(second.find((s) => s.file === 'src/tests/deploy-preflight.test.ts')?.applied.every((a) => a.label.includes('already applied'))).toBe(true)
    expect(scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))).toHaveLength(0)
  })
})

describe('scanResidue', () => {
  it('finds leftovers of worker name, db id and origin host', () => {
    const dir = makeTempProject({
      'README.md': README_FIXTURE,
      'src/tests/deploy-preflight.test.ts': DB_ID_FIXTURE,
    })
    const matches = scanResidue(dir, residuePatterns(TEMPLATE_IDENTITY))
    expect(matches.length).toBeGreaterThanOrEqual(3)
    expect(matches.some((m) => m.file === 'README.md' && m.pattern === TEMPLATE_IDENTITY.workerName)).toBe(true)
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
