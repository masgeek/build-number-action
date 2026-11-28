# fuelrod-release-action

IITA Internal Use

GitHub Action that reads or bumps an app build number on a Fuelrod admin instance, so workflows need no `curl`. TypeScript action (`node24`, zero runtime dependencies, bundled to `dist/index.js`), works on Linux, macOS and Windows runners.

## Usage

```yaml
- id: build
  uses: masgeek/fuelrod-release-action@v1
  with:
    base-url: ${{ vars.FUELROD_URL }}
    app: android
    operation: increment
    api-key: ${{ secrets.FUELROD_CI_KEY }}   # needs the ci-release ability
- run: echo "Building #${{ steps.build.outputs.build-number }}"
```

The repository is private: other repositories can only use it if this repo's *Settings → Actions → Access* allows it (same org/user), otherwise vendor it or make it internal.

## Inputs

| Input | Required | Description |
|---|---|---|
| `base-url` | yes | Fuelrod base URL. `https://` only (plain `http://` is accepted for localhost, for testing). |
| `app` | yes | App name, case-insensitive, `[A-Za-z0-9_.-]{1,100}`. |
| `operation` | no | `get` (default, no key needed) or `increment`. |
| `api-key` | for `increment` | Key with the `ci-release` ability. Sent as `X-Api-Key`. |

## Outputs

`build-number`, `min-build` (empty = no forced update), `updated-at`, `app`.

## Behaviour

- `GET /app-releases/{app}` for `get`; `POST /app-releases/{app}/update` for `increment`.
- Fails the step with a clear message on 401/403 (bad or under-privileged key), 404 (unknown app), 429, 5xx, unreachable host, a non-JSON 200 (usually a wrong `base-url`) or a non-integer `build_number`.
- Retries: `get` retries connection errors, timeouts, 429 and 502/503/504 (3 attempts). `increment` is **not idempotent**, so it retries only when the request cannot have been processed (DNS/connect failure, 429); it never retries a timeout or 5xx, to avoid double-incrementing. If an increment step fails with a timeout, run `get` before re-running.
- The key is masked, sent only as the `X-Api-Key` header, redirects are not followed, and response bodies are never printed (only the server's short `message`).

## Example: mobile build workflow

```yaml
name: android-release
on:
  push:
    tags: ["v*"]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - id: build
        uses: masgeek/fuelrod-release-action@v1
        with:
          base-url: ${{ vars.FUELROD_URL }}
          app: android
          operation: increment
          api-key: ${{ secrets.FUELROD_CI_KEY }}

      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: "17" }

      - name: Build AAB
        run: ./gradlew bundleRelease -PversionCode=${{ steps.build.outputs.build-number }}

      - name: Warn if below minimum supported build
        if: steps.build.outputs.min-build != ''
        run: echo "Minimum supported build is ${{ steps.build.outputs.min-build }}"
```

Use a separate job with `operation: get` (no key) for read-only checks, e.g. a PR check that the build is above `min-build`.

## Development

Node version comes from `.nvmrc` (`nvm use` / `setup-node` `node-version-file`).

```sh
pnpm install
pnpm check     # tsc --noEmit + node:test against an in-process mock server
pnpm build     # bundles src/ -> dist/index.js; commit dist/ with every source change
```

CI (`ci`) fails if `dist/` is stale. `self-test.yml` runs the built action against a mock server on three OSes.

## Release plan (v1)

1. CI green on `main`.
2. Tag `v1.0.0` and move the floating major tag:
   `git tag -a v1.0.0 -m "v1.0.0" && git tag -fa v1 -m "v1" && git push origin v1.0.0 && git push -f origin v1`
3. Consumers pin `@v1`; breaking changes go to `v2`. Don't deploy until the server endpoints (fuelrod-admin `fix/app-releases-hardening`) are live.

Why TypeScript: typed JSON parsing and error handling instead of sed/grep, native `fetch` with timeouts and no redirect following, and tests that run in-process on every OS. No `jq`, `curl` or `bash` needed on the runner.
