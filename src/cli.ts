import type { FlowOptions } from './flow.js'

export interface CliArgs {
  resume: boolean
  dryRun: boolean
  resumeDir?: string
  seedName?: string
  answersFile?: string
}

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { resume: false, dryRun: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === 'create') continue
    if (arg === '--resume' || arg === 'resume') {
      args.resume = true
    } else if (arg === '--resume-dir') {
      args.resumeDir = argv[++index]
      args.resume = true
    } else if (arg === '--dry-run') {
      args.dryRun = true
    } else if (arg === '--name' || arg === '-n') {
      args.seedName = argv[++index]
    } else if (arg === '--answers') {
      args.answersFile = argv[++index]
    } else if (arg === '--help' || arg === '-h') {
      // handled by the caller (index exits with help text)
      args.resume = args.resume
    } else {
      // unknown args surface as warnings at index level
    }
  }
  return args
}

export interface ValidatedArgs extends CliArgs {
  shouldExit?: 'ok' | 'error'
  message?: string
}

/**
 * Argument-combination gate. `--resume *` implies real resources and never
 * re-runs the questionnaire, so `--dry-run` has nothing to simulate.
 */
export function validateCliArgs(args: CliArgs): string | null {
  if (args.resume && args.dryRun) {
    return '--resume and --dry-run together make no sense: resume never re-runs the questionnaire, so there is nothing to simulate.'
  }
  return null
}

export function toFlowArgs(args: CliArgs, cwd: string, log: (message: string) => void): FlowOptions {
  let runCwd = cwd
  if (args.resumeDir) {
    runCwd = args.resumeDir.startsWith('/')
      ? args.resumeDir
      : `${cwd}/${args.resumeDir.replace(/^\.?\//, '')}`
  }
  return {
    cwd: runCwd,
    seedName: args.seedName,
    dryRun: args.dryRun,
    answersFile: args.answersFile,
    log,
  }
}
