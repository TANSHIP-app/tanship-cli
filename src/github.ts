import { run } from './proc.js'

export interface RunLight {
  (command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }): Promise<{ code: number; stdout: string; stderr: string }>
}

export interface GitIdentityResult {
  email: string
  name: string
}

/** Plan §3 Step 9: BOTH user.email and user.name must exist before committing. */
export async function ensureGitIdentity(options: {
  projectDir: string
  env?: NodeJS.ProcessEnv
  runner?: RunLight
}): Promise<GitIdentityResult> {
  const runner = options.runner ?? run
  const env = options.env ?? process.env
  const email = await runner('git', ['config', 'user.email'], { cwd: options.projectDir, env })
  const name = await runner('git', ['config', 'user.name'], { cwd: options.projectDir, env })
  const emailValue = email.stdout.trim()
  const nameValue = name.stdout.trim()

  if (emailValue && nameValue) return { email: emailValue, name: nameValue }
  throw new MissingGitIdentityError(!emailValue, !nameValue)
}

export class MissingGitIdentityError extends Error {
  constructor(missingEmail: boolean, missingName: boolean) {
    const parts = [missingEmail ? 'user.email' : null, missingName ? 'user.name' : null].filter(Boolean)
    super(
      `git identity missing: ${parts.join(' and ')}. Set them once, e.g.:\n  git config --global user.email "you@example.com"\n  git config --global user.name "Your Name"\nThen rerun.`,
    )
    this.name = 'MissingGitIdentityError'
  }
}

export async function setGitIdentityLocal(options: {
  projectDir: string
  email: string
  name: string
  runner?: RunLight
}): Promise<void> {
  const runner = options.runner ?? run
  const email = await runner('git', ['config', 'user.email', options.email], { cwd: options.projectDir })
  const name = await runner('git', ['config', 'user.name', options.name], { cwd: options.projectDir })
  if (email.code !== 0 || name.code !== 0) {
    throw new Error(`git config failed (exit ${email.code}/${name.code}): ${(email.stderr || name.stderr).slice(-400)}`)
  }
}

export function hasStagedOrStashableChanges(statusOutput: string): boolean {
  return statusOutput.trim().length > 0
}

/**
 * Step 9: commit everything (the template clone is the working tree), then
 * create the private repo and push. `gh repo create --source . --remote
 * origin --push` always names the remote `origin`.
 */
export async function commitAndCreateRepo(options: {
  projectDir: string
  owner: string
  repo: string
  env?: NodeJS.ProcessEnv
  runner?: RunLight
  log?: (message: string) => void
}): Promise<string> {
  const runner: RunLight = options.runner ?? run
  const env = options.env ?? process.env
  const cwd = options.projectDir
  const log = options.log ?? (() => {})

  const status = await runner('git', ['status', '--porcelain'], { cwd, env })
  if (hasStagedOrStashableChanges(status.stdout)) {
    await runner('git', ['add', '-A'], { cwd, env })
    const commit = await runner(
      'git',
      ['commit', '-m', 'chore: initialize project with tanship-cli'],
      { cwd, env },
    )
    if (commit.code !== 0) {
      throw new Error(`git commit failed:\n${(commit.stderr || commit.stdout).slice(-800)}`)
    }
    log('Committed the initialized project.')
  } else {
    log('Working tree clean — skipping commit.')
  }

  // resume-safety: if a previous attempt already created the remote + origin,
  // skip `gh repo create` and just push
  const existingRemote = await runner('git', ['remote', 'get-url', 'origin'], { cwd, env })
  if (existingRemote.code === 0) {
    log(`origin already points at ${existingRemote.stdout.trim()} — skipping gh repo create.`)
  } else {
    const create = await runner(
      'gh',
      ['repo', 'create', `${options.owner}/${options.repo}`, '--private', '--source', '.', '--remote', 'origin', '--push'],
      { cwd, env },
    )
    if (create.code !== 0) {
      throw new Error(
        `gh repo create failed (exit ${create.code}):\n${(create.stderr || create.stdout).slice(-1200)}\nIf the repo already exists, remove it or choose another name.`,
      )
    }
    log('Created the private GitHub repository.')
  }

  const push = await runner('git', ['push', '-u', 'origin', 'main'], { cwd, env })
  if (push.code !== 0) {
    throw new Error(`git push -u origin main failed:\n${(push.stderr || push.stdout).slice(-1200)}`)
  }

  return `https://github.com/${options.owner}/${options.repo}`
}
