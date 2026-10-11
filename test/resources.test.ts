import { describe, expect, it } from 'vitest'

import { ensureD1, ensureR2, fetchSubdomain, parseD1List, parseR2List, R2NameTakenGlobally } from '../src/resources.js'

const ENV = { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' } as NodeJS.ProcessEnv

describe('parseD1List', () => {
  it('parses a JSON array output', () => {
    const stdout = JSON.stringify([
      { name: 'other-db', uuid: 'bbbbbbbb-2222-3333-4444-555555555555' },
      { name: 'acme', uuid: 'aaaaaaaa-1111-2222-3333-444444444444' },
    ])
    const list = parseD1List(stdout)
    expect(list).toContainEqual({ name: 'acme', uuid: 'aaaaaaaa-1111-2222-3333-444444444444' })
  })

  it('parses JSON embedded in surrounding text', () => {
    const stdout = 'some banner text\n[\n  { "name": "acme", "uuid": "aaaaaaaa-1111-2222-3333-444444444444" }\n]\n'
    expect(parseD1List(stdout)).toHaveLength(1)
  })
})

describe('parseR2List', () => {
  it('parses bucket names from JSON', () => {
    const stdout = JSON.stringify([{ name: 'acme-assets' }, { name: 'other' }])
    expect(parseR2List(stdout)).toContain('acme-assets')
  })
})

describe('fetchSubdomain — workers.dev account subdomain', () => {
  it('returns the registered subdomain', async () => {
    const subdomain = await fetchSubdomain({
      accountId: 'acc',
      token: 'tok',
      fetchImpl: (async () => ({
        ok: true,
        json: async () => ({ success: true, result: { subdomain: 'my-team' } }),
      })) as unknown as typeof fetch,
    })
    expect(subdomain).toBe('my-team')
  })

  it('errors with a Dashboard pointer when the account has no subdomain', async () => {
    await expect(
      fetchSubdomain({
        accountId: 'acc',
        token: 'tok',
        fetchImpl: (async () => ({
          ok: true,
          json: async () => ({ success: true, result: { subdomain: '' } }),
        })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/Dashboard/)
  })

  it('a non-OK HTTP status points at the token FIRST, never the Dashboard subdomain page', async () => {
    await expect(
      fetchSubdomain({
        accountId: 'acc',
        token: 'expired-token',
        fetchImpl: (async () => ({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          json: async () => ({ success: false, result: null, errors: [{ code: 10000 }] }),
        })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/CLOUDFLARE_API_TOKEN/)
    await expect(
      fetchSubdomain({
        accountId: 'acc',
        token: 'expired-token',
        fetchImpl: (async () => ({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          json: async () => ({ success: false, result: null }),
        })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/api-tokens/)
  })
})

describe('ensureD1', () => {
  const base = { projectDir: '/tmp/project', name: 'acme', env: ENV } as const

  it('creates then reads back the uuid', async () => {
    const calls: string[] = []
    const result = await ensureD1({
      ...base,
      runImpl: async (command, args, opts) => {
        calls.push(args.join(' '))
        void opts
        void command
        if (args.includes('create')) return { code: 0, stdout: 'ok created', stderr: '' }
        return { code: 0, stdout: JSON.stringify([{ name: 'acme', uuid: 'aaaaaaaa-1111-2222-3333-444444444444' }]), stderr: '' }
      },
    })
    expect(result).toEqual({ name: 'acme', uuid: 'aaaaaaaa-1111-2222-3333-444444444444', created: true })
    expect(calls.some((c) => c.includes('d1 create --name acme'))).toBe(true)
    expect(calls.some((c) => c.includes('d1 list'))).toBe(true)
  })

  it('reuses an existing database when create reports it', async () => {
    const result = await ensureD1({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 1, stdout: '', stderr: 'already exists' }
        return { code: 0, stdout: JSON.stringify([{ name: 'acme', uuid: 'aaaaaaaa-1111-2222-3333-444444444444' }]), stderr: '' }
      },
    })
    expect(result.created).toBe(false)
    expect(result.uuid).toBe('aaaaaaaa-1111-2222-3333-444444444444')
  })

  it('fails when readback cannot confirm the database', async () => {
    await expect(
      ensureD1({
        ...base,
        runImpl: async (_command, args) => {
          if (args.includes('create')) return { code: 1, stdout: '', stderr: 'boom' }
          return { code: 0, stdout: JSON.stringify([]), stderr: '' }
        },
      }),
    ).rejects.toThrow(/readback/)
  })
})

describe('ensureR2 — the globally-unique bucket name', () => {
  const base = { projectDir: '/tmp/project', name: 'acme-assets', env: ENV } as const

  it('creates and confirms via list', async () => {
    const result = await ensureR2({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 0, stdout: 'created', stderr: '' }
        return { code: 0, stdout: JSON.stringify([{ name: 'acme-assets' }]), stderr: '' }
      },
    })
    expect(result).toEqual({ name: 'acme-assets', created: true })
  })

  it('reuses when the account already owns the bucket', async () => {
    const result = await ensureR2({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 1, stdout: '', stderr: 'bucket acme-assets already exists' }
        return { code: 0, stdout: JSON.stringify([{ name: 'acme-assets' }]), stderr: '' }
      },
    })
    expect(result.created).toBe(false)
  })

  it('signals a globally taken name when the account does not own it', async () => {
    const promise = ensureR2({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 1, stdout: '', stderr: 'name taken' }
        return { code: 0, stdout: JSON.stringify([{ name: 'someone-elses-bucket' }]), stderr: '' }
      },
    })
    await expect(promise).rejects.toBeInstanceOf(R2NameTakenGlobally)
  })

  it('classifies NON-conflict failures (permissions/network) as plain errors, not rename problems', async () => {
    const promise = ensureR2({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 1, stdout: '', stderr: 'Authentication error: code 10000, token lacks R2 permissions' }
        return { code: 0, stdout: JSON.stringify([{ name: 'someone-elses-bucket' }]), stderr: '' }
      },
    })
    await expect(promise).rejects.toThrow(/does not look like a name conflict/)
    await expect(promise).rejects.toThrow(/scopes|network/i)
  })

  it('classifies an explicit already-exists stderr without account ownership as globally taken', async () => {
    const promise = ensureR2({
      ...base,
      runImpl: async (_command, args) => {
        if (args.includes('create')) return { code: 1, stdout: '', stderr: 'bucket e2e-abc-assets already exists in another account' }
        return { code: 0, stdout: JSON.stringify([{ name: 'someone-elses-bucket' }]), stderr: '' }
      },
    })
    await expect(promise).rejects.toBeInstanceOf(R2NameTakenGlobally)
  })
})
