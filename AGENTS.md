# AGENTS.md — guidance for AI agents working in this repository

> Audience: any AI coding agent (OpenCode / pi / Claude etc.) opening, reviewing, or extending `tanship-cli`. Business context and the external contract live in `README.md` and `docs/tanship-cli-plan.md`; this file covers **working rules and evidenced facts only** — no marketing copy. The filename is intentionally all-caps downstream-standard `AGENTS.md`.

## Project in one paragraph

The CLI turns a fresh private clone of `TANSHIP-app/tanship-template` into a deployed, privately-owned project in one guided run: Cloudflare D1/R2 → identity rewrite → `.env` (which carries the resource identity) → migrations → first production deploy → private GitHub repo. Node ≥22 + TypeScript (NodeNext, strict) + `@clack/prompts` (the only runtime dependency).

## Hard rules (red lines — enforced by tests and design, never weaken them)

1. **Package surface**: `files: ["dist", "README.md"]`. NEVER add template content or any TANSHIP-owned secret to the npm package.
2. **Secrets live only in `.env`**: `.tanship/state.json` carries progress and non-secret answers only — `assertNoSecrets` (`src/state.ts`) refuses keys matching KEY/SECRET/TOKEN/PASSWORD/CREDENTIAL shapes at any depth. Do not try to bypass it.
3. **Two input paths, one validator**: the interactive questionnaire and the `--answers` replay MUST both validate through `src/names.ts` (the single source of truth). Local inline regexes were drift — the second review round caught and removed them.
4. **Identity rewrite = exact-literal rules** (`src/identity.ts`; see README Contract points). A pattern missing from the cloned template is a hard error (“template contract changed?”). Only rules marked `optional` may be absent (e.g. the R2 bucket mention that the template README currently does not contain). Since the 2026-12 template refactor the surface is 6 docs/test files — `cloudflare.config.ts` and the deploy scripts read resource identity from `.env` via `scripts/cloudflare-resources.mjs`, and Step 6 writes it there instead.
5. **Residue scan** patterns are precise literals only: worker name, D1 id, `workers.dev` origin host. NEVER use bare `pang3fan` as a scan pattern — the dependency name `@pang3fan-creator/analytics-kit` would be mis-hit (explicit plan-level ban).
6. **Every cf subprocess gets explicit `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`** (`src/proc.ts` `cfEnv`) — native cf does not read `.env`.
7. **Never trust bare exit codes from cf**: non-interactive destructive commands print `Aborted.` and exit 0 (trapped in the template's own AGENTS.md). Require output markers instead.
8. **`cf d1 migrations apply` hangs after finishing** (verified twice on beta.13/14, even with zero pending migrations — **gone on cf 1.0.0**, re-verified 2026-12-13: apply 3.0 s, no-op 1.1 s, local 1.9 s, all exiting by themselves; see `test/e2e/cf-1.0.0-migrations-2026-12-13.log` — the guard stays as the fallback if the hang returns). Only the marker-detection path in `src/migrate.ts` may run migrations (JSON-array tail / “No migrations to apply”, settle window, SIGTERM→SIGKILL). Never pass `--quiet` — it swallows the completion markers too.
9. **Remote migration form is the bare invoke**: `pnpm exec cf d1 migrations apply <id>` — NO `--remote` (still absent in cf 1.0.0, verified 2026-12-13; beta.13 rejected it too), NO `--dir` (1.0.0 accepts it, but the template keeps migrations in the default `./migrations`); the local branch adds `--local --persist-to .cloudflare/state`.
10. **The template's `loadDeploymentEnv` lets `.env` fully shadow the shell environment**: an empty `CLOUDFLARE_API_TOKEN` line silently overrides the terminal token (E2E round 1 live catch; the fix is the Step-8 backfill of the token into `.env`). Keep that guard.
11. `--resume` and `--dry-run` are mutually exclusive and guarded in `src/cli.ts` (resume touches real resources; there is nothing to simulate).
12. **The `--answers` replay must keep the overview confirm** — automation never skips the human on the trigger. Unknown CLI args are always surfaced as warnings, never swallowed (`--dryrun` must not become a real run through sheer silence).
13. **Resume renames must be merged back into state and persisted** (`runResumeFlow`) — answers kept only in `collected` are invisible to the pipeline and turn the documented “edit bucketName and rerun” recovery into a dead loop (openCode review P1 catch).

## Evidenced external quirks (remember before touching scripts)

- Template-side Google pairing gate: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` must be both set or both empty; a single-sided value is rejected by sync. The earlier “non-empty `disabled` placeholder” idea was overturned by template-side ② — declined Google means BOTH empty; the deploy-side secrets file is generated from the FULL secret-name list (the required name is never absent), and E2E round 1 proved the empty secret passes the server.
- **Resource identity is `.env`-driven** (template refactor, 2026-12-08/09): `CLOUDFLARE_WORKER_NAME`, `CLOUDFLARE_DATABASE_NAME`, `CLOUDFLARE_BUCKET_NAME` and `CLOUDFLARE_DATABASE_ID` must all be non-empty or `cloudflare:sync-env` fails validation and `cloudflare.config.ts` resolves empty names into every cf command. `VITE_BRAND_NAME` defaults to `TANSHIP Template` in `.env.example`, so the CLI must overwrite it (it uses the project name) or customer sites keep the template brand in page titles, OG cards and e-mail subjects.
- npm publish must target `https://registry.npmjs.org` (npmmirror is read-only and cannot publish). A first package may briefly show a `0.0.0-stage` audit stub; minutes later the real version lands and `latest` moves to it — harmless, not a squatting race.
- Join paths with `node:path` (`isAbsolute` / `resolve`) — string stitching re-scopes Windows drive-letter paths (caught by the second review round).
- clack's `defaultValue` is never re-validated: validation runs at keypress time and the default is applied at finalize — any new text question must also pass the final-grid re-check in `collectAnswers` (empty submit smuggling is closed from the values side).
- Template-side ②③④ and the ① history scrub (filter-repo) have landed; future template development must keep those contracts intact (Google pairing gate, `.tanship/` ignored, identity literals centralized in fixtures).

## Working conventions

- **Tests are targeted only**: `pnpm exec vitest run test/<name>.test.ts` — the repo policy forbids one-shot full-suite runs (owner rule). Failure-mode-first (TDD): write the failing tests before implementing a new subsystem or fix. Unit tests must mock subprocesses and network completely.
- **Real-resource E2E lives under `test/e2e/`** and is strictly serial, one round at a time. The committed logs (`test/e2e/*.log`) are evidence artifacts — do not prune them casually.
- Keep `pnpm exec tsc --noEmit` green; `strict` + `noUncheckedIndexedAccess` are on, so array indexing needs undefined guards.
- `dist/` is generated by `pnpm build` (also run by `prepublishOnly`); never hand-edit; publish via `npm publish --registry https://registry.npmjs.org`.
- Review fixes ship with their regression tests in the same commit (the `fix(review-*)` history is the precedent).

## Module map (one line each)

- `src/index.ts` — thin CLI entry: parse → guard → dispatch create/resume
- `src/cli.ts` — argument parsing and combination gate (unknown-arg warnings; resume×dry-run rejection; `--resume-dir` handled through `node:path`)
- `src/flow.ts` — the linear pipeline (Step 0→10), resume idempotence guards, rename merge-back into state
- `src/proc.ts` — subprocess helper and `cfEnv` credential injection
- `src/preflight.ts` — Step 0 gates (node / pnpm / git / gh auth / CF env vars)
- `src/prompts.ts` — clack questionnaire + overview + final-grid validation
- `src/answers.ts` — `--answers` file loading and validation
- `src/envfile.ts` — `.env` rendering, secret/placeholder generation, provider configuration mapping
- `src/names.ts` — shared name validators (single source of truth: patterns, 63-char DNS label limit, bucket 3–63, GitHub handle, email)
- `src/identity-core.ts` / `src/identity.ts` — identity constants, rewrite specs + engine, residue scan
- `src/resources.ts` — D1/R2 ensure + read-back + parsing, workers.dev subdomain REST
- `src/migrate.ts` — hung-migration handling
- `src/deploy.ts` — first deployment + origin health poll
- `src/github.ts` — git identity, commit, private repo creation (skips `gh repo create` when origin already exists)
- `src/state.ts` — state.json with the no-secret guard
- `src/report.ts` — final report (names only, values never echoed)
- `test/e2e/` — real-resource E2E drivers (expect) and artifacts

## External repos (do not restate here)

- The template contract and the identity-surface table live in `README.md` (Contract points). The template repo has its own `AGENTS.md` (root) and `src/server/AGENTS.md` (cf CLI notes); template-side changes are managed over there, and this CLI reconciles against them through the README contract list instead of duplicating template content.
