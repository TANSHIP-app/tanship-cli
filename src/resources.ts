import type { RunResult } from './proc.js'

export class R2NameTakenGlobally extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'R2NameTakenGlobally'
  }
}

export interface D1Entry {
  name: string
  uuid: string
}

function extractJsonArray(stdout: string): unknown[] | null {
  try {
    const parsed = JSON.parse(stdout) as unknown
    if (Array.isArray(parsed)) return parsed
  } catch {
    /* fall through to embedded-array extraction */
  }
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(stdout.slice(start, end + 1)) as unknown
      if (Array.isArray(parsed)) return parsed
    } catch {
      return null
    }
  }
  return null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Parse `cf d1 list` output. Tolerant to banners/spinners around the JSON,
 * and to name/uuid key order.
 */
export function parseD1List(stdout: string): D1Entry[] {
  const array = extractJsonArray(stdout)
  const entries: D1Entry[] = []
  if (array) {
    for (const item of array) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>
        const name = typeof record.name === 'string' ? record.name : undefined
        const uuid = typeof record.uuid === 'string'
          ? record.uuid
          : typeof record.id === 'string'
            ? record.id
            : undefined
        if (name && uuid) entries.push({ name, uuid })
      }
    }
  }
  if (entries.length === 0) {
    // last resort: plain-text pairing of a name with a uuid on the same line
    const uuidRegex = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i
    for (const line of stdout.split(/\r?\n/)) {
      const match = line.match(uuidRegex)
      if (!match) continue
      const name = line.replace(match[0], '').trim().split(/[\s|]+/).filter(Boolean).at(-1)
      if (!name) continue
      entries.push({ name, uuid: match[0] })
    }
  }
  return entries
}

export function parseR2List(stdout: string): string[] {
  const array = extractJsonArray(stdout)
  const names: string[] = []
  if (array) {
    for (const item of array) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>
        if (typeof record.name === 'string') names.push(record.name)
      }
    }
  }
  if (names.length === 0) {
    const regex = /"name"\s*:\s*"([^"]+)"/g
    let match = regex.exec(stdout)
    while (match) {
      names.push(match[1] ?? '')
      match = regex.exec(stdout)
    }
  }
  return names.filter(Boolean)
}

export type RunImpl = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => Promise<RunResult>

export interface EnsureOptions {
  projectDir: string
  name: string
  env: NodeJS.ProcessEnv
  /** injectable for tests; defaults to proc.run (pnpm exec cf …) */
  runImpl?: RunImpl
  log?: (message: string) => void
}

const defaultRun: RunImpl = (command, args, options) =>
  import('./proc.js').then((proc) => proc.run(command, args, options))

const cfArgs = (rest: string[]): string[] => ['exec', 'cf', ...rest]

/** Step 4 (D1): create with `--name`, read back via `cf d1 list`; reuse if it already exists. */
export async function ensureD1(options: EnsureOptions): Promise<{ name: string; uuid: string; created: boolean }> {
  const { projectDir, name, env, runImpl = defaultRun } = options
  const create = await runImpl(
    'pnpm',
    cfArgs(['d1', 'create', '--name', name]),
    { cwd: projectDir, env },
  )
  const list = await runImpl('pnpm', cfArgs(['d1', 'list']), { cwd: projectDir, env })
  const entry = parseD1List(list.stdout).find((item) => item.name === name && UUID_PATTERN.test(item.uuid))
  if (!entry) {
    throw new Error(
      `D1 readback failed: database "${name}" not found in \`cf d1 list\` output.\nCreate exit code: ${create.code}\nList exit code: ${list.code}\nList output tail: ${list.stdout.slice(-400)}`,
    )
  }
  // sanity: an existing database means the create above failed loudly but got reused
  return { name: entry.name, uuid: entry.uuid, created: create.code === 0 }
}

const NAME_CONFLICT_HINT = /already exist|taken|in use|bucket.*(?<!\w)exist/i

/** Step 4 (R2): create the bucket; reuse when this account owns the name, hard-stop when another account does. */
export async function ensureR2(options: EnsureOptions): Promise<{ name: string; created: boolean }> {
  const { projectDir, name, env, runImpl = defaultRun } = options
  const create = await runImpl(
    'pnpm',
    cfArgs(['r2', 'buckets', 'create', '--name', name]),
    { cwd: projectDir, env },
  )
  const list = await runImpl('pnpm', cfArgs(['r2', 'buckets', 'list']), { cwd: projectDir, env })
  const owned = parseR2List(list.stdout).includes(name)
  if (create.code === 0 && !owned) {
    throw new Error(`R2 readback failed: bucket "${name}" not found in \`cf r2 buckets list\` output.\nList output tail: ${list.stdout.slice(-400)}`)
  }
  if (create.code !== 0 && !owned) {
    const errText = `${create.stderr}\n${create.stdout}`
    if (!NAME_CONFLICT_HINT.test(errText)) {
      // permission/network/token problems must not masquerade as a rename problem
      throw new Error(
        `R2 bucket create failed (exit ${create.code}) and this account does not own "${name}" — this does not look like a name conflict. Check token scopes and network.\nCreate output tail: ${errText.slice(-500)}`,
      )
    }
    throw new R2NameTakenGlobally(
      `R2 bucket name "${name}" cannot be used: creation failed and the account does not own it (bucket names are globally unique).\nCreate output tail: ${errText.slice(-400)}\nPick a different bucket name and retry.`,
    )
  }
  return { name, created: create.code === 0 }
}

export interface SubdomainOptions {
  accountId: string
  token: string
  fetchImpl?: typeof fetch
}

/**
 * REST GET /accounts/{id}/workers/subdomain — the registered workers.dev
 * suffix for the account. Unregistered accounts must register first
 * (Dashboard → Workers & Pages → Subdomain) or the first deploy fails.
 */
export async function fetchSubdomain(options: SubdomainOptions): Promise<string> {
  const doFetch = options.fetchImpl ?? fetch
  const response = await doFetch(`https://api.cloudflare.com/client/v4/accounts/${options.accountId}/workers/subdomain`, {
    headers: { Authorization: `Bearer ${options.token}` },
  })
  if (!response.ok) {
    // 401/403 here means the token is invalid or lacks scope — pointing at
    // the Dashboard subdomain page would send diagnosis in the wrong direction
    throw new Error(
      `Could not read the workers.dev subdomain endpoint: HTTP ${response.status} ${response.statusText}. Check CLOUDFLARE_API_TOKEN validity and scopes first (https://dash.cloudflare.com/profile/api-tokens).`,
    )
  }
  type SubdomainResponse = { success?: boolean; result?: { subdomain?: string | null } | null; errors?: unknown }
  let json: SubdomainResponse | null = null
  try {
    json = (await response.json()) as SubdomainResponse
  } catch {
    throw new Error(`Could not parse the workers.dev subdomain endpoint response (HTTP ${response.status}).`)
  }
  const subdomain = json?.result?.subdomain ?? ''
  if (!subdomain) {
    throw new Error('This Cloudflare account has no registered workers.dev subdomain. Register one in the Dashboard (Workers & Pages → Subdomain), then retry.')
  }
  return subdomain
}
