import { describe, expect, it } from 'vitest'

import { cfEnv, run } from '../src/proc.js'

describe('cfEnv — explicit credential injection for every cf subprocess', () => {
  it('carries CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN from the caller env', () => {
    const env = cfEnv({ PATH: '/usr/bin', CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc' })
    expect(env.CLOUDFLARE_API_TOKEN).toBe('tok')
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBe('acc')
  })

  it('fails loudly with per-variable hints when missing', () => {
    expect(() => cfEnv({ PATH: '/usr/bin' })).toThrow(/CLOUDFLARE_API_TOKEN/)
    expect(() => cfEnv({ CLOUDFLARE_API_TOKEN: 'tok' })).toThrow(/CLOUDFLARE_ACCOUNT_ID/)
  })
})

describe('run — subprocess helper', () => {
  it('captures stdout, stderr and exit code', async () => {
    const result = await run(process.execPath, ['-e', 'console.log("out-line"); console.error("err-line"); process.exit(3)'], { env: process.env })
    expect(result.code).toBe(3)
    expect(result.stdout).toContain('out-line')
    expect(result.stderr).toContain('err-line')
  })

  it('passes cwd and env through', async () => {
    const result = await run(
      process.execPath,
      ['-e', 'console.log(process.env.TANSHIP_TEST_MARKER); console.log(process.cwd())'],
      { env: { ...process.env, TANSHIP_TEST_MARKER: 'marker-x' }, cwd: '/tmp' },
    )
    expect(result.stdout).toContain('marker-x')
    expect(result.stdout).toContain('/tmp')
  })
})
