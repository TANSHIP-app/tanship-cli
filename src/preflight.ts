import { spawnSync } from 'node:child_process'

export interface CheckResult {
  name: string
  ok: boolean
  hint?: string
}

export type CheckRunner = (
  command: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>

function defaultRunner(): CheckRunner {
  return async (command, args) => {
    const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return {
      code: result.status ?? 1,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    }
  }
}

export interface PreflightOptions {
  /** injectable for tests; defaults to process.version */
  nodeVersion?: string
  env?: NodeJS.ProcessEnv
  runner?: CheckRunner
}

function isNodeAtLeast22(version: string): boolean {
  const major = Number.parseInt(version.replace(/^v/, '').split(/[.]/)[0] ?? '0', 10)
  return Number.isFinite(major) && major >= 22
}

/**
 * Step 0. Missing tooling = point the way, never auto-install (plan §3 Step 0).
 */
export async function runPreflightChecks(options: PreflightOptions = {}): Promise<CheckResult[]> {
  const env = options.env ?? process.env
  const runner = options.runner ?? defaultRunner()
  const nodeVersion = options.nodeVersion ?? process.version

  const results: CheckResult[] = []

  const nodeOk = isNodeAtLeast22(nodeVersion)
  results.push({
    name: 'node',
    ok: nodeOk,
    hint: nodeOk ? undefined : `Node ≥22 required (found ${nodeVersion}). Install with nvm: "nvm install 22 && nvm use 22"`,
  })

  const pnpm = await runner('pnpm', ['-v'])
  results.push({
    name: 'pnpm',
    ok: pnpm.code === 0,
    hint: pnpm.code === 0 ? undefined : 'pnpm not found. Install: "npm install -g pnpm" (https://pnpm.io/installation)',
  })

  const git = await runner('git', ['--version'])
  results.push({
    name: 'git',
    ok: git.code === 0,
    hint: git.code === 0 ? undefined : 'git not found. Install: https://git-scm.com/downloads',
  })

  const gh = await runner('gh', ['auth', 'status'])
  const ghLogged = gh.code === 0 && /logged in to github\.com/i.test(`${gh.stdout}\n${gh.stderr}`)
  results.push({
    name: 'gh auth',
    ok: ghLogged,
    hint: ghLogged ? undefined : 'GitHub CLI is not authenticated. Run "gh auth login" and retry.',
  })

  const token = env.CLOUDFLARE_API_TOKEN?.trim() ?? ''
  results.push({
    name: 'CLOUDFLARE_API_TOKEN',
    ok: token.length > 0,
    hint: token ? undefined : 'Export CLOUDFLARE_API_TOKEN: https://dash.cloudflare.com/profile/api-tokens (template "Edit Cloudflare Workers").',
  })

  const account = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? ''
  results.push({
    name: 'CLOUDFLARE_ACCOUNT_ID',
    ok: account.length > 0,
    hint: account ? undefined : 'Export CLOUDFLARE_ACCOUNT_ID: Cloudflare Dashboard homepage, right sidebar.',
  })

  return results
}
