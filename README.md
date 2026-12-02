# build-number-action

A GitHub Action that reads or increments an app's build number from a build-number server, so mobile (or any) build workflows get a monotonically increasing build number without hand-written `curl` calls.

- **No glue scripts:** one step returns `build-number` (and `min-build`) as outputs.
- **Safe by default:** HTTPS only, the API key is masked and never printed, redirects are not followed, and increments are never retried in a way that could skip a number.
- **Self-contained:** TypeScript, runs on `node24`, bundled into a single committed file (`dist/index.cjs`), works on Linux, macOS and Windows runners.

## Requirements

- A server that implements the [endpoint contract](#endpoint-contract) below. It targets Fuelrod-compatible build-number endpoints, and any service that follows the contract works.
- You must provide `read-path` and `increment-path` route templates (each must contain `{app}` once). Use the exact routes your server exposes.
- For `increment`: an API key that has the **`ci-release`** ability, sent as the `X-Api-Key` header.
- The app must already exist on the server.

## Quick start

```yaml
- id: build
  uses: masgeek/build-number-action@3.0.0
  with:
    base-url: ${{ vars.BUILD_NUMBER_URL }}
    app: android
    operation: increment
    api-key: ${{ secrets.BUILD_NUMBER_API_KEY }}
    read-path: /api/v1/app-releases/{app}
    increment-path: /api/v1/app-releases/{app}/update

- run: echo "Building #${{ steps.build.outputs.build-number }}"
```

## Endpoint contract

Anyone can implement a compatible server. `base-url` is the site root; the action appends the `read-path`/`increment-path` templates you provide. Increment is **POST only**; a server need not accept GET on the update path. `{app}` matches `[A-Za-z0-9_.-]{1,100}` and is compared case-insensitively.

|         | Read                        | Increment                                                  |
| ------- | --------------------------- | ---------------------------------------------------------- |
| Request | `GET {base-url}{read-path}` | `POST {base-url}{increment-path}`                          |
| Auth    | none                        | header `X-Api-Key: <key>` with the `ci-release` ability    |
| Success | `200` JSON object           | `200` JSON object (the new state; the bump must be atomic) |

Example templates: `/api/v1/app-releases/{app}` and `/api/v1/app-releases/{app}/update` (your server's prefix may differ).

Success body (flat object, no envelope):

```json
{ "app": "android", "build_number": 42, "min_build": 40, "updated_at": "2026-11-28T10:00:00+00:00" }
```

- `build_number`: required non-negative integer.
- `min_build`: non-negative integer or `null` (`null` means no forced update).
- `app` and `updated_at`: informational strings.

Errors use JSON bodies of the form `{ "message": "..." }`: `404` for an unknown app, `401` for a missing key, `403` for a key without the ability, `429` when throttled (it must not have processed the request). The client sends `Accept: application/json` and never follows redirects.

## Inputs

| Input            | Required        | Default | Description                                                                                                                                                              |
| ---------------- | --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `base-url`       | yes             |         | Site root of the server, e.g. `https://builds.example.com`. Must be `https://` (plain `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`, for testing). |
| `app`            | yes             |         | App name as registered on the server. Case-insensitive; must match `[A-Za-z0-9_.-]{1,100}`.                                                                              |
| `operation`      | no              | `get`   | `get` or `increment` (case-insensitive).                                                                                                                                 |
| `read-path`      | yes             |         | Route template for `get`. Must start with `/` and contain `{app}` once, e.g. `/api/v1/app-releases/{app}`.                                                               |
| `increment-path` | yes             |         | Route template for `increment` (POST). Must start with `/` and contain `{app}` once, e.g. `/api/v1/app-releases/{app}/update`.                                           |
| `api-key`        | for `increment` |         | API key with the `ci-release` ability. Store it as a secret.                                                                                                             |
| `debug`          | no              | `false` | `true` prints diagnostic lines (URL, header names, status, timing, key length). Never secrets or bodies.                                                                 |

## Outputs

| Output         | Description                                                          |
| -------------- | -------------------------------------------------------------------- |
| `build-number` | Current build number (the new one after `increment`).                |
| `min-build`    | Minimum supported build; empty when the server has no forced update. |
| `updated-at`   | Timestamp of the last change, as reported by the server.             |
| `app`          | App name as stored on the server.                                    |

## Operations

**`get`** reads the current build number. No API key is needed.

**`increment`** atomically bumps the build number on the server and returns the new value, so concurrent workflows each receive a distinct number.

## Example: mobile build workflow

```yaml
name: android-release
on:
  push:
    tags: ['[0-9]+.[0-9]+.[0-9]+']

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - id: build
        uses: masgeek/build-number-action@3.0.0
        with:
          base-url: ${{ vars.BUILD_NUMBER_URL }}
          app: android
          operation: increment
          api-key: ${{ secrets.BUILD_NUMBER_API_KEY }}
          read-path: /api/v1/app-releases/{app}
          increment-path: /api/v1/app-releases/{app}/update

      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Build bundle with the new build number
        run: ./gradlew bundleRelease -PversionCode=${{ steps.build.outputs.build-number }}

      - name: Note the minimum supported build
        if: steps.build.outputs.min-build != ''
        run: echo "Minimum supported build is ${{ steps.build.outputs.min-build }}"
```

For read-only checks (for example a pull-request job that compares the build to `min-build`), use `operation: get` without a key.

## Errors and exit behaviour

The step fails (non-zero exit, `::error::` annotation) on:

| Situation                                                                                                                                          | Message gist                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Invalid input (bad `app`, non-HTTPS `base-url`, unknown `operation`, missing/invalid `read-path` or `increment-path`, missing key for `increment`) | The offending input is named.                                                          |
| HTTP 401 / 403                                                                                                                                     | The key was rejected or lacks the `ci-release` ability.                                |
| HTTP 404                                                                                                                                           | The app is unknown to the server.                                                      |
| HTTP 429                                                                                                                                           | Throttled after all attempts.                                                          |
| Other non-200, or a redirect                                                                                                                       | The status code, plus the server's short `message` if any. Redirects are not followed. |
| Unreachable host or timeout                                                                                                                        | Could not reach the server.                                                            |
| HTTP 200 that is not the expected JSON                                                                                                             | Usually a wrong `base-url` (for example an HTML login page).                           |

Only the server's short `message` field is ever printed, never the raw response body.

## Debug logging

Set `debug: true` on the step to print extra lines in the normal log (without it they appear only when GitHub debug logging is on: **Enable debug logging** on a re-run, or the `ACTIONS_STEP_DEBUG` secret): the method and URL, the header names sent, each attempt's HTTP status, duration, content type and body size, and the length of the API key. Secrets and response bodies are never logged. An `api-key` that looks like an unevaluated `secrets.NAME` expression always produces a warning.

## Retries

- `get`: up to 3 attempts on connection errors, timeouts, HTTP 429 and 500/502/503/504, with a growing delay.
- `increment` is **not idempotent**, so it is retried only when the request cannot have been processed: DNS/connection failures and HTTP 429. A timeout or 5xx is never retried, to avoid skipping a number. If an increment step fails with a timeout, run `get` to see whether it was applied before re-running.

## Security notes

- Store the API key as an encrypted secret (`secrets.*`), never in the workflow file, and never echo it. The action masks it before doing anything else.
- Give the key only the `ci-release` ability, and rotate it if it may have leaked.
- The key is sent only in the `X-Api-Key` header, only over HTTPS (or loopback for tests), and redirects are never followed so it cannot be forwarded to another host.
- Pin the action to an exact release tag (for example `@2.0.0`) or, for stricter supply-chain control, to a full commit SHA. Major tags such as `@2` are not moved automatically.
- Fork pull requests do not receive secrets; run `increment` only from trusted refs such as tags or `main`.

## Development

The Node version is pinned in `.nvmrc`. `typescript` is held below 7 until typescript-eslint supports it (see [#17](https://github.com/masgeek/build-number-action/issues/17)).

```sh
pnpm install
pnpm check     # prettier, eslint, tsc, vitest (against an in-process mock server)
pnpm format    # apply prettier
pnpm build     # bundle src/ into dist/index.cjs
```

`dist/index.cjs` is what runs on GitHub. After `pnpm install`, a Husky pre-commit hook rebuilds and stages it automatically whenever a commit touches `src/`, `package.json`, `pnpm-lock.yaml` or `tsconfig.json`, so you can't forget; run `pnpm build` yourself if you bypass hooks. The `Validate` workflow fails if `dist/` is out of date.

## Versioning and releases

Branches: `develop` is the default branch where work happens (open pull requests against it); `main` is the release branch and is only updated by merging `develop`.

| Workflow                        | Runs on                                        | Does                                                                                                                   |
| ------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `quality-checks.yml` (reusable) | called by the ones below                       | `check` (format, lint, types, tests, `dist/` is current), then `e2e` (the built action on Linux against a mock server) |
| `validate.yml`                  | pushes to `develop`, all pull requests         | the shared checks only                                                                                                 |
| `release-pr.yml`                | after `Validate` passes on a `develop` push    | opens or updates the `develop` to `main` release pull request                                                          |
| `publish-release.yml`           | pushes to `main` (not docs or `.github/` only) | the shared checks, then `release` only if they pass                                                                    |
| `smoke-test.yml`                | pushes to `develop`, manual                    | reads and increments the `demo` app on the real server with the action from the checkout                               |

Releases are fully automatic and follow semantic versioning. The `release` job (authenticating as a GitHub App; it needs the `APP_CLIENT_ID` variable and `APP_PRIVATE_KEY` secret) uses [`masgeek/github-tag-action`](https://github.com/masgeek/github-tag-action) to work out the next version from [Conventional Commits](https://www.conventionalcommits.org):

| Commit                                      | Release |
| ------------------------------------------- | ------- |
| `fix:`, `perf:`, `revert:`                  | patch   |
| `feat:`                                     | minor   |
| `feat!:` or a `BREAKING CHANGE:` footer     | major   |
| `docs:`, `test:`, `ci:`, `chore:`, `style:` | none    |

A release creates an annotated tag (`1.2.3`, no `v` prefix) and publishes a GitHub Release with the changelog (both from `masgeek/github-tag-action`). Floating major tags are not moved. Nobody tags by hand; to ship, merge `develop` into `main`, and use merge commits (not squash) or squash with a conventional title so the commit types survive.

## License

[MIT](LICENSE)
