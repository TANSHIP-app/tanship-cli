import { describe, expect, it } from 'vitest'

import { parseCliArgs, toFlowArgs, validateCliArgs } from '../src/cli.js'

describe('cli args — unknown flags are surfaced, never swallowed', () => {
  it('collects unrecognized flags as `unknown` (typo --dryrun must not become a real run)', () => {
    const args = parseCliArgs(['create', '--dryrun', '--name', 'acme', 'stray-word'])
    expect(args.unknown).toEqual(['--dryrun', 'stray-word'])
    // the intended dry-run did NOT engage — the run would be a real one, so the index must warn
    expect(args.dryRun).toBe(false)
  })

  it('keeps known flags free of unknown noise', () => {
    const args = parseCliArgs(['create', '--dry-run', '--answers', '/tmp/x.json'])
    expect(args.unknown).toEqual([])
    expect(args.dryRun).toBe(true)
  })
})

describe('cli args — the combination gate', () => {
  it('rejects --resume together with --dry-run (resume touches real resources)', () => {
    const args = parseCliArgs(['create', '--resume', '--dry-run'])
    expect(args.resume).toBe(true)
    expect(args.dryRun).toBe(true)
    const error = validateCliArgs(args)
    expect(error).toMatch(/no sense:/)
  })

  it('passes healthy combos', () => {
    expect(validateCliArgs(parseCliArgs(['create', '--dry-run']))).toBeNull()
    expect(validateCliArgs(parseCliArgs(['create', '--resume', '--resume-dir', './proj']))).toBeNull()
    expect(validateCliArgs(parseCliArgs(['create']))).toBeNull()
  })

  it('maps --name/-n/--answers into flow options', () => {
    const args = parseCliArgs(['create', '-n', 'acme', '--answers', '/tmp/a.json', '--dry-run'])
    expect(args.seedName).toBe('acme')
    expect(args.answersFile).toBe('/tmp/a.json')
    expect(args.dryRun).toBe(true)
    const flow = toFlowArgs(args, '/work', () => {})
    expect(flow.seedName).toBe('acme')
    expect(flow.answersFile).toBe('/tmp/a.json')
    expect(flow.dryRun).toBe(true)
    expect(flow.cwd).toBe('/work')
  })

  it('resume-dir resolves under cwd for flow options', () => {
    const flow = toFlowArgs(parseCliArgs(['create', '--resume', '--resume-dir', 'proj']), '/work', () => {})
    expect(flow.cwd).toBe('/work/proj')
  })

  it('absolute --resume-dir is used verbatim (regression: was stitched under cwd)', () => {
    const flow = toFlowArgs(parseCliArgs(['create', '--resume', '--resume-dir', '/tmp/proj']), '/work', () => {})
    expect(flow.cwd).toBe('/tmp/proj')
  })
})
