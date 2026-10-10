import { describe, expect, it } from 'vitest'

import { readState, writeState } from '../src/state.js'
import type { State } from '../src/state.js'

const mkdtemp = (await import('node:fs')).promises.mkdtemp
const { tmpdir } = (await import('node:os')) as typeof import('node:os')
const { join } = (await import('node:path')) as typeof import('node:path')

const validState: State = {
  version: 1,
  step: 4,
  answers: {
    projectName: 'acme',
    dirName: 'acme',
    workerName: 'acme',
    dbName: 'acme',
    bucketName: 'acme-assets',
    ghOwner: 'pang3fan-creator',
    repoName: 'acme',
    provider: 'creem',
    googleEnabled: false,
    contactToEmail: 'hi@acme.dev',
    resendFromEmail: 'Acme <noreply@example.com>',
  },
  createdResources: {
    d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
    subdomain: 'acme-sub',
    origin: 'https://acme-app.acme-sub.workers.dev',
  },
}

describe('state.json — progress only, never secrets', () => {
  it('roundtrips a valid state', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tanship-state-'))
    writeState(dir, validState)
    expect(readState(dir)).toEqual(validState)
    const loaded = readState(dir)
    expect(loaded).toEqual(validState)
  })

  it('refuses to persist secret-shaped keys anywhere in the state', () => {
    const dir = '/tmp/never-written-tanship-state'
    const poisoned: State = {
      ...validState,
      answers: { ...validState.answers, RESEND_API_KEY: 're_123' } as State['answers'],
    }
    expect(() => writeState(dir, poisoned)).toThrow(/RESEND_API_KEY/)
    expect(() =>
      writeState(dir, { ...validState, createdResources: { ...validState.createdResources, apiToken: 'x' } as State['createdResources'] }),
    ).toThrow(/apiToken/)
  })

  it('returns null when no state file exists', () => {
    expect(readState('/tmp/tanship-state-nope')).toBeNull()
  })

  it('rejects corrupt json', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tanship-state-'))
    const { writeFileSync, mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, '.tanship'), { recursive: true })
    writeFileSync(join(dir, '.tanship', 'state.json'), '{broken', 'utf8')
    expect(() => readState(dir)).toThrow(/corrupt/i)
  })
})
