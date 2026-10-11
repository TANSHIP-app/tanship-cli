import * as p from '@clack/prompts'

import { PROVIDERS } from './envfile.js'
import type { Answers, Provider } from './types.js'

export interface Collected {
  answers: Answers
  providerInput: Record<string, string>
  resendApiKey: string
  googleInput: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }
}

export interface CollectServices {
  /** e.g. `gh api user --jq .login` result — offered as the default owner */
  ghLogin: () => Promise<string>
}

/** Await a clack prompt; exit gracefully when the user cancels (Ctrl-C). */
export async function ask<T extends string | boolean | Provider>(
  value: Promise<T | typeof p.CANCEL_SYMBOL>,
): Promise<T> {
  const result = await value
  if (p.isCancel(result)) {
    p.outro('Cancelled — nothing is lost; rerun with --resume to continue where you stopped.')
    process.exit(0)
  }
  return result as T
}

export function suggestDefaults(seed?: string): { projectName: string; bucketName: string } {
  const projectName = (seed ?? '').trim()
  return { projectName, bucketName: projectName ? `${projectName}-assets` : '' }
}

const required = (value: string | undefined): string | undefined =>
  !value?.trim() ? 'This field is required.' : undefined

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const GH_OWNER_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/

const nameValidator = (label: string) => (value: string | undefined): string | undefined => {
  const missing = required(value)
  if (missing) return missing
  return NAME_PATTERN.test(value!.trim())
    ? undefined
    : `${label} must be lowercase letters, numbers and hyphens, starting with a letter or number (no slashes, no path escape).`
}

const projectNameValidator = nameValidator('Project name')
const dirNameValidator = nameValidator('Directory name')
const workerNameValidator = nameValidator('Worker name')
const dbNameValidator = nameValidator('D1 database name')
const bucketNameValidator = (value: string | undefined): string | undefined => {
  const missing = required(value)
  if (missing) return missing
  if (!NAME_PATTERN.test(value!.trim())) return 'Bucket names must be lowercase letters, numbers and hyphens, starting with a letter or number.'
  if (value!.trim().length < 3 || value!.trim().length > 63) return 'Bucket names must be 3–63 characters (Cloudflare R2 limit).'
  return undefined
}
const repoNameValidator = nameValidator('Repository name')
const ghOwnerValidator = (value: string | undefined): string | undefined => {
  const missing = required(value)
  if (missing) return missing
  return GH_OWNER_PATTERN.test(value!.trim())
    ? undefined
    : 'GitHub owner must be a valid user/org handle (alphanumeric + single hyphens, ≤39 chars).'
}

async function askText(options: {
  message: string
  placeholder?: string
  defaultValue?: string
  validate?: (value: string | undefined) => string | undefined
}): Promise<string> {
  const base = options.validate
  const validate = (value: string | undefined): string | undefined => {
    // clack applies defaultValue on empty submit at finalize time; the raw
    // value seen by validate is still ''/undefined. When a default exists,
    // accept the empty submit and let clack substitute the default.
    if ((value === undefined || value.trim() === '') && base && options.defaultValue) return undefined
    return base ? base(value) : undefined
  }
  const value = await ask(p.text({ ...options, validate }))
  return value.trim()
}

async function askPassword(options: { message: string; validate?: (value: string | undefined) => string | undefined }): Promise<string> {
  const value = await ask(p.password(options))
  return value.trim()
}

/**
 * Step 1 — the guided questionnaire (plan §3 Step 1). Pasted secrets stay in
 * memory only; they land in `<project>/.env` later (gitignored; never in state).
 */
