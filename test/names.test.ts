import { describe, expect, it } from 'vitest'

import { validateNameField } from '../src/names.js'

describe('names — the shared validator grid (both input paths)', () => {
  const ok = (kind: Parameters<typeof validateNameField>[0], value: string) =>
    expect(validateNameField(kind, value)).toBeUndefined()

  it('accepts sound names', () => {
    ok('project', 'acme')
    ok('dirName', 'e2e-a1-1010rr')
    ok('worker', 'acme-app')
    ok('db', 'acme-db')
    ok('bucket', 'acme-assets')
    ok('repo', 'acme')
    ok('ghOwner', 'pang3fan-creator')
    ok('email', 'ops@acme.dev')
  })

  it('rejects trailing hyphen (Cloudflare Workers + R2 rule)', () => {
    expect(validateNameField('project', 'abc-')).toMatch(/hyphen/)
    expect(validateNameField('bucket', 'abc-')).toMatch(/hyphen/)
    expect(validateNameField('worker', 'abc-')).toMatch(/hyphen/)
  })

  it('rejects leading hyphen and other shapes', () => {
    expect(validateNameField('project', '-abc')).toMatch(/hyphen/)
    expect(validateNameField('project', 'A B')).toMatch(/lowercase/)
    expect(validateNameField('project', 'a/b')).toMatch(/lowercase/)
    expect(validateNameField('project', '../evil')).toMatch(/lowercase/)
    expect(validateNameField('project', '')).toMatch(/required/)
    expect(validateNameField('project', undefined)).toMatch(/required/)
  })

  it('enforces the 63-char DNS-label limit on worker/other names', () => {
    over63('project'); over63('worker'); over63('db')
    function over63(kind: 'project' | 'worker' | 'db'): void {
      const value = 'a'.repeat(64)
      expect(validateNameField(kind, value)).toMatch(/63/)
    }
    ok('worker', 'a'.repeat(63))
  })

  it('enforces the R2 3–63 bucket range', () => {
    expect(validateNameField('bucket', 'ab')).toMatch(/3/)   // too short
    ok('bucket', 'abc')
    ok('bucket', 'a'.repeat(63))
    expect(validateNameField('bucket', 'a'.repeat(64))).toMatch(/63/)
  })

  it('github owner handles reject leading/trailing dashes, junk and overlength', () => {
    expect(validateNameField('ghOwner', '-org')).toMatch(/handle/)
    expect(validateNameField('ghOwner', 'org-')).toMatch(/handle/)
    expect(validateNameField('ghOwner', 'has space')).toMatch(/handle/)
    ok('ghOwner', 'TANSHIP-app')
    expect(validateNameField('ghOwner', 't'.repeat(40))).toMatch(/handle/)
  })

  it('emails need a shape', () => {
    expect(validateNameField('email', 'not-an-email')).toMatch(/email/)
    ok('email', 'ops@acme.dev')
  })
})
