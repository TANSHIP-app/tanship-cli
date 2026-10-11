import type { Answers } from './types.js'

/** Secret names referenced in reports — values are never echoed. */
export const SECRET_NAMES = [
  'BETTER_AUTH_SECRET',
  'NEWSLETTER_TOKEN_SECRET',
  'CONTACT_FORM_SECRET',
] as const

export interface ReportInput {
  answers: Answers
  origin: string
  repoUrl: string
  d1Name: string
  d1Id: string
  bucketName: string
  hasApiTokenInEnv: boolean
}

export function buildReport(input: ReportInput): string {
  const { answers } = input
  const lines: string[] = []

  lines.push('')
  lines.push('════════════════════════════════════════════════════════')
  lines.push(' TANSHIP CLI — done. Project summary')
  lines.push('════════════════════════════════════════════════════════')
  lines.push('')
  lines.push(`Site              ${input.origin}`)
  lines.push(`GitHub repo       ${input.repoUrl} (private, upstream → ${'TANSHIP-app/tanship_template_1'})`)
  lines.push('')
  lines.push('Cloudflare resources created')
  lines.push(`  D1 database     ${input.d1Name} (${input.d1Id})`)
  lines.push(`  R2 bucket       ${input.bucketName}`)
  lines.push(`  Worker          ${answers.workerName}`)
  lines.push('')
  lines.push('Local dev')
  lines.push('  cd ' + answers.dirName)
  if (!input.hasApiTokenInEnv) {
    lines.push('  Add CLOUDFLARE_API_TOKEN to .env so future deploys work from a fresh terminal (it currently lives only in your shell).')
  }
  lines.push('  pnpm dev')
  lines.push('')

  lines.push('────────────────────────────────────────────────────────')
  lines.push('Action checklist (real values to fill in)')
  lines.push('────────────────────────────────────────────────────────')
  lines.push('1. Turnstile — .env keys VITE_TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY currently hold neutral placeholders.')
  lines.push('   Create real widget keys for your deployed hostname, then rerun:')
  lines.push('     pnpm cloudflare:sync-env && pnpm deploy:production')
  lines.push('2. Chatwoot — .env key VITE_CHATWOOT_WEBSITE_TOKEN holds a neutral placeholder.')
  lines.push('   Create a Website Inbox at https://app.chatwoot.com, paste the token, then rerun the two commands above.')
  lines.push(`3. RESEND_FROM_EMAIL — currently "${answers.resendFromEmail}". It passes validation but cannot send mail;`)
  lines.push('   replace it with a verified sender address, then rerun the two commands above.')
  if (answers.provider === 'creem') {
    lines.push('4. Creem products — switch CREEM_MODE to live only after creating real products; webhook secret comes from your Creem dashboard.')
  }
  if (!answers.googleEnabled) {
    lines.push('5. Google sign-in — disabled (GOOGLE_CLIENT_ID/SECRET left empty). To enable later, fill both plus VITE_GOOGLE_CLIENT_ID and redeploy.')
  }
  lines.push('6. Admin console — bootstrap allowlist is OFF (ADMIN_EMAILS is empty). Grant admins by hand in the remote D1, or fill ADMIN_EMAILS in .env (comma-separated emails) and rerun the two commands above.')
  lines.push('')

  lines.push('────────────────────────────────────────────────────────')
  lines.push('Operations cheat-sheet')
  lines.push('────────────────────────────────────────────────────────')
  lines.push('Remote schema migration (after .env changes)')
  lines.push('  pnpm db:migrate:remote')
  lines.push('Upgrades (template updates)')
  lines.push('  git fetch upstream && git merge upstream/main (resolve conflicts yourself; the CLI never touches upgrades)')
  lines.push('Logs on demand')
  lines.push(`  npx wrangler tail ${answers.workerName}`)
  lines.push('Teardown (manual — the CLI does not delete resources; non-interactive cf needs --force and you must check the output, "Aborted." + exit 0 is a trap)')
  lines.push(`  cf d1 delete ${input.d1Name} --force ; cf r2 bucket delete ${input.bucketName} --force`)
  lines.push(`  cf workers delete ${answers.workerName} --force`)
  lines.push(`  gh repo delete ${answers.ghOwner}/${answers.repoName} --yes   (requires delete_repo scope)`)
  lines.push('')
  lines.push('State: <project>/.tanship/state.json holds progress + non-secret answers only.')
  lines.push('════════════════════════════════════════════════════════')
  return lines.join('\n')
}
