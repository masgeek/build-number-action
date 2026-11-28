#!/usr/bin/env bash
# IITA Internal Use
# Reads or increments an app build number on a Fuelrod admin instance.
# Inputs (env): BASE_URL, APP, OPERATION (get|increment), API_KEY (increment only)
# Optional env: MAX_ATTEMPTS (default 3), RETRY_DELAY seconds (default 2), CONNECT_TIMEOUT, MAX_TIME
# Needs only bash + curl + sed (no jq).
set -euo pipefail

fail() { echo "::error::$*" >&2; exit 1; }

BASE_URL="${BASE_URL:-}"; APP="${APP:-}"; OPERATION="${OPERATION:-get}"; API_KEY="${API_KEY:-}"
OPERATION="$(printf '%s' "$OPERATION" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
MAX_ATTEMPTS="${MAX_ATTEMPTS:-3}"; RETRY_DELAY="${RETRY_DELAY:-2}"
CONNECT_TIMEOUT="${CONNECT_TIMEOUT:-10}"; MAX_TIME="${MAX_TIME:-30}"

# Mask first so the key can never appear in later output.
if [ -n "$API_KEY" ]; then echo "::add-mask::$API_KEY"; fi

[ -n "$BASE_URL" ] || fail "base-url is required"
[ -n "$APP" ] || fail "app is required"
[[ "$APP" =~ ^[A-Za-z0-9_.-]{1,100}$ ]] || fail "app must match [A-Za-z0-9_.-]{1,100}"
[[ "$MAX_ATTEMPTS" =~ ^[1-9]$ ]] || fail "MAX_ATTEMPTS must be 1-9"

base="${BASE_URL%/}"
# HTTPS only; plain http is allowed solely for loopback (local testing).
if [[ "$base" =~ ^https://[^/[:space:]]+ ]]; then :
elif [[ "$base" =~ ^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(/|$) ]]; then :
else fail "base-url must be an https:// URL"; fi

case "$OPERATION" in
  get)       method=GET;  url="$base/app-releases/$APP" ;;
  increment)
    [ -n "$API_KEY" ] || fail "api-key is required for increment"
    # Reject characters that could break out of the curl config line / header.
    [[ "$API_KEY" != *[$'\n\r"\\']* ]] || fail "api-key contains invalid characters"
    method=POST; url="$base/app-releases/$APP/update" ;;
  *) fail "operation must be 'get' or 'increment'" ;;
esac

body="$(mktemp)"; hdrs="$(mktemp)"; errf="$(mktemp)"
trap 'rm -f "$body" "$hdrs" "$errf"' EXIT

# Single-line, length-limited server message for logs (never the raw body).
server_message() {
  local m
  m="$(sed -n 's/.*"message"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$body" 2>/dev/null | head -n1 | cut -c1-200)"
  [ -n "$m" ] && printf ' (%s)' "$m"
  return 0
}

# One request. The key goes to curl via stdin config, not argv. No redirects are followed.
do_request() {
  : >"$body"
  {
    printf 'header = "Accept: application/json"\n'
    [ "$OPERATION" = increment ] && printf 'header = "X-Api-Key: %s"\n' "$API_KEY"
    return 0
  } | curl -sS -K - -X "$method" --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
        --proto '=https,http' -D "$hdrs" -o "$body" -w '%{http_code}' "$url"
}

attempt=1; code=000
while :; do
  set +e; code="$(do_request 2>"$errf")"; rc=$?; set -e
  err="$(tr -d '\r' <"$errf" | head -n1 | cut -c1-200)"
  retry=0
  if [ $rc -ne 0 ]; then
    code=000
    # increment is not idempotent: only retry when the request cannot have been processed
    # (DNS 6, connect refused/failed 7, connect timeout 28 is ambiguous -> get only).
    case "$rc" in
      6|7) retry=1 ;;
      28|35|52|55|56) [ "$OPERATION" = get ] && retry=1 ;;
    esac
  else
    case "$code" in
      429) retry=1 ;;                                    # throttled: not processed
      500|502|503|504) [ "$OPERATION" = get ] && retry=1 ;;
    esac
  fi
  if [ $retry -eq 1 ] && [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
    echo "Attempt $attempt failed (curl=$rc http=$code); retrying in $((RETRY_DELAY * attempt))s" >&2
    sleep $((RETRY_DELAY * attempt)); attempt=$((attempt + 1)); continue
  fi
  break
done

[ "$rc" -eq 0 ] || fail "Could not reach Fuelrod for $OPERATION $APP: curl exit $rc ${err}"

case "$code" in
  200) ;;
  401|403) fail "Fuelrod rejected the API key (HTTP $code) for $OPERATION $APP; it needs the ci-release ability$(server_message)" ;;
  404) fail "Fuelrod does not know app '$APP' (HTTP 404)$(server_message)" ;;
  429) fail "Fuelrod throttled the request (HTTP 429) after $attempt attempts" ;;
  *)   fail "Fuelrod returned HTTP $code for $OPERATION $APP$(server_message)" ;;
esac

# The response is a flat JSON object; parse the known fields without jq.
flat="$(tr -d '\r\n' <"$body")"
[[ "$flat" =~ ^[[:space:]]*\{.*\}[[:space:]]*$ ]] || fail "Response from Fuelrod was not a JSON object (HTTP 200); check base-url"
json_field() { # name -> raw value (string unquoted), empty if absent/null
  printf '%s' "$flat" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*\("[^"]*"\|[^,}[:space:]]*\).*/\1/p' | head -n1 | sed 's/^"//; s/"$//'
}
build="$(json_field build_number)"
min="$(json_field min_build)"; [ "$min" = null ] && min=""
updated="$(json_field updated_at)"; [ "$updated" = null ] && updated=""
app_name="$(json_field app)"

[[ "$build" =~ ^[0-9]+$ ]] || fail "Unexpected response: build_number missing or not an integer"
[[ -z "$min" || "$min" =~ ^[0-9]+$ ]] || fail "Unexpected response: min_build is not an integer"
# Values come from the server; keep only safe characters before writing outputs.
updated="$(printf '%s' "$updated" | tr -cd 'A-Za-z0-9:.+_ T-' | cut -c1-64)"
app_name="$(printf '%s' "$app_name" | tr -cd 'A-Za-z0-9_.-' | cut -c1-100)"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "build_number=$build"
    echo "min_build=$min"
    echo "updated_at=$updated"
    echo "app=$app_name"
  } >>"$GITHUB_OUTPUT"
fi
echo "Build number: $build${min:+ (min supported: $min)}"
