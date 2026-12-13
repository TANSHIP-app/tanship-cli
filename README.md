# tanship-cli

`npx tanship-cli create` — one guided run that turns a fresh TANSHIP template clone into a deployed, privately-owned project:

1. preflight toolcheck (node ≥22, pnpm, git, gh auth, Cloudflare credentials)
2. guided questionnaire + single overview confirm
3. clone `TANSHIP-app/tanship-template` (remote renamed to `upstream`)
4. `pnpm install` + `cloudflare.vars.json` `{}` placeholder (fresh-clone guard)
5. Cloudflare D1 + R2 creation with read-back (reuses existing names; a globally-taken R2 name forces a rename)
6. identity rewrite of the docs/test fixtures the template still ships + **residue scan** (must be 0 matches); resource identity itself is written into `.env`
7. `.env` generation (3 generated secrets, pasted keys, neutral placeholders for inactive providers / Turnstile / Chatwoot) + `pnpm cloudflare:sync-env`
8. D1 migrations (`--local`, then `--remote`) — completion markers + quiet-window settle + SIGTERM/SIGKILL, exit-0-without-marker is treated as failure; cf 1.0.0 exits by itself (re-verified 2026-12-13) and the guard stays for whichever build regresses
9. first `pnpm deploy:production` + origin health poll
10. commit + private GitHub repo (`gh repo create --private --source . --remote origin --push`)
11. final report (names only — secret values are never echoed)

## Requirements

- Node ≥22, pnpm, git
- GitHub CLI authenticated (`gh auth login`) with access to the private template repo
- Shell exports:
  - `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN` (template: “Edit Cloudflare Workers”)

Every spawned `cf` command gets these variables injected explicitly — cf does not read `.env` by itself. The token intentionally lives only in the shell + `.env` (never written by the CLI into state).

## Usage

```bash
npx tanship-cli create                     # interactive from scratch
npx tanship-cli create --name my-app       # pre-fill the project name
npx tanship-cli create --dry-run           # Steps 0–1 only, zero creation
npx tanship-cli create --resume            # continue an interrupted run
```

Progress lives in `<project>/.tanship/state.json` — non-secret answers and created-resource ids only. Pasted credentials go into `<project>/.env` (gitignored) and are never persisted to state.

## Replayable automation mode (`--answers`)

For E2E reproducibility (“one command, from zero to deployed, rerunnable”):

```bash
npx tanship-cli create --answers ./e2e-answers.json
```

Automation replays still pause at the overview confirm (one Enter / one expect send) before anything is created — a human stays on the trigger. The JSON file shape (validated strictly):

```jsonc
{
  "answers": {
    "projectName": "acme",      // also dir, worker, db, repo defaults
    "dirName": "acme",
    "workerName": "acme",
    "dbName": "acme",
    "bucketName": "acme-assets",
    "ghOwner": "acme-org",
    "repoName": "acme",
    "provider": "creem",         // creem | stripe | paypal
    "googleEnabled": false,
    "contactToEmail": "ops@acme.dev",
    "resendFromEmail": "Acme <noreply@example.com>"
  },
  "providerInput": { /* every key for the chosen provider */ },
  "resendApiKey": "re_...",
  "googleInput": { "GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "" }
}
```

The overview confirm step stays interactive on purpose: automation replays are explicitly confirmed by a human (or `expect`) before anything is created.

## Contract points (template ↔ CLI)

Changing any of these in the template means a CLI release:

- Template repo: `TANSHIP-app/tanship-template` (`gh repo clone`, HTTPS)
- Script names: `cloudflare:sync-env`, `deploy:check`, `deploy:production`, `db:migrate:local`, `db:migrate:remote`, `build`
- Env names (full list from `.env.example`):
  - public: `VITE_*`, `VITE_BRAND_NAME`, `PAYMENT_PROVIDER`, `CREEM_MODE`, `CREEM_PRODUCT_*_ID`, `STRIPE_PRICE_*_ID`, `PAYPAL_MODE`, `PAYPAL_CLIENT_ID`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_PLAN_*_ID`, `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, `RESEND_FROM_EMAIL`, `CONTACT_TO_EMAIL`, `VITE_TURNSTILE_SITE_KEY`, `VITE_ENABLE_TWITTER_TESTIMONIALS`, `VITE_TESTIMONIAL_TWEET_IDS`, `ADMIN_EMAILS`
  - secrets: `BETTER_AUTH_SECRET`, `NEWSLETTER_TOKEN_SECRET`, `CONTACT_FORM_SECRET`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`, `GOOGLE_CLIENT_SECRET`, `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYPAL_CLIENT_SECRET`
  - tooling: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_DATABASE_ID`, `CLOUDFLARE_WORKER_NAME`, `CLOUDFLARE_DATABASE_NAME`, `CLOUDFLARE_BUCKET_NAME`
- Config structure: `cloudflare.vars.json` (local-only, imported by `cloudflare.config.ts`), D1 binding under `worker.env.DB` (`name`, `id`), R2 binding `ASSETS_R2` (`name`)
- **Resource identity lives in `.env`** (template refactor, 2026-12): `cloudflare.config.ts` and every deploy script read worker/database/bucket names through `scripts/cloudflare-resources.mjs`, so Step 6 writes the four `CLOUDFLARE_*` identity values and no source file carries literals to rewrite
- Identity rewrite checklist (plan §3 Step 5 — 6 files):

| # | File | Rewritten |
|---|------|-----------|
| 1 | `src/tests/cloudflare-env-sync.test.ts` | D1 id fixture |
| 2 | `src/tests/deploy-preflight.test.ts` | D1 id fixture |
| 3 | `src/tests/analytics-host.test.tsx`, `src/tests/auth-handler-identity.test.ts` | origin fixtures |
| 4 | `README.md` | origin host, worker/db name, tail name |
| 5 | `src/server/AGENTS.md` | bucket example, tail name |
| 6 | `.env` | generated in Step 6 — carries the resource identity, not rewritten in Step 5 |

Residue scan patterns are precise literals: template worker name, template D1 id, template `workers.dev` origin host. Bare account handles are deliberately not scanned (they would mis-hit the dependency name `@pang3fan-creator/analytics-kit`).

## Development

```bash
pnpm install
pnpm exec tsc --noEmit          # typecheck
pnpm build                      # emit dist/
pnpm exec vitest run test/<name>.test.ts   # targeted suites
```

Test suites: `identity` (rewrite engine + residue scan + resume mode), `migrate` (hang → marker → SIGTERM handling), `envfile` (rendering + placeholder rules), `state` (no secrets persisted), `proc` (credential injection), `resources` (D1/R2 parse + reuse logic + subdomain), `preflight` (Step 0 gates), `report` (names-only guarantee).

E2E (stays out of unit runs): real Cloudflare resources, strictly serial, one round-trip per round; artifacts under `test/e2e/`.
