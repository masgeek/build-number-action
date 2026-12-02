# AGENTS.md

## Structure and entrypoints

- Single Node 24 TypeScript GitHub Action; no workspace packages (`pnpm-workspace.yaml` only permits the esbuild build script).
- `src/main.ts` is the action adapter: reads inputs/env, masks the API key, sets outputs. The pure core is split by job: `request.ts` (input validation, routes, headers), `build-number.ts` (send, safe retries, map status to result/error), `response.ts` (response parsing, server message), `types.ts`, `errors.ts`. Keep runner side effects in `main.ts`.
- `action.yml` runs the committed `dist/index.cjs`, not `src/`. A Husky pre-commit hook (`.husky/pre-commit`, installed by `pnpm install` via `prepare`) rebuilds and stages `dist/index.cjs` when a commit touches `src/`, `package.json`, the lockfile or `tsconfig.json`; if hooks are skipped, run `pnpm build` and commit `dist/index.cjs`; CI fails on `git diff --exit-code -- dist`.
- Action contract changes touch `action.yml`, `src/main.ts`, `README.md`, tests, and `.github/workflows/quality-checks.yml`.

## Commands and verification

- Use the Node version in `.nvmrc` and pnpm 12. CI installs with `pnpm install --frozen-lockfile`.
- Full gate: `pnpm check` (Prettier → ESLint → `tsc --noEmit` → Vitest), then `pnpm build` and `git diff --exit-code -- dist`.
- Focused test: `pnpm exec vitest run test/build-number.test.ts -t '<pattern>'`. `pnpm test -- <args>` did not filter reliably here; use `pnpm exec`.
- `pnpm format` applies Prettier; `.gitattributes` enforces LF line endings.

## Correctness constraints

- `increment` is not idempotent: retry only DNS/connection failures and HTTP 429. Never retry timeouts or 5xx increments; reads may retry 429/500/502/503/504.
- Mask `api-key` before any other work, send `X-Api-Key` only for `increment`, and keep `fetch` redirects `manual` so the key is never forwarded.
- Errors may print only a short server `message`, never the raw response body.
- Hidden env overrides read by `main.ts`: `BUILD_NUMBER_MAX_ATTEMPTS` (default 3) and `BUILD_NUMBER_RETRY_DELAY_MS` (default 2000, p-retry factor 2). `timeoutMs` defaults to 30000 in core but is not an action input.
- `read-path` and `increment-path` are required action inputs with no defaults. Route templates are validated in `request.ts`: absolute path, `[A-Za-z0-9_./{}-]`, no `..`/`//`, and exactly one `{app}`.
- Input/response validation is split: `request.ts` checks base URL, app, operation, API key, and routes; `response.ts` validates the 200 body as a flat object with non-negative integer `build_number` and nullish `min_build`, and sanitizes output fields.

## Tests, CI, and releases

- Unit tests call `callBuildNumber` directly against `test/mock.ts`; mock apps `html`, `boom`, `redirect`, `badbuild`, `flaky`, `throttle`, and `slow` drive error/retry cases.
- E2E starts `node test/serve.ts` on port 18765 with key `test-key-123` and runs `uses: ./` from `dist/index.cjs` on ubuntu-latest.
- `develop` is the default PR target; `main` is release-only. `release-pr.yml` opens or updates the `develop` → `main` PR only after the `Validate` workflow (`validate.yml`) succeeds on a `develop` push (`workflow_run`), or on manual dispatch.
- Releases are automatic from Conventional Commits; do not hand-tag. Preserve commit types when merging to `main` (merge commits, or a conventional squash title).
