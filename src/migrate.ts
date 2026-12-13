import { spawn } from 'node:child_process'

/**
 * `cf d1 migrations apply` hung forever after printing its result on
 * cf 1.0.0-beta.13/14 (verified twice, even with zero pending migrations).
 * cf 1.0.0 exits on its own again (verified 2026-12-13 for apply, no-op and
 * local runs — see test/e2e/cf-1.0.0-migrations-2026-12-13.log), yet the guard
 * stays: it is the only protection if the hang returns in a future build.
 * This module therefore:
 *   - spawns asynchronously, streams output,
 *   - watches for completion markers ("No migrations to apply", or a tailing
 *     parseable JSON results array),
 *   - waits for a quiet window after a marker (no new output), then SIGTERMs,
 *   - never trusts exit codes alone: a plain exit-0 without any marker fails.
 * Never pass --quiet: it swallows the completion output too.
 */

export interface ChildProcessLike {
  stdout: { on(event: 'data', listener: (chunk: Buffer) => void): void }
  stderr: { on(event: 'data', listener: (chunk: Buffer) => void): void }
  on(event: 'exit', listener: (code: number | null) => void): void
  kill(signal: string): void
}

export type SpawnImpl = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => ChildProcessLike

export interface MigrationResult {
  ok: boolean
  reason: string
  output: string
}

export interface MigrationOptions {
  projectDir: string
  dbId: string
  mode: 'local' | 'remote'
  env: NodeJS.ProcessEnv
  spawnImpl?: SpawnImpl
  /** hard kill after this much wall time (default 10 min) */
  timeoutMs?: number
  /** silence window that must follow a completion marker (default 5 s) */
  markerQuietMs?: number
  /** live-stream hook */
  log?: (chunk: string) => void
}

const ANSI_PATTERN = /\x1b(?:\[[0-9;]*[a-zA-Z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g

class OutputCollector {
  private raw = ''

  append(chunk: string): void {
    this.raw += chunk
    if (this.raw.length > 8_000_000) this.raw = this.raw.slice(-4_000_000)
  }

  toString(): string {
    return this.raw
  }

  stripped(): string {
    return this.raw.replace(ANSI_PATTERN, '')
  }
}

/**
 * A completion marker is either the "No migrations to apply" banner or the
 * output ending in a parseable JSON array (cf prints migration results as an
 * array) once the ANSI/spinner noise is stripped.
 */
export function looksComplete(strippedOutput: string): boolean {
  if (/No migrations to apply/i.test(strippedOutput)) return true
  const start = strippedOutput.lastIndexOf('[')
  const end = strippedOutput.lastIndexOf(']')
  if (start < 0 || end <= start) return false
  const tail = strippedOutput.slice(start, end + 1)
  try {
    const parsed = JSON.parse(tail) as unknown
    return Array.isArray(parsed)
  } catch {
    return false
  }
}

/** Matches the template's own scripts: remote = NO extra args (cf's `apply`
 * without --local already runs remote); local adds --local --persist-to.
 * cf 1.0.0 still has no `--remote` flag (verified 2026-12-13); it now accepts
 * `--dir`, but the template keeps migrations in the default `./migrations`. */
export function migrationArgs(dbId: string, mode: 'local' | 'remote'): string[] {
  const args = ['exec', 'cf', 'd1', 'migrations', 'apply', dbId]
  if (mode === 'local') args.push('--local', '--persist-to', '.cloudflare/state')
  return args
}

function defaultSpawn(): SpawnImpl {
  return (command, args, options) => {
    return spawn(command, args, { cwd: options.cwd, env: options.env, shell: false }) as unknown as ChildProcessLike
  }
}

export async function runD1Migrations(options: MigrationOptions): Promise<MigrationResult> {
  const {
    projectDir, dbId, mode, env,
    spawnImpl = defaultSpawn(),
    timeoutMs = 600_000,
    markerQuietMs = 5_000,
    log,
  } = options

  const args = migrationArgs(dbId, mode)
  const child = spawnImpl('pnpm', args, { cwd: projectDir, env })
  const stdout = new OutputCollector()
  const stderr = new OutputCollector()

  return new Promise<MigrationResult>((resolve) => {
    let completedAt: number | null = null
    let finished = false
    let finalizing = false
    let exitCode: number | null = null
    const startedAt = Date.now()
    let pollTimer: NodeJS.Timeout | null = null

    const resolveOnce = (result: MigrationResult) => {
      if (finished) return
      finished = true
      if (pollTimer) clearInterval(pollTimer)
      resolve(result)
    }

    const emit = (chunk: string) => {
      if (log) log(chunk.replace(ANSI_PATTERN, ''))
    }

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stdout.append(text)
      emit(text)
      completedAt = looksComplete(stdout.stripped()) ? Date.now() : null
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stderr.append(text)
      emit(text)
    })
    child.on('exit', (code) => {
      exitCode = code
      if (finalizing) return
      if (!finished && completedAt !== null) {
        // process exited on itself right after a marker: that is success
        resolveOnce({ ok: true, reason: 'marker', output: stdout.toString() })
      } else if (!finished) {
        resolveOnce({ ok: false, reason: 'exited-without-completion-marker', output: stdout.toString() })
      }
    })

    const settleTimeout = () => {
      setTimeout(() => {
        if (finished) return
        // belt & braces for the never-exiting bug: SIGTERM ignored twice → SIGKILL
        child.kill('SIGKILL')
        setTimeout(() => resolveOnce({ ok: true, reason: 'marker', output: stdout.toString() }), 500)
      }, 2_000)
    }

    const pollInterval = Math.max(20, Math.min(Math.floor(markerQuietMs / 4), 250))
    pollTimer = setInterval(() => {
      const now = Date.now()
      if (finished || finalizing) return
      if (completedAt !== null && now - completedAt >= markerQuietMs && exitCode === null) {
        // the documented hang: full output printed, process still alive
        finalizing = true
        if (pollTimer) clearInterval(pollTimer)
        child.kill('SIGTERM')
        settleTimeout()
        return
      }
      if (now - startedAt >= timeoutMs && exitCode === null) {
        finalizing = true
        if (pollTimer) clearInterval(pollTimer)
        child.kill('SIGKILL')
        resolveOnce({ ok: false, reason: 'timeout', output: stdout.toString() })
      }
    }, pollInterval)
  })
}
