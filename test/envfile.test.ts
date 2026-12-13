import { describe, expect, it } from 'vitest'

import {
  PLACEHOLDER_BANNED_PATTERN,
  PROVIDERS,
  TEST_TURNSTILE_KEYS,
  assertNotBanned,
  buildEnvUpdates,
  generatePlaceholder,
  generateSecret,
  renderEnv,
} from '../src/envfile.js'

const TEMPLATE = `# header comment
VITE_BASE_URL=http://localhost:3000

# payments
PAYMENT_PROVIDER=creem
CREEM_MODE=test
CREEM_API_KEY=
CONTACT_TO_EMAIL=
RESEND_FROM_EMAIL=TanShip <noreply@example.com>
GOOGLE_CLIENT_ID=
VITE_GOOGLE_CLIENT_ID=
VITE_TURNSTILE_SITE_KEY=
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_DATABASE_ID=
`

describe('renderEnv', () => {
  it('replaces values, preserves comments and order', () => {
    const out = renderEnv(TEMPLATE, {
      VITE_BASE_URL: 'https://acme.app.workers.dev',
      PAYMENT_PROVIDER: 'stripe',
      CONTACT_TO_EMAIL: 'hi@acme.dev',
      CLOUDFLARE_DATABASE_ID: 'db-uuid',
    })
    expect(out.split('\n')[0]).toBe('# header comment')
    expect(out).toContain('VITE_BASE_URL=https://acme.app.workers.dev')
    expect(out).toContain('PAYMENT_PROVIDER=stripe')
    expect(out).toContain('CONTACT_TO_EMAIL=hi@acme.dev')
    expect(out).toContain('CLOUDFLARE_DATABASE_ID=db-uuid')
    expect(out).toContain('# payments')
    // untouched keys keep template values
    expect(out).toContain('CREEM_MODE=test')
    expect(out).toContain('RESEND_FROM_EMAIL=TanShip <noreply@example.com>')
  })

  it('quotes values containing spaces and #', () => {
    const out = renderEnv(TEMPLATE, { CONTACT_TO_EMAIL: 'Team <hi@acme.dev> #main' })
    expect(out).toContain('CONTACT_TO_EMAIL="Team <hi@acme.dev> #main"')
  })

  it('errors on keys missing from the template (contract drift)', () => {
    expect(() => renderEnv(TEMPLATE, { NO_SUCH_KEY: 'x' })).toThrow(/NO_SUCH_KEY/)
  })

  it('sets a key to empty string explicitly', () => {
    const out = renderEnv(TEMPLATE, { GOOGLE_CLIENT_ID: '' })
    expect(out).toContain('GOOGLE_CLIENT_ID=\n')
  })
})

describe('secrets & placeholders', () => {
  it('generated secrets are >= 32 chars and three draws are distinct', () => {
    const [a, b, c] = [generateSecret(), generateSecret(), generateSecret()]
    for (const s of [a, b, c]) expect(s.length).toBeGreaterThanOrEqual(32)
    expect(new Set([a, b, c]).size).toBe(3)
  })

  it('placeholders never look like the banned words or turnstile test keys', () => {
    for (let i = 0; i < 20; i += 1) {
      const value = generatePlaceholder()
      expect(value).not.match(PLACEHOLDER_BANNED_PATTERN)
      expect(TEST_TURNSTILE_KEYS).not.toContain(value)
    }
  })

  it('assertNotBanned rejects obvious placeholder wording', () => {
    expect(() => assertNotBanned('replace-me')).toThrow()
    expect(() => assertNotBanned('your-key-here')).toThrow()
    expect(() => assertNotBanned('TODO')).toThrow()
    expect(() => assertNotBanned('1x00000000000000000000AA')).toThrow()
    expect(() => assertNotBanned('pending-a1b2c3d4e5f6')).not.toThrow()
  })
})

