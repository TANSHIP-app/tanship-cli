import { describe, expect, it } from 'vitest'

import { SECRET_NAMES, buildReport } from '../src/report.js'

describe('final report — names only, never secret values', () => {
  it('lists URLs, resources and the action checklist', () => {
    const report = buildReport({
      answers: {
        projectName: 'acme',
        dirName: 'acme',
        workerName: 'acme',
        dbName: 'acme',
        bucketName: 'acme-assets',
        ghOwner: 'acme-org',
        repoName: 'acme',
        provider: 'creem',
        googleEnabled: false,
        contactToEmail: 'hi@acme.dev',
        resendFromEmail: 'Acme <noreply@example.com>',
      },
      origin: 'https://acme-app.sub.workers.dev',
      repoUrl: 'https://github.com/acme-org/acme',
      d1Name: 'acme',
      d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
      bucketName: 'acme-assets',
      hasApiTokenInEnv: false,
    })
    expect(report).toContain('https://acme-app.sub.workers.dev')
    expect(report).toContain('https://github.com/acme-org/acme')
    expect(report).toContain('aaaaaaaa-1111-2222-3333-444444444444')
    expect(report).toMatch(/TURNSTILE/i)
    expect(report).toMatch(/CHATWOOT/i)
    expect(report).toMatch(/RESEND_FROM_EMAIL/)
    expect(report).toMatch(/noreply@example\.com/)
    // resume/upgrade/delete paths documented
    expect(report).toMatch(/db:migrate:remote/)
    expect(report).toMatch(/force/i)
  })

  it('reminds about the API token when it is terminal-only', () => {
    const withToken = buildReport({
      answers: {
        projectName: 'acme', dirName: 'acme', workerName: 'acme', dbName: 'acme', bucketName: 'acme-assets',
        ghOwner: 'o', repoName: 'acme', provider: 'creem', googleEnabled: false,
        contactToEmail: 'a@b.dev', resendFromEmail: 'A <noreply@example.com>',
      },
      origin: 'https://acme-app.sub.workers.dev',
      repoUrl: 'https://github.com/o/acme',
      d1Name: 'acme',
      d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
      bucketName: 'acme-assets',
      hasApiTokenInEnv: false,
    })
    const withoutReminder = withToken.match(/CLOUDFLARE_API_TOKEN/) ?? []
    expect(withoutReminder.length).toBeGreaterThan(0)

    const inEnv = buildReport({
      answers: {
        projectName: 'acme', dirName: 'acme', workerName: 'acme', dbName: 'acme', bucketName: 'acme-assets',
        ghOwner: 'o', repoName: 'acme', provider: 'creem', googleEnabled: false,
        contactToEmail: 'a@b.dev', resendFromEmail: 'A <noreply@example.com>',
      },
      origin: 'https://acme-app.sub.workers.dev',
      repoUrl: 'https://github.com/o/acme',
      d1Name: 'acme',
      d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
      bucketName: 'acme-assets',
      hasApiTokenInEnv: true,
    })
    // already in .env -> no reminder to add it
    expect(inEnv).not.toMatch(/add CLOUDFLARE_API_TOKEN/)
    expect(SECRET_NAMES).toContain('BETTER_AUTH_SECRET')
  })

  it('documents the admin bootstrap allowlist state (ADMIN_EMAILS concept, no value material)', () => {
    const report = buildReport({
      answers: {
        projectName: 'acme', dirName: 'acme', workerName: 'acme', dbName: 'acme', bucketName: 'acme-assets',
        ghOwner: 'o', repoName: 'acme', provider: 'creem', googleEnabled: false,
        contactToEmail: 'a@b.dev', resendFromEmail: 'A <noreply@example.com>',
      },
      origin: 'https://acme-app.sub.workers.dev',
      repoUrl: 'https://github.com/o/acme',
      d1Name: 'acme',
      d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
      bucketName: 'acme-assets',
      hasApiTokenInEnv: true,
    })
    expect(report).toMatch(/ADMIN_EMAILS/)
    expect(report).toMatch(/bootstrap/i)
    // names only: the admin line may mention the key and no email values
    const adminLine = report.split('\n').find((line) => line.includes('Admin console'))
    expect(adminLine).toBeDefined()
    expect(adminLine).not.toContain('@')
  })

  it('never echoes a secret value: report contains no pasted-key material', () => {
    const report = buildReport({
      answers: {
        projectName: 'acme', dirName: 'acme', workerName: 'acme', dbName: 'acme', bucketName: 'acme-assets',
        ghOwner: 'o', repoName: 'acme', provider: 'creem', googleEnabled: false,
        contactToEmail: 'a@b.dev', resendFromEmail: 'A <noreply@example.com>',
      },
      origin: 'https://acme-app.sub.workers.dev',
      repoUrl: 'https://github.com/o/acme',
      d1Name: 'acme',
      d1Id: 'aaaaaaaa-1111-2222-3333-444444444444',
      bucketName: 'acme-assets',
      hasApiTokenInEnv: false,
    })
    // report template only references names; any base64/uuid-like long random string would be a leak
    const base64ish = report.match(/[A-Za-z0-9_-]{43,}/g)?.filter((s) => !s.includes('workers.dev') && !/^[0-9a-f-]{36}$/.test(s)) ?? []
    expect(base64ish).toEqual([])
  })
})
