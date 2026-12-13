import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { firstProductionDeploy, pollOrigin } from './deploy.js'
import { buildEnvUpdates, assertNotBanned, generatePlaceholder, generateSecrets, renderEnv } from './envfile.js'
import { commitAndCreateRepo, ensureGitIdentity, setGitIdentityLocal } from './github.js'
import { residuePatterns, rewriteProject, scanResidue, TEMPLATE_IDENTITY } from './identity.js'
import { runD1Migrations } from './migrate.js'
import { cfEnv, run } from './proc.js'
import { buildOverview, collectAnswers, confirmProceed, type Collected } from './prompts.js'
import { ensureD1, ensureR2, fetchSubdomain, R2NameTakenGlobally } from './resources.js'
import { buildReport } from './report.js'
import { readState, writeState } from './state.js'
import { STEPS, TEMPLATE_REPO, type State } from './types.js'

export interface FlowOptions {
  cwd: string
  seedName?: string
  dryRun: boolean
  /** replayable automation: skip the questionnaire and take answers from a JSON file */
  answersFile?: string
  log: (message: string) => void
}

export class FlowError extends Error {
  constructor(readonly step: number, message: string) {
    super(message)
    this.name = 'FlowError'
  }
}

export function stepName(step: number): string {
  const names = [
    'preflight', 'answers', 'clone', 'install', 'resources', 'rewrite',
    'env', 'migrate', 'deploy', 'github', 'report', 'done',
  ]
  return names[step] ?? 'unknown'
}

export async function runCreateFlow(options: FlowOptions): Promise<void> {
  const { log } = options

  // ── Step 0: preflight ──────────────────────────────────────────────────
  const { runPreflightChecks } = await import('./preflight.js')
  const checks = await runPreflightChecks({ env: process.env })
  for (const check of checks) {
    log(`${check.ok ? '✔' : '✘'} ${check.name}`)
    if (!check.ok) log(`   ↳ ${check.hint}`)
  }
  const failed = checks.filter((check) => !check.ok)
  if (failed.length > 0) {
    throw new FlowError(STEPS.PREFLIGHT, 'Preflight failed — fix the items above and rerun. Nothing was created.')
  }

  // ── Step 1: questionnaire + overview + single confirm ─────────────────
  let collected: Collected
  if (options.answersFile) {
    const { loadAnswersFile } = await import('./answers.js')
    const file = loadAnswersFile(options.answersFile)
    collected = {
      answers: file.answers,
      providerInput: file.providerInput,
      resendApiKey: file.resendApiKey,
      googleInput: file.googleInput,
    }
    log('Answers loaded from file (replayable automation mode).')
  } else {
    collected = await collectAnswers({ ghLogin: ghLoginFallback }, options.seedName)
  }
  log(buildOverview(collected))
  if (!await confirmProceed()) {
    throw new FlowError(STEPS.ANSWERS, 'Declined at the overview. Nothing was created.')
  }

  if (options.dryRun) {
    log('Dry-run complete: Steps 0–1 simulated; zero resources created, zero files written.')
    return
  }

  const projectDir = join(options.cwd, collected.answers.dirName)
  if (existsSync(projectDir)) {
    throw new FlowError(STEPS.CLONE, `Target directory already exists: ${projectDir}. Move it aside or pick another name.`)
  }

  // name-collision guard: identical names would break the residue scan by design
  if (
    collected.answers.workerName === TEMPLATE_IDENTITY.workerName
    || collected.answers.dbName === TEMPLATE_IDENTITY.workerName
    || collected.answers.bucketName === TEMPLATE_IDENTITY.bucketName
  ) {
    throw new FlowError(STEPS.ANSWERS, 'Names must differ from the template identity (tanship-template-1 / tanship-template-1-assets). Pick distinct names.')
  }

  await runPipeline({ cwd: options.cwd, projectDir, state: freshState(collected.answers), collected, log, usingAnswersFile: options.answersFile !== undefined })
}

