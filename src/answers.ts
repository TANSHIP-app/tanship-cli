import { readFileSync } from 'node:fs'

import { PROVIDERS, assertNotBanned } from './envfile.js'
import { TEMPLATE_IDENTITY } from './identity-core.js'
import { isValidCliName, isValidEmail, isValidGhOwner, validateNameField } from './names.js'
import type { Answers, Provider } from './types.js'

export interface AnswersFile {
  answers: Answers
  providerInput: Record<string, string>
  resendApiKey: string
  googleInput: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }
}

const validName = isValidCliName
const validEmail = isValidEmail

const REQUIRED_ANSWER_KEYS: Array<keyof Answers> = [
  'projectName', 'dirName', 'workerName', 'dbName', 'bucketName',
  'ghOwner', 'repoName', 'provider', 'contactToEmail', 'resendFromEmail',
]

/**
 * Load the replayable E2E answer file (`--answers`). This is an
 * automation affordance only — the interactive flow stays the main path.
 * Secrets pasted here land in .env (gitignored), never in state.json.
 */
export function loadAnswersFile(path: string): AnswersFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`--answers: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('--answers: file must contain a JSON object.')

  const file = parsed as AnswersFile
  const errors: string[] = []

  if (!file.answers || typeof file.answers !== 'object') errors.push('missing "answers" object')
  else {
    const answers = file.answers as unknown as Record<string, unknown>
    for (const key of REQUIRED_ANSWER_KEYS) {
      if (typeof answers[key] !== 'string' || (answers[key] as string).trim() === '') errors.push(`answers.${key} is missing`)
    }
    if (answers.provider !== undefined && !['creem', 'stripe', 'paypal'].includes(answers.provider as string)) {
      errors.push('answers.provider must be creem | stripe | paypal')
    }
    if (typeof answers.googleEnabled !== 'boolean') errors.push('answers.googleEnabled must be boolean')
    for (const key of ['projectName', 'workerName', 'dbName', 'dirName'] as const) {
      if (typeof answers[key] === 'string' && !validName(answers[key] as string)) errors.push(`answers.${key} must be lowercase a-z 0-9 hyphens (no leading/trailing dash, ≤63 chars)`)
    }
    if (typeof answers.bucketName === 'string' && !validName(answers.bucketName as string)) errors.push('answers.bucketName must be lowercase a-z 0-9 hyphens (no leading/trailing dash, 3–63 chars)')
    if (typeof answers.repoName === 'string' && !validName(answers.repoName as string)) errors.push('answers.repoName must be lowercase a-z 0-9 hyphens (no leading/trailing dash, ≤63 chars)')
    if (typeof answers.ghOwner === 'string' && !isValidGhOwner(answers.ghOwner as string)) errors.push('answers.ghOwner must be a valid GitHub user/org handle (≤39 chars, no leading/trailing dash)')
    if (typeof answers.contactToEmail === 'string' && !validEmail(answers.contactToEmail as string)) errors.push('answers.contactToEmail must be an email')
  }

  if (typeof file.resendApiKey !== 'string' || file.resendApiKey.trim() === '') errors.push('resendApiKey is missing')
  if (typeof file.providerInput !== 'object' || file.providerInput === null) errors.push('missing "providerInput" object')
  else {
    const provider = (file.answers as Answers | undefined)?.provider as Provider | undefined
    if (provider && PROVIDERS[provider]) {
      const spec = PROVIDERS[provider]
      for (const key of [...spec.secretKeys, ...spec.publicIdKeys]) {
        const value = file.providerInput[key]
        if (typeof value !== 'string' || value.trim() === '') errors.push(`providerInput.${key} is missing`)
        else {
          try {
            assertNotBanned(value)
          } catch {
            errors.push(`providerInput.${key} uses banned placeholder wording`)
          }
        }
      }
    }
  }

  if (file.answers?.googleEnabled) {
    if (!file.googleInput?.GOOGLE_CLIENT_ID?.trim()) errors.push('googleEnabled=true needs googleInput.GOOGLE_CLIENT_ID')
    if (!file.googleInput?.GOOGLE_CLIENT_SECRET?.trim()) errors.push('googleEnabled=true needs googleInput.GOOGLE_CLIENT_SECRET')
  } else {
    file.googleInput = file.googleInput ?? {}
  }

  // final set re-checked through the shared grid (same source as prompts)
  if (file.answers) {
    const grid: Array<[Parameters<typeof validateNameField>[0], string | undefined]> = [
      ['project', file.answers.projectName],
      ['dirName', file.answers.dirName],
      ['worker', file.answers.workerName],
      ['db', file.answers.dbName],
      ['bucket', file.answers.bucketName],
      ['ghOwner', file.answers.ghOwner],
      ['repo', file.answers.repoName],
      ['email', file.answers.contactToEmail],
    ]
    const gridErrors = grid
      .map(([kind, value]) => validateNameField(kind, value as string | undefined))
      .filter((value) => value !== undefined)
    errors.push(...gridErrors.map((error) => `answers: ${error}`))
  }
  const answerValues = (file.answers ?? {}) as unknown as Record<string, unknown>
  if (answerValues.workerName === TEMPLATE_IDENTITY.workerName || answerValues.bucketName === TEMPLATE_IDENTITY.bucketName) {
    errors.push('names must differ from the template identity (tanship-template-1 …)')
  }

  if (errors.length > 0) {
    throw new Error(`--answers file invalid:\n${errors.map((e) => `- ${e}`).join('\n')}`)
  }

  file.providerInput = Object.fromEntries(
    Object.entries(file.providerInput).map(([key, value]) => [key, value.trim()]),
  )
  file.resendApiKey = file.resendApiKey.trim()
  return file
}
