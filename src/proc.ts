import { spawn } from 'node:child_process'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  onStdout?: (chunk: string) => void
  onStderr?: (chunk: string) => void
  timeoutMs?: number
}

/**
 * Plan rule: every cf subprocess gets explicit CLOUDFLARE_ACCOUNT_ID /
 * CLOUDFLARE_API_TOKEN — native cf does not read `.env` by itself.
 */
export function cfEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const token = base.CLOUDFLARE_API_TOKEN?.trim() ?? ''
  const account = base.CLOUDFLARE_ACCOUNT_ID?.trim() ?? ''
  const missing: string[] = []
  if (!token) {
    missing.push('CLOUDFLARE_API_TOKEN — create one at https://dash.cloudflare.com/profile/api-tokens (template: "Edit Cloudflare Workers") and export it in your shell.')
  }
  if (!account) {
    missing.push('CLOUDFLARE_ACCOUNT_ID — copy it from the Cloudflare Dashboard homepage right sidebar and export it in your shell.')
  }
  if (missing.length > 0) {
    throw new Error(`Missing Cloudflare tooling environment variables:\n${missing.map((m) => `- ${m}`).join('\n')}`)
  }
  return { ...base, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account }
}

export async function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let killer: NodeJS.Timeout | null = null

    const finish = (result: RunResult) => {
      if (settled) return
      settled = true
      if (killer) clearTimeout(killer)
      resolve(result)
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stdout += text
      options.onStdout?.(text)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stderr += text
      options.onStderr?.(text)
    })
    child.on('error', (error) => {
      if (!settled) {
        settled = true
        reject(new Error(`Failed to start ${command}: ${error instanceof Error ? error.message : String(error)}`))
      }
    })
    child.on('close', (code) => {
      finish({ code: code ?? 1, stdout, stderr })
    })

    if (options.timeoutMs !== undefined) {
      killer = setTimeout(() => {
        child.kill('SIGKILL')
      }, options.timeoutMs)
    }
  })
}
