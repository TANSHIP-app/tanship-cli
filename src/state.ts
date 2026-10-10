import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { State } from './types.js'

export const STATE_DIR = '.tanship'
export const STATE_FILE = 'state.json'

/**
 * Any key that looks like a credential is refused. state.json must never hold
 * secrets: pasted credentials live only in `<project>/.env` (gitignored).
 */
const SECRET_KEY_PATTERN = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIALS?/i

function assertNoSecrets(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) assertNoSecrets(item, `${path}[${index}]`)
    return
  }
  if (value === null || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  for (const [key, item] of Object.entries(record)) {
    const next = path ? `${path}.${key}` : key
    if (SECRET_KEY_PATTERN.test(key) && (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')) {
      throw new Error(`Refusing to write state.json: ${next} looks like a credential and must never be persisted to state.`)
    }
    assertNoSecrets(item, next)
  }
}

export function statePath(projectDir: string): string {
  return join(projectDir, STATE_DIR, STATE_FILE)
}

export function readState(projectDir: string): State | null {
  const path = statePath(projectDir)
  if (!existsSync(path)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`Corrupt state file at ${path}: not valid JSON. Delete ${STATE_DIR}/ or fix the file, then rerun.`)
  }
  const state = parsed as State
  if (state?.version !== 1 || typeof state.step !== 'number' || typeof state.answers !== 'object') {
    throw new Error(`Corrupt state file at ${path}: unexpected shape (version ${JSON.stringify((parsed as { version?: unknown })?.version)}).`)
  }
  return state
}

export function writeState(projectDir: string, state: State): void {
  assertNoSecrets(state, '')
  mkdirSync(join(projectDir, STATE_DIR), { recursive: true })
  writeFileSync(statePath(projectDir), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
}
