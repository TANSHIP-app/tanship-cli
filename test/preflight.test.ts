import { describe, expect, it } from 'vitest'

import { runPreflightChecks, type CheckRunner } from '../src/preflight.js'

function runnerWith(overrides: Partial<Record<string, (args: string[]) => { code: number; stdout: string; stderr: string }>> = {}): CheckRunner {
  return async (command: string, args: string[]) => {
    void command
    const key = args[0] ?? ''
    const handler = overrides[key]
    if (handler) return handler(args)
    // simulated healthy output (gh auth status prints "Logged in to github.com")
    return { code: 0, stdout: 'Logged in to github.com account fake', stderr: '' }
  }
}

describe('preflight — Step 0 gates', () => {
  it('passes with a healthy toolchain', async () => {
    const results = await runPreflightChecks({
      nodeVersion: 'v22.11.0',
      env: { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' },
      runner: runnerWith(),
    })
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results.map((r) => r.name)).toEqual(['node', 'pnpm', 'git', 'gh auth', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'])
  })

  it('rejects node < 22 with an upgrade hint', async () => {
    const results = await runPreflightChecks({
      nodeVersion: 'v20.19.0',
      env: { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' },
      runner: runnerWith(),
    })
    const node = results.find((r) => r.name === 'node')
    expect(node?.ok).toBe(false)
    expect(node?.hint).toMatch(/22/)
  })

  it('rejects an unauthenticated gh with a pointing hint, not an install attempt', async () => {
    const results = await runPreflightChecks({
      nodeVersion: 'v22.0.0',
      env: { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' },
      runner: runnerWith({
        'auth': () => ({ code: 1, stdout: '', stderr: 'not logged in' }),
      }),
    })
    const gh = results.find((r) => r.name === 'gh auth')
    expect(gh?.ok).toBe(false)
    expect(gh?.hint).toMatch(/gh auth login/)
  })

  it('requires both Cloudflare variables with Dashboard pointers', async () => {
    const results = await runPreflightChecks({
      nodeVersion: 'v22.0.0',
      env: {},
      runner: runnerWith(),
    })
    const token = results.find((r) => r.name === 'CLOUDFLARE_API_TOKEN')
    const account = results.find((r) => r.name === 'CLOUDFLARE_ACCOUNT_ID')
    expect(token?.ok).toBe(false)
    expect(token?.hint).toMatch(/api-tokens/)
    expect(account?.ok).toBe(false)
  })
})