describe('buildEnvUpdates — full .env mapping', () => {
  const secrets = {
    BETTER_AUTH_SECRET: 's'.repeat(40),
    NEWSLETTER_TOKEN_SECRET: 'n'.repeat(40),
    CONTACT_FORM_SECRET: 'c'.repeat(40),
  }

  const identity = {
    workerName: 'acme-app',
    dbName: 'acme-db',
    dbId: 'db-uuid',
    bucketName: 'acme-assets',
    origin: 'https://acme-app.sub.workers.dev',
  }

  it('active provider: pasted key + public ids; others get placeholders', () => {
    const updates = buildEnvUpdates({
      identity,
      brandName: 'Acme',
      provider: 'creem',
      providerInput: {
        CREEM_API_KEY: 'creem-live-key-123',
        CREEM_WEBHOOK_SECRET: 'whsec-abc',
        CREEM_PRODUCT_PRO_MONTHLY_ID: 'prod-m',
        CREEM_PRODUCT_PRO_YEARLY_ID: 'prod-y',
        CREEM_PRODUCT_LIFETIME_ID: 'prod-l',
      },
      resendApiKey: 're_123',
      contactToEmail: 'support@acme.dev',
      resendFromEmail: 'Acme <hello@acme.dev>',
      googleEnabled: true,
      googleInput: { GOOGLE_CLIENT_ID: 'gid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'gsecret-xyz' },
      generatedSecrets: secrets,
      cloudflareAccountId: 'acc',
      cloudflareApiToken: 'shell-token-123',
    })
    expect(updates.CLOUDFLARE_API_TOKEN).toBe('shell-token-123')
    expect(updates.VITE_BASE_URL).toBe('https://acme-app.sub.workers.dev')
    expect(updates.PAYMENT_PROVIDER).toBe('creem')
    expect(updates.CREEM_API_KEY).toBe('creem-live-key-123')
    expect(updates.STRIPE_SECRET_KEY).toMatch(/pending-/)
    expect(updates.STRIPE_PRICE_PRO_MONTHLY_ID).toMatch(/pending-/)
    expect(updates.GOOGLE_CLIENT_ID).toBe('gid.apps.googleusercontent.com')
    expect(updates.VITE_GOOGLE_CLIENT_ID).toBe('gid.apps.googleusercontent.com')
    expect(updates.VITE_TURNSTILE_SITE_KEY).toMatch(/pending-/)
    expect(updates.TURNSTILE_SECRET_KEY).toMatch(/pending-/)
    expect(updates.VITE_CHATWOOT_WEBSITE_TOKEN).toMatch(/pending-/)
    expect(updates.CLOUDFLARE_ACCOUNT_ID).toBe('acc')
    expect(updates.CLOUDFLARE_DATABASE_ID).toBe('db-uuid')
    // the template reads Worker/D1/R2 identity from .env; these four are what
    // make the deployed resources belong to the customer, not to the template
    expect(updates.CLOUDFLARE_WORKER_NAME).toBe('acme-app')
    expect(updates.CLOUDFLARE_DATABASE_NAME).toBe('acme-db')
    expect(updates.CLOUDFLARE_BUCKET_NAME).toBe('acme-assets')
    expect(updates.VITE_BRAND_NAME).toBe('Acme')
    expect(updates.CONTACT_TO_EMAIL).toBe('support@acme.dev')
  })

  it('declined google: BOTH public id and secret empty (pairing rule); deploy-side secrets file still lists the name', () => {
    const updates = buildEnvUpdates({
      identity,
      brandName: 'Acme',
      provider: 'stripe',
      providerInput: {
        STRIPE_SECRET_KEY: 'sk-123', STRIPE_WEBHOOK_SECRET: 'whsec-s',
        STRIPE_PRICE_PRO_MONTHLY_ID: 'p1', STRIPE_PRICE_PRO_YEARLY_ID: 'p2', STRIPE_PRICE_LIFETIME_ID: 'p3',
      },
      resendApiKey: 're_1',
      contactToEmail: 'a@b.dev',
      resendFromEmail: 'A <a@b.dev>',
      googleEnabled: false,
      googleInput: {},
      generatedSecrets: secrets,
      cloudflareAccountId: 'acc',
      cloudflareApiToken: 'shell-token-123',
    })
    expect(updates.GOOGLE_CLIENT_ID).toBe('')
    expect(updates.GOOGLE_CLIENT_SECRET).toBe('')
    expect(updates.VITE_GOOGLE_CLIENT_ID).toBe('')
    // non-active creem gets placeholders
    expect(updates.CREEM_API_KEY).toMatch(/pending-/)
    expect(updates.CREEM_WEBHOOK_SECRET).toMatch(/pending-/)
    expect(updates.CREEM_PRODUCT_PRO_MONTHLY_ID).toMatch(/pending-/)
  })

  it('every placeholder passes the banned-word + test-key guards', () => {
    const scenarios = [
      { provider: 'creem' as const, providerInput: {
        CREEM_API_KEY: 'creem-live-key-123', CREEM_WEBHOOK_SECRET: 'whsec-abc',
        CREEM_PRODUCT_PRO_MONTHLY_ID: 'prod-m', CREEM_PRODUCT_PRO_YEARLY_ID: 'prod-y', CREEM_PRODUCT_LIFETIME_ID: 'prod-l',
      } },
      { provider: 'stripe' as const, providerInput: {
        STRIPE_SECRET_KEY: 'sk-123', STRIPE_WEBHOOK_SECRET: 'whsec-s',
        STRIPE_PRICE_PRO_MONTHLY_ID: 'p1', STRIPE_PRICE_PRO_YEARLY_ID: 'p2', STRIPE_PRICE_LIFETIME_ID: 'p3',
      } },
      { provider: 'paypal' as const, providerInput: {
        PAYPAL_CLIENT_ID: 'pp-1', PAYPAL_CLIENT_SECRET: 'pp-s', PAYPAL_WEBHOOK_ID: 'wh-1',
        PAYPAL_PLAN_PRO_MONTHLY_ID: 'P-1', PAYPAL_PLAN_PRO_YEARLY_ID: 'P-2',
      } },
    ]
    for (const scenario of scenarios) {
      const updates = buildEnvUpdates({
        identity,
        brandName: 'Acme',
        provider: scenario.provider,
        providerInput: scenario.providerInput,
        resendApiKey: 're_1',
        contactToEmail: 'a@b.dev',
        resendFromEmail: 'A <a@b.dev>',
        googleEnabled: false,
        googleInput: {},
        generatedSecrets: secrets,
        cloudflareAccountId: 'acc',
      })
      // placeholder keys = every NON-active provider key + turnstile + chatwoot
      const inactiveProviders = (['creem', 'stripe', 'paypal'] as const).filter((provider) => provider !== scenario.provider)
      const placeholderKeys = [
        ...inactiveProviders.flatMap((provider) => [...PROVIDERS[provider].secretKeys, ...PROVIDERS[provider].publicIdKeys]),
        'TURNSTILE_SECRET_KEY',
        'VITE_TURNSTILE_SITE_KEY',
        'VITE_CHATWOOT_WEBSITE_TOKEN',
      ]
      for (const key of placeholderKeys) {
        const value = updates[key]
        expect(value, key).toMatch(/pending-/)
        expect(value, key).not.match(PLACEHOLDER_BANNED_PATTERN)
        expect(TEST_TURNSTILE_KEYS, key).not.toContain(value)
      }
      // active provider keeps pasted values
      for (const [key, value] of Object.entries(scenario.providerInput)) {
        expect(updates[key], key).toBe(value)
      }
    }
  })
})
