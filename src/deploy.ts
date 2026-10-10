import { cfEnv, run } from './proc.js'

export interface DeployOptions {
  projectDir: string
  env: NodeJS.ProcessEnv
  runImpl?: typeof run
  log?: (chunk: { stream: 'out' | 'err'; text: string }) => void
}

/**
 * First production deploy (plan §3 Step 8):
 *   preflight → sync check → build → `cf deploy --prebuilt --mode production --secrets-file`
 * cf subprocesses inherit explicit credentials from cfEnv.
 */
export async function firstProductionDeploy(options: DeployOptions): Promise<string> {
  const runImpl = options.runImpl ?? run
  const result = await runImpl('pnpm', ['deploy:production'], {
    cwd: options.projectDir,
    env: cfEnv(options.env),
    onStdout: (text) => options.log?.({ stream: 'out', text }),
    onStderr: (text) => options.log?.({ stream: 'err', text }),
  })
  const output = `${result.stdout}\n${result.stderr}`
  if (result.code !== 0) {
    throw new Error(
      `pnpm deploy:production failed (exit ${result.code}).\nOutput tail:\n${output.slice(-1600)}`,
    )
  }
  if (/preflight failed|sync failed|build failed|deployment failed/i.test(output)) {
    throw new Error(`Deployment output signals failure despite exit 0:\n${output.slice(-1600)}`)
  }
  return output
}

export interface PollOriginOptions {
  origin: string
  tries?: number
  intervalMs?: number
  fetchImpl?: typeof fetch
  log?: (message: string) => void
}

/** Post-deploy health check: the origin must answer (any non-5xx) within tries × interval. */
export async function pollOrigin(options: PollOriginOptions): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch
  const tries = options.tries ?? 15
  const intervalMs = options.intervalMs ?? 10_000
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8_000)
      const response = await doFetch(options.origin, { redirect: 'manual', signal: controller.signal })
      clearTimeout(timer)
      if (response.status < 500) {
        options.log?.(`Origin is live (${response.status} on attempt ${attempt}).`)
        return
      }
    } catch {
      /* retry below */
    }
    if (attempt < tries) {
      options.log?.(`Origin not answering yet (attempt ${attempt}/${tries}); retrying in ${Math.round(intervalMs / 1000)}s…`)
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
  }
  throw new Error(`Deployed origin ${options.origin} did not answer successfully within ${tries} attempts. Check \`npx wrangler tail\` and the dashboard.`)
}
