import { randomBytes } from 'node:crypto'

export const PLACEHOLDER_BANNED_PATTERN = /replace|placeholder|your[-_ ]|changeme|todo/i

/** Official always-pass Turnstile keys — production values must never use them. */
export const TEST_TURNSTILE_KEYS = new Set([
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '1x00000000000000000000BB',
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
  '3x00000000000000000000FF',
])

export function assertNotBanned(value: string): void {
  if (PLACEHOLDER_BANNED_PATTERN.test(value)) {
    throw new Error(`Generated value looks like banned placeholder wording: ${JSON.stringify(value.slice(0, 8))}…`)
  }
  if (TEST_TURNSTILE_KEYS.has(value)) {
    throw new Error('Generated value matches a Cloudflare test Turnstile key.')
  }
}

/** ≥32 chars, URL-safe, distinct per call site. */
export function generateSecret(): string {
  return randomBytes(32).toString('base64url')
}

/** Neutral placeholder for values the operator fills in later. Passes all sync checks. */
export function generatePlaceholder(): string {
  return `pending-${randomBytes(6).toString('hex')}`
}

export interface ProviderSpec {
  secretKeys: readonly string[]
  publicIdKeys: readonly string[]
}

export const PROVIDERS: Record<'creem' | 'stripe' | 'paypal', ProviderSpec> = {
  creem: {
    secretKeys: ['CREEM_API_KEY', 'CREEM_WEBHOOK_SECRET'],
    publicIdKeys: ['CREEM_PRODUCT_PRO_MONTHLY_ID', 'CREEM_PRODUCT_PRO_YEARLY_ID', 'CREEM_PRODUCT_LIFETIME_ID'],
  },
  stripe: {
    secretKeys: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
    publicIdKeys: ['STRIPE_PRICE_PRO_MONTHLY_ID', 'STRIPE_PRICE_PRO_YEARLY_ID', 'STRIPE_PRICE_LIFETIME_ID'],
  },
  paypal: {
    secretKeys: ['PAYPAL_CLIENT_SECRET'],
    publicIdKeys: ['PAYPAL_CLIENT_ID', 'PAYPAL_WEBHOOK_ID', 'PAYPAL_PLAN_PRO_MONTHLY_ID', 'PAYPAL_PLAN_PRO_YEARLY_ID'],
  },
}

export function formatEnvValue(value: string): string {
  if (value === '') return ''
  if (/[\s"#']/.test(value)) {
    return `"${value.replace(/"/g, '\\"')}"`
  }
  return value
}

const ENV_LINE = /^(export\s+)?([A-Za-z_][A-Za-z0-9_]*)(\s*)=(.*)$/

/**
 * Replace values for the given keys in `.env`-format content, preserving
 * comments and unknown lines. A key missing from the template is contract
 * drift and fails loudly.
 */
export function renderEnv(template: string, updates: Record<string, string>): string {
  const pending = new Set(Object.keys(updates))
  const lines = template.split(/\r?\n/).map((line) => {
    const match = line.match(ENV_LINE)
    if (!match) return line
    const key = match[2] ?? ''
    if (!pending.has(key)) return line
    pending.delete(key)
    const exportPrefix = match[1] ?? ''
    return `${exportPrefix}${key}=${formatEnvValue(updates[key] ?? '')}`
  })
  if (pending.size > 0) {
    throw new Error(`.env template is missing required keys (template contract drift): ${[...pending].join(', ')}`)
  }
  return lines.join('\n')
}

export interface GeneratedSecrets {
  BETTER_AUTH_SECRET: string
  NEWSLETTER_TOKEN_SECRET: string
  CONTACT_FORM_SECRET: string
}

export function generateSecrets(): GeneratedSecrets {
  const secrets = {
    BETTER_AUTH_SECRET: generateSecret(),
    NEWSLETTER_TOKEN_SECRET: generateSecret(),
    CONTACT_FORM_SECRET: generateSecret(),
  }
  assertDistinctSecrets(secrets)
  return secrets
}

export function assertDistinctSecrets(secrets: GeneratedSecrets): void {
  const values = Object.values(secrets)
  if (values.some((value) => value.length < 32)) throw new Error('Generated secrets must be at least 32 characters.')
  if (new Set(values).size !== 3) throw new Error('Generated secrets must be mutually distinct.')
}

export interface IdentityInput {
  /** The template reads its Cloudflare resource identity from `.env`, so these
   * names are the only place a fork's Worker/D1/R2 ownership is declared. */
  workerName: string
  dbName: string
  dbId: string
  bucketName: string
  origin: string
}

export interface EnvUpdatesInput {
  identity: IdentityInput
  /** Customer-facing product name; the template interpolates it as `{{brand}}`
   * in UI copy, page titles, OG cards and e-mail subjects. */
  brandName: string
  provider: 'creem' | 'stripe' | 'paypal'
  providerInput: Record<string, string>
  resendApiKey: string
  contactToEmail: string
  resendFromEmail: string
  googleEnabled: boolean
  googleInput: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }
  generatedSecrets: GeneratedSecrets
  cloudflareAccountId: string
  /** shell-provided deploy token; written to .env because the template's
   * loadDeploymentEnv lets .env values fully override process.env (an empty
   * CLOUDFLARE_API_TOKEN line would otherwise shadow the caller's token) */
  cloudflareApiToken: string
}

