import { isAbsolute, resolve } from 'node:path'

import type { FlowOptions } from './flow.js'

export interface CliArgs {
  resume: boolean
  dryRun: boolean
  resumeDir?: string
  seedName?: string
  answersFile?: string
  /** unrecognized flags/words, surfaced as warnings at index level */
  unknown: string[]
}

const KNOWN_FLAGS = new Set(['create', '--resume', 'resume', '--resume-dir', '--dry-run', '--name', '-n', '--answers'])
const VALUE_FLAGS = new Set(['--resume-dir', '--name', '-n', '--answers'])

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { resume: false, dryRun: false, unknown: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === 'create') continue
    if (arg === '--resume' || arg === 'resume') {
      args.resume = true
    } else if (arg === '--resume-dir') {
      args.resumeDir = argv[++index] as string | undefined
      args.resume = true
    } else if (arg === '--dry-run') {
      args.dryRun = true
    } else if (arg === '--name' || arg === '-n') {
      args.seedName = argv[++index] as string | undefined
    } else if (arg === '--answers') {
      args.answersFile = argv[++index] as string | undefined
    } else {
      // e.g. `--dryrun` — a typo must NEVER silently become a real run
      args.unknown.push(arg as string)
    }
  }
  return args
}

export interface ValidatedArgs extends CliArgs {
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
    // node:path isAbsolute/resolve handles Windows drive letters correctly on
    // the platform they run on — string stitching would re-scope `C:\proj`
    // under the POSIX cwd on mac/linux review runs
    runCwd = isAbsolute(args.resumeDir) ? args.resumeDir : resolve(cwd, args.resumeDir)
  }
  return {
    cwd: runCwd,
    seedName: args.seedName,
    dryRun: args.dryRun,
    answersFile: args.answersFile,
    log,
  }
}

export { KNOWN_FLAGS, VALUE_FLAGS }