export async function collectAnswers(services: CollectServices, seed?: string): Promise<Collected> {
  const suggested = suggestDefaults(seed).projectName

  let projectName = await askText({
    message: 'Project name (= directory = worker = repo default). lowercase a-z, 0-9, hyphens.',
    placeholder: suggested || 'my-tanship-app',
    defaultValue: suggested || undefined,
    validate: projectNameValidator,
  })
  if (!projectName) projectName = suggested || 'my-tanship-app'

  const dirName = (await askText({
    message: 'Directory (inside the current folder)',
    placeholder: projectName,
    defaultValue: projectName,
    validate: dirNameValidator,
  })) || projectName

  const workerName = (await askText({
    message: 'Cloudflare Worker name',
    placeholder: projectName,
    defaultValue: projectName,
    validate: workerNameValidator,
  })) || projectName

  const dbName = (await askText({
    message: 'D1 database name',
    placeholder: projectName,
    defaultValue: projectName,
    validate: dbNameValidator,
  })) || projectName

  const defaultBucket = `${projectName}-assets`
  const bucketName = (await askText({
    message: 'R2 bucket name (globally unique across Cloudflare!)',
    placeholder: defaultBucket,
    defaultValue: defaultBucket,
    validate: bucketNameValidator,
  })) || defaultBucket

  let ghLogin = ''
  try {
    ghLogin = (await services.ghLogin()).trim()
  } catch {
    // a static gh install that fails `api user` still allows manual entry
  }
  const ghOwner = (await askText({
    message: 'GitHub owner for the new private repo (user or org you can create repos in)',
    placeholder: ghLogin || 'your-github-handle',
    defaultValue: ghLogin || undefined,
    validate: ghOwnerValidator,
  })) || ghLogin || 'missing-github-owner'

  const repoName = (await askText({
    message: 'GitHub repository name (created as PRIVATE)',
    placeholder: projectName,
    defaultValue: projectName,
    validate: repoNameValidator,
  })) || projectName

  const provider = await ask(p.select<Provider>({
    message: 'Payment provider',
    initialValue: 'creem',
    options: [
      { value: 'creem', label: 'Creem' },
      { value: 'stripe', label: 'Stripe' },
      { value: 'paypal', label: 'PayPal' },
    ],
  }))

  const providerKeys = PROVIDERS[provider]
  const providerInput: Record<string, string> = {}
  p.log.step(`${provider} — paste the credentials from your ${provider} dashboard`)
  for (const key of providerKeys.secretKeys) {
    providerInput[key] = await askPassword({ message: key, validate: required })
  }
  for (const key of providerKeys.publicIdKeys) {
    providerInput[key] = await askText({ message: key, validate: required })
  }

  const resendApiKey = await askPassword({
    message: 'RESEND_API_KEY (required — get one at https://resend.com)',
    validate: required,
  })

  const contactToEmail = await askText({
    message: 'CONTACT_TO_EMAIL — where contact-form notifications go',
    validate: (value) => {
      const missing = required(value)
      if (missing) return missing
      return /\S+@\S+\.\S+/.test(value!) ? undefined : 'Enter a valid email address.'
    },
  })

  const resendFromEmail = (await askText({
    message: 'RESEND_FROM_EMAIL — sender address (placeholder passes validation but cannot send mail; fix before launch)',
    placeholder: 'noreply@example.com',
    defaultValue: 'noreply@example.com',
  })) || 'noreply@example.com'

  const googleEnabled = await ask(p.confirm({
    message: 'Enable Google sign-in? (paste OAuth client credentials; leaving it disabled hides the button)',
    initialValue: false,
  }))
  const googleInput: Collected['googleInput'] = {}
  if (googleEnabled) {
    googleInput.GOOGLE_CLIENT_ID = await askText({ message: 'GOOGLE_CLIENT_ID', validate: required })
    googleInput.GOOGLE_CLIENT_SECRET = await askPassword({ message: 'GOOGLE_CLIENT_SECRET', validate: required })
  }

  const answers: Answers = {
    projectName,
    dirName,
    workerName,
    dbName,
    bucketName,
    ghOwner,
    repoName,
    provider,
    googleEnabled,
    contactToEmail,
    resendFromEmail,
  }

  return { answers, providerInput, resendApiKey, googleInput }
}

function mask(value: string | undefined): string {
  return value ? '(hidden)' : '(pending)'
}

/**
 * Total overview shown once before any resource is created (plan §3 Step 1:
 * "创建任何资源前展示总览,一次确认").
 */
export function buildOverview(input: Collected, originPending = '<origin after resource creation>'): string {
  const { answers, providerInput } = input
  const providerKeys = PROVIDERS[answers.provider]
  const lines: string[] = []
  lines.push('Overview — everything below gets created/changed after you confirm:')
  lines.push(`  Directory        ./${answers.dirName}`)
  lines.push('  Template         TANSHIP-app/tanship_template_1 → remote renamed to upstream')
  lines.push(`  Cloudflare D1    ${answers.dbName}`)
  lines.push(`  Cloudflare R2    ${answers.bucketName} (globally unique name!)`)
  lines.push(`  Worker           ${answers.workerName}`)
  lines.push(`  Site origin      ${originPending}`)
  lines.push(`  GitHub           ${answers.ghOwner}/${answers.repoName} (PRIVATE)`)
  lines.push(`  Payments         ${answers.provider}`)
  for (const key of [...providerKeys.secretKeys, ...providerKeys.publicIdKeys]) {
    lines.push(`                   ${key} = ${mask(providerInput[key])}`)
  }
  lines.push(`  Google sign-in   ${answers.googleEnabled ? 'enabled' : 'disabled (button hidden; values left empty)'}`)
  lines.push('  Turnstile/Chatwoot   neutral placeholders → action checklist at the end')
  lines.push('  Secrets          3 generated (≥32 chars, mutually distinct) + pasted keys → .env only; never in state.json, never printed')
  lines.push('  Migration        local schema then remote D1 migration (the command that never exits → handled)')
  lines.push('  Then             13-file identity rewrite + residue scan → .env + sync → deploy → private repo push')
  return lines.join('\n')
}

export async function confirmProceed(message = 'Create everything above now?'): Promise<boolean> {
  return ask(p.confirm({ message, initialValue: true }))
}
