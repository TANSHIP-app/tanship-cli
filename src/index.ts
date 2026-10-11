#!/usr/bin/env node
import { join } from 'node:path'

import * as p from '@clack/prompts'

import { FlowError, runCreateFlow, runResumeFlow, stepName } from './flow.js'

interface CliArgs {
  resume: boolean
  dryRun: boolean
  resumeDir?: string
  seedName?: string
  answersFile?: string
}

function parseArgs(argv: string[]): CliArgs {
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
      printHelp()
      process.exit(0)
    } else {
      p.log.warn(`Unknown argument ignored: ${arg}`)
    }
  }
  return args
}

function printHelp(): void {
  process.stdout.write(
    [
      'tanship — bootstrap a TANSHIP template project in one guided run',
      '',
      'Usage:',
      '  npx tanship-cli create [--name <project>] [--dry-run] [--answers <file.json>]   fresh bootstrap',
      '  npx tanship-cli create --resume [--resume-dir <dir>] [--answers <file.json>]   continue an interrupted run',
      '  npx tanship-cli create --help                                          this help',
      '',
      'Hosts a private template clone, creates Cloudflare D1/R2, rewrites the',
      'project identity, generates .env, runs migrations, deploys once, and',
      'creates a private GitHub repository. Requires: node ≥22, pnpm, git,',
      'authenticated gh, and CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN in the shell.',
      '',
    ].join('\n'),
  )
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.resume && args.dryRun) {
    p.log.error('--resume and --dry-run together make no sense: resume never re-runs the questionnaire, so there is nothing to simulate.')
    process.exitCode = 1
    return
  }
  p.intro(args.dryRun ? 'tanship — dry run (Steps 0–1 only, zero creation)' : 'tanship — bootstrap a TANSHIP project')

  const run = args.resume ? (options: Parameters<typeof runCreateFlow>[0]) => runResumeFlow(options) : runCreateFlow
  try {
    await run({
      cwd: args.resumeDir ? join(process.cwd(), args.resumeDir) : process.cwd(),
      seedName: args.seedName,
      dryRun: args.dryRun,
      answersFile: args.answersFile,
      log: (message) => p.log.step(message),
    })
    p.outro(args.dryRun ? 'Dry-run finished.' : 'All steps finished. See the report above.')
  } catch (error) {
    if (p.isCancel(error)) {
      p.outro('Cancelled. Nothing was lost — rerun with --resume to continue.')
      return
    }
    if (error instanceof FlowError) {
      p.log.error(error.message)
      p.log.info(
        error.step <= 1
          ? 'Nothing was created yet. Fix the problem and rerun `npx tanship-cli create`.'
          : `Interrupted at step ${error.step} (${stepName(error.step)}). Progress was saved; rerun \`npx tanship-cli create --resume\` after fixing the problem.`,
      )
      process.exitCode = 1
      return
    }
    p.log.error(error instanceof Error ? error.message : String(error))
    p.log.info('Unknown failure — progress was saved; rerun `npx tanship-cli create --resume` after fixing the problem.')
    process.exitCode = 1
  }
}

await main()
