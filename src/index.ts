#!/usr/bin/env node
import * as p from '@clack/prompts'

import { parseCliArgs, toFlowArgs, validateCliArgs } from './cli.js'
import { FlowError, runCreateFlow, runResumeFlow, stepName } from './flow.js'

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
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp()
    return
  }
  const args = parseCliArgs(argv)
  if (args.unknown.length > 0) {
    // safety: a typo like --dryrun must never silently become a real run
    for (const flag of args.unknown) {
      p.log.warn(`Unknown argument ignored: ${flag} — run with --help for the accepted flags.`)
    }
  }
  const argError = validateCliArgs(args)
  if (argError) {
    p.log.error(argError)
    process.exitCode = 1
    return
  }
  p.intro(args.dryRun ? 'tanship — dry run (Steps 0–1 only, zero creation)' : 'tanship — bootstrap a TANSHIP project')

  const run = args.resume ? (options: Parameters<typeof runCreateFlow>[0]) => runResumeFlow(options) : runCreateFlow
  try {
    await run(toFlowArgs(args, process.cwd(), (message) => p.log.step(message)))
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
