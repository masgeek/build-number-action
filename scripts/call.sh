#!/usr/bin/env bash
# IITA Internal Use
set -euo pipefail

base="${BASE_URL%/}"
case "$OPERATION" in
  get)
    method=GET; url="$base/app-releases/$APP?format=json"; headers=(-H "Accept: application/json") ;;
  increment)
    [ -n "${API_KEY:-}" ] || { echo "::error::api-key is required for increment"; exit 1; }
    echo "::add-mask::$API_KEY"
    method=POST; url="$base/app-releases/$APP/update"
    headers=(-H "Accept: application/json" -H "X-Api-Key: $API_KEY") ;;
  *) echo "::error::operation must be 'get' or 'increment'"; exit 1 ;;
esac

body="$(mktemp)"
code="$(curl -sS --retry 3 --retry-delay 2 --retry-connrefused --max-time 30 \
  -o "$body" -w '%{http_code}' -X "$method" "${headers[@]}" "$url")"

if [ "$code" != "200" ]; then
  echo "::error::Fuelrod returned HTTP $code for $OPERATION $APP"; cat "$body" >&2; exit 1
fi

if [ "$OPERATION" = "get" ]; then
  build="$(jq -r '.build_number' "$body")"; min="$(jq -r '.min_build // empty' "$body")"
else
  build="$(jq -r '.' "$body")"; min=""
fi
case "$build" in ''|*[!0-9]*) echo "::error::Unexpected response: $(cat "$body")"; exit 1 ;; esac

echo "build_number=$build" >> "$GITHUB_OUTPUT"
echo "min_build=$min" >> "$GITHUB_OUTPUT"
echo "Build number: $build"