export async function runResumeFlow(options: FlowOptions): Promise<void> {
  const { log } = options
  const existing = findResumableState(options.cwd)
  if (!existing) {
    throw new FlowError(STEPS.CLONE, 'No resumable run found (no .tanship/state.json in the current directory or its subdirectories).')
  }
  const { projectDir, state } = existing
  log(`Resuming at step ${state.step} (${stepName(state.step)}) for project ${projectDir}`)

  let collected = reCollectedFor(state)
  if (state.step <= STEPS.ENV) {
    // env step itself is the last consumer of pasted secrets
    if (options.answersFile) {
      // replayable resume: secrets were never written to disk yet (.env
      // appears in Step 6) and state must stay secretless
      const { loadAnswersFile } = await import('./answers.js')
      const file = loadAnswersFile(options.answersFile)
      // runPipeline consumes NAME fields from state.answers — merge back and
      // persist so the documented “edit bucketName + rerun” recovery actually
      // reaches Step 4 (OpenCode review round-2 catch: merged answers used to
      // live only in `collected`, which the pipeline never reads)
      state.answers = { ...state.answers, ...file.answers }
      writeState(projectDir, state)
      collected = {
        providerInput: file.providerInput,
        resendApiKey: file.resendApiKey,
        googleInput: file.googleInput,
        answers: state.answers,
      }
      log('Answers loaded from file (replayable resume mode) — renamed fields persisted to state.')
    } else {
      // secrets were never written to disk yet and state must stay secretless
      // — re-paste, pre-filled with the saved answers
      log('Secrets only ever live in .env (still unwritten at this point) — paste them once more.')
      const again = await collectAnswers({ ghLogin: ghLoginFallback }, state.answers.projectName)
      // same merge-back: interactive renames must survive the resume too
      state.answers = { ...state.answers, ...again.answers }
      writeState(projectDir, state)
      collected = {
        providerInput: again.providerInput,
        resendApiKey: again.resendApiKey,
        googleInput: again.googleInput,
        answers: state.answers,
      }
    }
  }

  await runPipeline({ cwd: options.cwd, projectDir, state, collected, log, usingAnswersFile: options.answersFile !== undefined })
}

// ── the linear pipeline; every ≤-step guard makes resume idempotent ──────────

interface PipelineCtx {
  cwd: string
  projectDir: string
  state: State
  collected: CollectedLike
  log: (message: string) => void
  /** set when Step 1 was answered from a file (automation mode) */
  usingAnswersFile?: boolean
}

interface CollectedLike {
  answers: import('./types.js').Answers
  providerInput: Record<string, string>
  resendApiKey: string
  googleInput: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }
}

