# fuelrod-release-action

A GitHub Action that reads or increments an app's build number on a Fuelrod admin instance, so mobile (or any) build workflows get a monotonically increasing build number without hand-written `curl` calls.

- **No glue scripts:** one step returns `build-number` (and `min-build`) as outputs.
- **Safe by default:** HTTPS only, the API key is masked and never printed, redirects are not followed, and increments are never retried in a way that could skip a number.
- **Self-contained:** TypeScript, runs on `node24`, zero runtime dependencies, works on Linux, macOS and Windows runners.

## Requirements

- A Fuelrod server that exposes the app-release endpoints:
  - `GET  {base-url}/app-releases/{app}` (public, read-only)
  - `POST {base-url}/app-releases/{app}/update` (needs an API key)
- For `increment`: an API key that has the **`ci-release`** ability, sent as the `X-Api-Key` header.
- The app must already exist on the server.

## Quick start

```yaml
- id: build
  uses: masgeek/fuelrod-release-action@v1
  with:
    base-url: ${{ vars.FUELROD_URL }}
    app: android
    operation: increment
    api-key: ${{ secrets.FUELROD_CI_KEY }}

- run: echo "Building #${{ steps.build.outputs.build-number }}"
```

## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `base-url` | yes | | Server base URL, e.g. `https://fuelrod.example.com`. Must be `https://` (plain `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`, for testing). |
| `app` | yes | | App name as registered on the server. Case-insensitive; must match `[A-Za-z0-9_.-]{1,100}`. |
| `operation` | no | `get` | `get` or `increment` (case-insensitive). |
| `api-key` | for `increment` | | API key with the `ci-release` ability. Store it as a secret. |

## Outputs

| Output | Description |
|---|---|
| `build-number` | Current build number (the new one after `increment`). |
| `min-build` | Minimum supported build; empty when the server has no forced update. |
| `updated-at` | Timestamp of the last change, as reported by the server. |
| `app` | App name as stored on the server. |

## Operations

**`get`** reads the current build number. No API key is needed.

**`increment`** atomically bumps the build number on the server and returns the new value, so concurrent workflows each receive a distinct number.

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
        with:
          distribution: temurin
          java-version: "17"

      - name: Build bundle with the new build number
        run: ./gradlew bundleRelease -PversionCode=${{ steps.build.outputs.build-number }}

      - name: Note the minimum supported build
        if: steps.build.outputs.min-build != ''
        run: echo "Minimum supported build is ${{ steps.build.outputs.min-build }}"
```

For read-only checks (for example a pull-request job that compares the build to `min-build`), use `operation: get` without a key.

## Errors and exit behaviour

The step fails (non-zero exit, `::error::` annotation) on:

| Situation | Message gist |
|---|---|
| Invalid input (bad `app`, non-HTTPS `base-url`, unknown `operation`, missing key for `increment`) | The offending input is named. |
| HTTP 401 / 403 | The key was rejected or lacks the `ci-release` ability. |
| HTTP 404 | The app is unknown to the server. |
| HTTP 429 | Throttled after all attempts. |
| Other non-200, or a redirect | The status code, plus the server's short `message` if any. Redirects are not followed. |
| Unreachable host or timeout | Could not reach the server. |
| HTTP 200 that is not the expected JSON | Usually a wrong `base-url` (for example an HTML login page). |

Only the server's short `message` field is ever printed, never the raw response body.

## Retries

- `get`: up to 3 attempts on connection errors, timeouts, HTTP 429 and 500/502/503/504, with a growing delay.
- `increment` is **not idempotent**, so it is retried only when the request cannot have been processed: DNS/connection failures and HTTP 429. A timeout or 5xx is never retried, to avoid skipping a number. If an increment step fails with a timeout, run `get` to see whether it was applied before re-running.

## Security notes

- Store the API key as an encrypted secret (`secrets.*`), never in the workflow file, and never echo it. The action masks it before doing anything else.
- Give the key only the `ci-release` ability, and rotate it if it may have leaked.
- The key is sent only in the `X-Api-Key` header, only over HTTPS (or loopback for tests), and redirects are never followed so it cannot be forwarded to another host.
- Pin the action to a major tag (`@v1`) or, for stricter supply-chain control, to a full commit SHA.
- Fork pull requests do not receive secrets; run `increment` only from trusted refs such as tags or `main`.

## Development

The Node version is pinned in `.nvmrc`.

```sh
pnpm install
pnpm check     # type-check + tests (node:test against an in-process mock server)
pnpm build     # bundle src/ into dist/index.js
```

`dist/index.js` is what runs on GitHub, so rebuild and commit it with every source change. The `ci` workflow fails if `dist/` is out of date, and the `self-test` workflow runs the built action against a mock server on Linux, macOS and Windows.

## Versioning and releases

Releases follow semantic versioning. Each release has an immutable tag (`v1.2.3`) and a floating major tag (`v1`) that moves to the latest compatible release. Breaking changes ship under a new major version.

1. Make sure CI is green on `main` and `dist/` is rebuilt.
2. Create the release tag: `git tag -a v1.0.0 -m "v1.0.0"`.
3. Move the major tag: `git tag -fa v1 -m "v1"`.
4. Push both: `git push origin v1.0.0 && git push -f origin v1`.

## License

No license has been chosen yet; add a `LICENSE` file before relying on third-party reuse.