/**
 * Full `.env` key→value map for the freshly cloned project.
 * - active provider: pasted values
 * - inactive providers: neutral random placeholders (never enter code paths for
 *   a provider that is not active, per plan §3 Step 6)
 * - google declined: all three values empty (template-side ② contract)
 */
export function buildEnvUpdates(input: EnvUpdatesInput): Record<string, string> {
  const updates: Record<string, string> = {}

  updates.VITE_BASE_URL = input.identity.origin
  updates.VITE_BRAND_NAME = input.brandName
  updates.PAYMENT_PROVIDER = input.provider
  updates.RESEND_API_KEY = input.resendApiKey
  updates.CONTACT_TO_EMAIL = input.contactToEmail
  updates.RESEND_FROM_EMAIL = input.resendFromEmail
  updates.CLOUDFLARE_ACCOUNT_ID = input.cloudflareAccountId
  updates.CLOUDFLARE_API_TOKEN = input.cloudflareApiToken
  updates.CLOUDFLARE_DATABASE_ID = input.identity.dbId
  updates.CLOUDFLARE_WORKER_NAME = input.identity.workerName
  updates.CLOUDFLARE_DATABASE_NAME = input.identity.dbName
  updates.CLOUDFLARE_BUCKET_NAME = input.identity.bucketName

  updates.BETTER_AUTH_SECRET = input.generatedSecrets.BETTER_AUTH_SECRET
  updates.NEWSLETTER_TOKEN_SECRET = input.generatedSecrets.NEWSLETTER_TOKEN_SECRET
  updates.CONTACT_FORM_SECRET = input.generatedSecrets.CONTACT_FORM_SECRET

  const allProviders: Array<'creem' | 'stripe' | 'paypal'> = ['creem', 'stripe', 'paypal']
  for (const provider of allProviders) {
    const spec = PROVIDERS[provider]
    if (provider === input.provider) {
      for (const key of [...spec.secretKeys, ...spec.publicIdKeys]) {
        const value = input.providerInput[key]
        if (!value?.trim()) throw new Error(`Missing pasted value for active provider ${provider}: ${key}`)
        assertNotBanned(value)
        updates[key] = value.trim()
      }
    } else {
      for (const key of spec.secretKeys) {
        const value = generatePlaceholder()
        assertNotBanned(value)
        updates[key] = value
      }
      for (const key of spec.publicIdKeys) {
        const value = generatePlaceholder()
        assertNotBanned(value)
        updates[key] = value
      }
    }
  }

  if (input.googleEnabled) {
    const clientId = input.googleInput.GOOGLE_CLIENT_ID?.trim() ?? ''
    const clientSecret = input.googleInput.GOOGLE_CLIENT_SECRET?.trim() ?? ''
    if (!clientId || !clientSecret) throw new Error('Google sign-in enabled but GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing (both must be pasted).')
    updates.GOOGLE_CLIENT_ID = clientId
    updates.GOOGLE_CLIENT_SECRET = clientSecret
    updates.VITE_GOOGLE_CLIENT_ID = clientId
  } else {
    // template-side ②: pairing check — one-sided values are rejected, so a
    // declined Google means BOTH the public ids and the secret are empty in
    // `.env`. The deploy-side secrets file is generated from the FULL
    // SECRET_ENV_NAMES list (template buildSecretsContents), so the required
    // name is never absent; whether the empty secret value survives the server
    // is naturally verified by the first E2E round (plan watch-point).
    updates.GOOGLE_CLIENT_ID = ''
    updates.GOOGLE_CLIENT_SECRET = ''
    updates.VITE_GOOGLE_CLIENT_ID = ''
  }

  const turnstileSite = generatePlaceholder()
  const turnstileSecret = generatePlaceholder()
  assertNotBanned(turnstileSite)
  assertNotBanned(turnstileSecret)
  updates.VITE_TURNSTILE_SITE_KEY = turnstileSite
  updates.TURNSTILE_SECRET_KEY = turnstileSecret

  const chatwootToken = generatePlaceholder()
  assertNotBanned(chatwootToken)
  updates.VITE_CHATWOOT_WEBSITE_TOKEN = chatwootToken

  return updates
}
