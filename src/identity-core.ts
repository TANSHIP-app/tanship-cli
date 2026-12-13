/**
 * Identity values the template still ships in checked-in files. Step 5 rewrites
 * them; the residue scan looks for the worker name, the D1 id and the origin
 * host. These MUST mirror the real template; E2E keeps them honest.
 */
export const TEMPLATE_IDENTITY = {
  workerName: 'tanship-template-1',
  dbName: 'tanship-template-1',
  dbId: '2394e152-1427-4299-9d68-52e7044a349d',
  bucketName: 'tanship-template-1-assets',
  origin: 'https://tanship-template-1.pang3fan.workers.dev',
  originHost: 'tanship-template-1.pang3fan.workers.dev',
} as const

export interface Identity {
  workerName: string
  dbName: string
  dbId: string
  bucketName: string
  origin: string
  originHost: string
}

export interface RewriteRule {
  /** exact literal to replace (not a regex) */
  from: string
  to: string
  /** short human label used in errors */
  label: string
  /** a rule marked optional may be absent today (e.g. a bucket mention the
   * template README currently lacks) — finding it still rewrites it; absence
   * stays silent instead of failing the strict “找不到即报错” gate */
  optional?: boolean
}

export interface RewriteSpec {
  file: string
  rules: RewriteRule[]
}

export interface ResidueMatch {
  file: string
  line: number
  pattern: string
}

/**
 * Precise residue patterns. Bare `pang3fan` is deliberately NOT a pattern:
 * the dependency name `@pang3fan-creator/analytics-kit` must never be touched.
 */
export function residuePatterns(oldIdentity: typeof TEMPLATE_IDENTITY): string[] {
  return [
    oldIdentity.workerName,
    oldIdentity.dbId,
    oldIdentity.originHost,
  ]
}