async function runPipeline(ctx: PipelineCtx): Promise<void> {
  const { state, projectDir, log, cwd } = ctx
  // true for --answers replays (Step 1 came from a file)
  const automated = ctx.usingAnswersFile === true
  let cachedEnv: NodeJS.ProcessEnv | null = null
  const ensureEnv = (): NodeJS.ProcessEnv => {
    if (cachedEnv) return cachedEnv
    cachedEnv = cfEnv(process.env)
    return cachedEnv
  }

  // Step 2: clone + remote rename (resume-safe: skips when the clone exists)
  if (state.step <= STEPS.CLONE) {
    if (!existsSync(join(projectDir, 'cloudflare.config.ts'))) {
      const clone = await run('gh', ['repo', 'clone', TEMPLATE_REPO, state.answers.dirName], { cwd })
      if (clone.code !== 0) {
        throw new FlowError(STEPS.CLONE, cloneFailureHint(clone))
      }
      log(`Cloned ${TEMPLATE_REPO} → .${projectDir.slice(cwd.length)}`)
    }
    const remotes = await run('git', ['remote'], { cwd: projectDir })
    if (!`${remotes.stdout}\n${remotes.stderr}`.includes('upstream')) {
      const rename = await run('git', ['remote', 'rename', 'origin', 'upstream'], { cwd: projectDir })
      if (rename.code !== 0) {
        throw new FlowError(STEPS.CLONE, `git remote rename failed:\n${rename.stderr.slice(-800)}`)
      }
    }
    log("Remote 'origin' renamed to 'upstream' (origin is reserved for the customer repo).")
    state.step = STEPS.INSTALL
    writeState(projectDir, state)
  }

  // Step 3: install + vars.json placeholder
  if (state.step <= STEPS.INSTALL) {
    log('Installing dependencies (this can take a few minutes)…')
    const install = await run('pnpm', ['install'], { cwd: projectDir })
    if (install.code !== 0) {
      throw new FlowError(STEPS.INSTALL, `pnpm install failed:\n${(install.stderr || install.stdout).slice(-1200)}`)
    }
    const varsPath = join(projectDir, 'cloudflare.vars.json')
    if (!existsSync(varsPath)) {
      // Fresh-clone guard (verified twice): ANY cf command inside the project
      // evaluates cloudflare.config.ts, which statically imports
      // cloudflare.vars.json → crash without the file. `{}` passes; Step 6
      // sync overwrites it with real values.
      writeFileSync(varsPath, '{}\n', 'utf8')
      log('Wrote cloudflare.vars.json placeholder {} (fresh-clone guard).')
    }
    state.step = STEPS.RESOURCES
    writeState(projectDir, state)
  }

  // Step 4: D1 + R2 + subdomain + origin
  if (state.step <= STEPS.RESOURCES) {
    const cfEnvValues = ensureEnv()
    const d1 = await ensureD1OrReuse({ projectDir, name: state.answers.dbName, env: cfEnvValues, log })
    state.createdResources.d1Name = d1.name
    state.createdResources.d1Id = d1.uuid
    const bucket = await ensureR2WithRenameLoop({ projectDir, state, env: cfEnvValues, log, interactive: !automated })
    state.answers.bucketName = bucket.name
    state.createdResources.bucketName = bucket.name

    const subdomain = await fetchSubdomain({
      accountId: cfEnvValues.CLOUDFLARE_ACCOUNT_ID!,
      token: cfEnvValues.CLOUDFLARE_API_TOKEN!,
    })
    state.createdResources.subdomain = subdomain
    const origin = `https://${state.answers.workerName}.${subdomain}.workers.dev`
    state.createdResources.origin = origin
    log(`Site origin will be ${origin}`)
    state.step = STEPS.REWRITE
    writeState(projectDir, state)
  }

  // Step 5: identity rewrite + residue scan
  if (state.step <= STEPS.REWRITE) {
    const d1Id = state.createdResources.d1Id
    const origin = state.createdResources.origin
    if (!d1Id || !origin) throw new FlowError(STEPS.REWRITE, 'state is missing d1Id/origin — rerun resources first (--resume).')
    const identity = {
      workerName: state.answers.workerName,
      dbName: state.answers.dbName,
      dbId: d1Id,
      bucketName: state.answers.bucketName,
      origin,
      originHost: origin.replace('https://', ''),
    }
    const summaries = rewriteProject(projectDir, identity, { resumeMode: true })
    log(`Identity rewritten across ${summaries.length} files.`)
    const residue = scanResidue(projectDir, residuePatterns(TEMPLATE_IDENTITY))
    if (residue.length > 0) {
      throw new FlowError(STEPS.REWRITE, `Residue scan found ${residue.length} leftover template-identity matches:\n${formatResidue(residue)}`)
    }
    log('Residue scan clean.')
    state.step = STEPS.ENV
    writeState(projectDir, state)
  }

  // Step 6: .env + sync
  if (state.step <= STEPS.ENV) {
    const cfEnvValues = ensureEnv()
    const envTemplate = readFileSync(join(projectDir, '.env.example'), 'utf8')
    const updates = buildEnvUpdates({
      // the template reads its Worker/D1/R2 identity from `.env`, so these
      // names are what makes the deployed resources the customer's own
      identity: {
        workerName: state.answers.workerName,
        dbName: state.answers.dbName,
        dbId: state.createdResources.d1Id!,
        bucketName: state.answers.bucketName,
        origin: state.createdResources.origin!,
      },
      brandName: state.answers.projectName,
      provider: state.answers.provider,
      providerInput: ctx.collected.providerInput,
      resendApiKey: ctx.collected.resendApiKey,
      contactToEmail: state.answers.contactToEmail,
      resendFromEmail: state.answers.resendFromEmail,
      googleEnabled: state.answers.googleEnabled,
      googleInput: ctx.collected.googleInput,
      generatedSecrets: generateSecrets(),
      cloudflareAccountId: cfEnvValues.CLOUDFLARE_ACCOUNT_ID!,
      cloudflareApiToken: cfEnvValues.CLOUDFLARE_API_TOKEN!,
    })
    writeFileSync(join(projectDir, '.env'), renderEnv(envTemplate, updates), 'utf8')
    log('.env generated (secrets stay on this machine; the file is gitignored).')
    const sync = await run('pnpm', ['cloudflare:sync-env'], { cwd: projectDir, env: cfEnvValues })
    if (sync.code !== 0) {
      throw new FlowError(STEPS.ENV, `cloudflare:sync-env failed:\n${(sync.stderr || sync.stdout).slice(-1600)}`)
    }
    log('cloudflare.vars.json synced from .env.')
    state.step = STEPS.MIGRATE
    writeState(projectDir, state)
  }

  // Step 7: migrations (local → remote), the never-exiting command handled
  if (state.step <= STEPS.MIGRATE) {
    const cfEnvValues = ensureEnv()
    for (const mode of ['local', 'remote'] as const) {
      log(`Applying D1 migrations (${mode})…`)
      const migration = await runD1Migrations({
        projectDir,
        dbId: state.createdResources.d1Id!,
        mode,
        env: cfEnvValues,
        log: (chunk) => process.stdout.write(chunk),
        timeoutMs: 900_000,
        markerQuietMs: 6_000,
      })
      if (!migration.ok) {
        throw new FlowError(
          STEPS.MIGRATE,
          `D1 migrations (${mode}) ended without a completion marker (${migration.reason}). Inspect the output above, then rerun with --resume.`,
        )
      }
    }
    log('D1 migrations applied locally and remotely.')
    state.step = STEPS.DEPLOY
    writeState(projectDir, state)
  }

  // Step 8: first production deploy + origin health poll
  if (state.step <= STEPS.DEPLOY) {
    const cfEnvValues = ensureEnv()
    // The template's loadDeploymentEnv lets .env values fully override
    // process.env — an empty CLOUDFLARE_API_TOKEN line would silently shadow
    // the terminal token (E2E round 1 live catch). Backfill before deploying
    // so future terminals can `pnpm deploy:production` straightaway.
    const envPath = join(projectDir, '.env')
    const envContent = readFileSync(envPath, 'utf8')
    if (!/^CLOUDFLARE_API_TOKEN=.+\S/m.test(envContent)) {
      writeFileSync(envPath, renderEnv(envContent, { CLOUDFLARE_API_TOKEN: cfEnvValues.CLOUDFLARE_API_TOKEN! }), 'utf8')
      log('Backfilled CLOUDFLARE_API_TOKEN into .env (deploy guard).')
    }
    log('Running the first production deployment…')
    await firstProductionDeploy({
      projectDir,
      env: cfEnvValues,
      log: (chunk) => process.stdout.write(chunk.text),
    })
    log('Deploy finished; verifying the origin…')
    await pollOrigin({ origin: state.createdResources.origin!, log })
    state.step = STEPS.GITHUB
    writeState(projectDir, state)
  }

  // Step 9: commit + private GitHub repo
  if (state.step <= STEPS.GITHUB) {
    try {
      await ensureGitIdentity({ projectDir })
    } catch (error) {
      log(`git identity check failed (${error instanceof Error ? error.message.split('\n')[0] : String(error)}) — configuring repo-local values now.`)
      const email = await promptLine('git user.email to configure (repo-local)')
      const name = await promptLine('git user.name to configure (repo-local)')
      if (!email || !name) throw new FlowError(STEPS.GITHUB, 'Both email and name are required to commit.')
      await setGitIdentityLocal({ projectDir, email, name })
      log('Configured repo-local git identity.')
    }
    const repoUrl = await commitAndCreateRepo({
      projectDir,
      owner: state.answers.ghOwner,
      repo: state.answers.repoName,
      log,
    })
    state.createdResources.repoUrl = repoUrl
    log(`Private repo ready: ${repoUrl}`)
    state.step = STEPS.REPORT
    writeState(projectDir, state)
  }

  // Step 10: final report (names only, values never echoed)
  log(
    buildReport({
      answers: state.answers,
      origin: state.createdResources.origin ?? '',
      repoUrl: state.createdResources.repoUrl ?? '',
      d1Name: state.createdResources.d1Name ?? '',
      d1Id: state.createdResources.d1Id ?? '',
      bucketName: state.createdResources.bucketName ?? '',
      hasApiTokenInEnv: envHasApiToken(projectDir),
    }),
  )
  state.step = STEPS.DONE
  writeState(projectDir, state)
}

