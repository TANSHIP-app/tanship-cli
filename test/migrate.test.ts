import { describe, expect, it } from 'vitest'

import { runD1Migrations, type SpawnImpl } from '../src/migrate.js'

const ENV = { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' } as NodeJS.ProcessEnv

interface RecordedCall {
  command: string
  args: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  signals: string[]
  emitOut?: (chunk: Buffer) => void
  emitErr?: (chunk: Buffer) => void
  exitHandler?: (code: number | null) => void
}

/**
 * Fake child process: stdout/stderr data pushed from a script callback that
 * runs in a microtask (after migrate.ts attaches its listeners). The script
 * decides what is printed and whether the process ever exits.
 */
function makeFakeSpawn(script: (emit: { out: (s: string) => void; err: (s: string) => void; exit: (code: number | null) => void }) => void) {
  const calls: RecordedCall[] = []
  const spawn: SpawnImpl = (command, args, opts) => {
    const call: RecordedCall = { command, args, cwd: opts.cwd, env: opts.env, signals: [] }
    calls.push(call)
    const child = {
      stdout: { on: (_: string, cb: (c: Buffer) => void) => (call.emitOut = cb) },
      stderr: { on: (_: string, cb: (c: Buffer) => void) => (call.emitErr = cb) },
      on: (event: string, cb: (code: number | null) => void) => {
        if (event === 'exit') call.exitHandler = cb
      },
      kill: (signal: string) => {
        call.signals.push(signal)
      },
    } as unknown as ReturnType<SpawnImpl>
    queueMicrotask(() => {
      script({
        out: (s) => call.emitOut?.(Buffer.from(s)),
        err: (s) => call.emitErr?.(Buffer.from(s)),
        exit: (code) => call.exitHandler?.(code),
      })
    })
    return child
  }
  return { spawn, calls }
}

type Emit = { out: (s: string) => void; err: (s: string) => void; exit: (code: number | null) => void }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const BASE = {
  projectDir: '/tmp/project',
  dbId: 'db-id',
  env: ENV,
} as const

describe('runD1Migrations — the command that never exits on its own', () => {
  it('detects the JSON-array completion marker, SIGTERMs the hanging process, reports ok', async () => {
    const { spawn, calls } = makeFakeSpawn(({ out }) => {
      out('preparing...\n')
      out('[{"name":"0000_init","status":"applied"}]\n')
      // never exits — the documented cf beta behavior
    })
    const result = await runD1Migrations({
      ...BASE,
      mode: 'remote',
      spawnImpl: spawn,
      timeoutMs: 5_000,
      markerQuietMs: 50,
    })
    expect(result.ok).toBe(true)
    expect(result.reason).toBe('marker')
    expect(calls[0]?.signals).toContain('SIGTERM')
  })

  it('detects "No migrations to apply"', async () => {
    const { spawn, calls } = makeFakeSpawn(({ out }) => {
      out('🌀 No migrations to apply\n')
    })
    const result = await runD1Migrations({
      ...BASE,
      mode: 'local',
      spawnImpl: spawn,
      timeoutMs: 5_000,
      markerQuietMs: 50,
    })
    expect(result.ok).toBe(true)
    expect(calls[0]?.signals).toContain('SIGTERM')
  })

  it('builds the right cf command per mode and injects CF env', async () => {
    const { spawn, calls } = makeFakeSpawn(({ out }) => {
      out('No migrations to apply\n')
    })
    await runD1Migrations({ ...BASE, mode: 'remote', spawnImpl: spawn, markerQuietMs: 20 })
    await runD1Migrations({ ...BASE, mode: 'local', spawnImpl: spawn, markerQuietMs: 20 })

    expect(calls[0]?.command).toBe('pnpm')
    expect(calls[0]?.args).toEqual(['exec', 'cf', 'd1', 'migrations', 'apply', 'db-id', '--remote', '--dir', 'migrations'])
    expect(calls[1]?.args).toEqual(['exec', 'cf', 'd1', 'migrations', 'apply', 'db-id', '--local', '--persist-to', '.cloudflare/state'])
    expect(calls[0]?.env?.CLOUDFLARE_API_TOKEN).toBe('tok')
    expect(calls[0]?.env?.CLOUDFLARE_ACCOUNT_ID).toBe('acc')
    expect(calls[0]?.cwd).toBe('/tmp/project')
  })

  it('times out and SIGKILLs a process that never prints a marker', async () => {
    const { spawn, calls } = makeFakeSpawn(() => {})
    const result = await runD1Migrations({
      ...BASE,
      mode: 'remote',
      spawnImpl: spawn,
      timeoutMs: 150,
      markerQuietMs: 50,
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('timeout')
    expect(calls[0]?.signals).toContain('SIGKILL')
  })

  it('does not trust exit code 0 without a completion marker', async () => {
    const { spawn } = makeFakeSpawn(({ out, exit }) => {
      out('something odd\n')
      exit(0)
    })
    const result = await runD1Migrations({
      ...BASE,
      mode: 'remote',
      spawnImpl: spawn,
      timeoutMs: 5_000,
      markerQuietMs: 50,
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('exited-without-completion-marker')
  })

  it('does not finalize on an early `]` while output keeps flowing', async () => {
    const { spawn, calls } = makeFakeSpawn(({ out }) => {
      out('[{"name":"0000_init","status":"applied"}]\n')
      void sleep(60).then(() => out('[{"name":"0001_more","status":"applied"}]\n'))
    })
    const result = await runD1Migrations({
      ...BASE,
      mode: 'remote',
      spawnImpl: spawn,
      timeoutMs: 10_000,
      markerQuietMs: 120,
    })
    // early finalize would have missed 0001_more
    expect(result.ok).toBe(true)
    expect(result.output).toContain('0001_more')
    // escalation: a fake (never-dying) process gets SIGKILL after SIGTERM;
    // a real cf process would exit on SIGTERM and the last kill never happens
    expect(calls[0]?.signals).toEqual(['SIGTERM', 'SIGKILL'])
  })
})
