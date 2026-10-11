/**
 * Single source of truth for every name the CLI creates or rewrites.
 * Both input paths (interactive prompts and --answers replay) MUST validate
 * through this module so the two asymmetric paths drift no more.
 *
 * Cloudflare facts baked in:
 * - Worker names: DNS label ⇒ ≤63 chars, must not start/end with a dash.
 * - R2 buckets: 3–63 chars, must not start/end with a hyphen.
 */

/** RFC-style DNS-label shape for lowercase names. */
export const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** GitHub user/org handle. */
export const GH_OWNER_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/

export const WORKER_NAME_MAX = 63
export const BUCKET_NAME_MIN = 3
export const BUCKET_NAME_MAX = 63

export interface NameField {
  kind: 'project' | 'dirName' | 'worker' | 'db' | 'bucket' | 'repo' | 'ghOwner' | 'email'
}

export function isValidCliName(value: string): boolean {
  return NAME_PATTERN.test(value) && value.length <= WORKER_NAME_MAX
}

export function isValidBucketName(value: string): boolean {
  return NAME_PATTERN.test(value) && value.length >= BUCKET_NAME_MIN && value.length <= BUCKET_NAME_MAX
}

export function isValidGhOwner(value: string): boolean {
  return GH_OWNER_PATTERN.test(value)
}

export function isValidEmail(value: string): boolean {
  return /\S+@\S+\.\S+/.test(value)
}

const kindLabel = (kind: NameField['kind']): string =>
  kind === 'project' ? 'Project name'
  : kind === 'dirName' ? 'Directory name'
  : kind === 'worker' ? 'Worker name'
  : kind === 'db' ? 'D1 database name'
  : kind === 'bucket' ? 'Bucket name'
  : kind === 'repo' ? 'Repository name'
  : kind === 'ghOwner' ? 'GitHub owner'
  : 'Email'

const cliNameError = (kind: NameField['kind'], value: string): string => {
  const label = kindLabel(kind)
  if (!/^[a-z0-9-]*$/.test(value)) return `${label} must use lowercase letters, numbers and hyphens only.`
  if (value.length > WORKER_NAME_MAX) return `${label} must be ${WORKER_NAME_MAX} characters or fewer (DNS label limit).`
  if (/^-/.test(value)) return `${label} must not start with a hyphen.`
  if (/-$/.test(value)) return `${label} must not end with a hyphen.` // Cloudflare workers.dev and R2 both reject trailing dashes
  return `${label} must start with a letter or number.`
}

/** Machine-grade validator for the final answer set (no TTY involvement). */
export function validateNameField(kind: NameField['kind'], value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === '') return `${kindLabel(kind)} is required.`
  const trimmed = value.trim()
  if (kind === 'email') return isValidEmail(trimmed) ? undefined : `${kindLabel(kind)} is not a valid email address.`
  if (kind === 'ghOwner') return isValidGhOwner(trimmed) ? undefined : `${kindLabel(kind)} must be a valid GitHub user/org handle.`
  if (kind === 'bucket') {
    if (!isValidBucketName(trimmed)) {
      if (trimmed.length < BUCKET_NAME_MIN || trimmed.length > BUCKET_NAME_MAX) {
        return `${kindLabel(kind)} must be 3–63 characters (Cloudflare R2 limit), no leading/trailing hyphen.`
      }
      return cliNameError(kind, trimmed)
    }
    return undefined
  }
  return isValidCliName(trimmed) ? undefined : cliNameError(kind, trimmed)
}