// helpers ----------------------------------------------------------------------

function freshState(answers: import('./types.js').Answers): State {
  return { version: 1, step: STEPS.CLONE, answers, createdResources: {} }
}

function reCollectedFor(state: State): PipelineCtx['collected'] {
  return {
    answers: state.answers,
    providerInput: {},
    resendApiKey: '',
    googleInput: {},
  }
}

export function findResumableState(cwd: string): { projectDir: string; state: State } | null {
  const direct = readState(cwd)
  if (direct) return { projectDir: cwd, state: direct }
  for (const entry of readdirSync(cwd, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(cwd, entry.name)
    const state = readState(dir)
    if (state) return { projectDir: dir, state }
  }
  return null
}

async function ghLoginFallback(): Promise<string> {
  const result = await run('gh', ['api', 'user', '--jq', '.login'], { env: process.env })
  return result.code === 0 ? result.stdout.trim() : ''
}

function cloneFailureHint(result: { code: number; stderr: string; stdout: string }): string {
  const output = `${result.stderr}\n${result.stdout}`
  if (/not found|404/i.test(output)) {
    return `Could not clone ${TEMPLATE_REPO} (exit ${result.code}). Your GitHub account likely lacks access to the private template — Ask for an org invite, then rerun.\n${output.slice(-600)}`
  }
  return `gh repo clone failed (exit ${result.code}):\n${output.slice(-800)}`
}

function formatResidue(matches: { file: string; line: number; pattern: string }[]): string {
  return matches
    .map((m) => `- ${m.file}:${m.line} → pattern ${JSON.stringify(m.pattern)}`)
    .join('\n')
    .slice(0, 2000)
}

async function ensureD1OrReuse(options: { projectDir: string; name: string; env: NodeJS.ProcessEnv; log: (m: string) => void }) {
  options.log(`Creating D1 database "${options.name}"…`)
  const result = await ensureD1(options)
  options.log(result.created
    ? `D1 created: ${result.name} (${result.uuid})`
    : `D1 already existed — reused: ${result.name} (${result.uuid})`)
  return result
}

async function ensureR2WithRenameLoop(options: {
  projectDir: string
  state: State
  env: NodeJS.ProcessEnv
  log: (m: string) => void
  /** automation (--answers) has no human to rename interactively */
  interactive?: boolean
}) {
  const { state, log } = options
  const interactive = options.interactive ?? true
  let entry = state.answers.bucketName
  for (;;) {
    log(`Creating R2 bucket "${entry}"…`)
    try {
      const result = await ensureR2({ projectDir: options.projectDir, name: entry, env: options.env })
      log(result.created ? `R2 bucket created: ${result.name}` : `R2 bucket already owned by this account — reused: ${result.name}`)
      return result
    } catch (error) {
      if (error instanceof R2NameTakenGlobally) {
        log(error.message)
        if (!interactive) {
          throw new FlowError(
            STEPS.RESOURCES,
            `R2 bucket name "${entry}" is globally taken. Edit "bucketName" in the answers file and rerun with --resume.`,
          )
        }
        const next = (await promptLine('A different R2 bucket name (globally unique)')) || ''
        if (!next) {
          throw new FlowError(STEPS.RESOURCES, 'No replacement bucket name given — rerun with --resume to retry.')
        }
        assertNotBanned(next)
        entry = next
        state.answers.bucketName = entry
        writeState(options.projectDir, state)
        continue
      }
      throw error
    }
  }
}

function envHasApiToken(projectDir: string): boolean {
  try {
    const content = readFileSync(join(projectDir, '.env'), 'utf8')
    return /^CLOUDFLARE_API_TOKEN=.+\S/m.test(content)
  } catch {
    return false
  }
}

async function promptLine(message: string): Promise<string> {
  const { createInterface } = await import('node:readline')
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  return new Promise((resolve) => {
    rl.question(`${message}: `, (line) => {
      rl.close()
      resolve(line.trim())
    })
  })
}
