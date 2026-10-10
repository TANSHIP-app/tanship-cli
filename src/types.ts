export type Provider = 'creem' | 'stripe' | 'paypal'

export interface Answers {
  projectName: string
  dirName: string
  workerName: string
  dbName: string
  bucketName: string
  ghOwner: string
  repoName: string
  provider: Provider
  googleEnabled: boolean
  contactToEmail: string
  resendFromEmail: string
}

export interface CreatedResources {
  d1Name?: string
  d1Id?: string
  bucketName?: string
  subdomain?: string
  origin?: string
  repoUrl?: string
}

export interface State {
  version: 1
  step: number
  answers: Answers
  createdResources: CreatedResources
}

/** Steps are saved as "next step to execute" after each completed step. */
export const STEPS = {
  PREFLIGHT: 0,
  ANSWERS: 1,
  CLONE: 2,
  INSTALL: 3,
  RESOURCES: 4,
  REWRITE: 5,
  ENV: 6,
  MIGRATE: 7,
  DEPLOY: 8,
  GITHUB: 9,
  REPORT: 10,
  DONE: 11,
} as const

export const TEMPLATE_REPO = 'TANSHIP-app/tanship_template_1'
