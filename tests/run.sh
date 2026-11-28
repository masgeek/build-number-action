#!/usr/bin/env bash
# IITA Internal Use
# Local tests for scripts/call.sh against a mock server. Needs bash, curl, python3.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/../scripts/call.sh"
PY="$(command -v python3 || command -v python)"
port="${PORT:-18765}"
"$PY" "$here/mock_server.py" "$port" >/dev/null 2>&1 </dev/null & srv=$!
trap 'kill $srv 2>/dev/null' EXIT
for _ in $(seq 50); do curl -s "http://127.0.0.1:$port/__stats" >/dev/null && break; sleep 0.1; done

url="http://127.0.0.1:$port"; pass=0; failn=0
# run NAME EXPECT_RC EXPECT_GREP -- ENV...
run() {
  local name="$1" erc="$2" egrep="$3"; shift 4
  local out out_file; out_file="$(mktemp)"
  out="$(env GITHUB_OUTPUT="$out_file" RETRY_DELAY=0 "$@" bash "$script" 2>&1)"; local rc=$?
  local all="$out"$'\n'"$(cat "$out_file")"
  if [ "$rc" = "$erc" ] && grep -Eq -- "$egrep" <<<"$all"; then pass=$((pass+1)); echo "ok   $name"
  else failn=$((failn+1)); echo "FAIL $name (rc=$rc want $erc, want /$egrep/)"; echo "$all" | sed 's/^/     /'; fi
  LAST="$all"; rm -f "$out_file"
}

run get 0 'build_number=41' -- BASE_URL="$url" APP=android OPERATION=get
grep -q 'min_build=40' <<<"$LAST" && grep -q 'app=android' <<<"$LAST" && echo "ok   get outputs min/app" || { failn=$((failn+1)); echo "FAIL get outputs"; }
run get-case-insensitive 0 'build_number=41' -- BASE_URL="$url/" APP=ANDROID OPERATION=GET
run get-null-min 0 'min_build=$' -- BASE_URL="$url" APP=throttle OPERATION=get   # also 429 retry
run increment 0 'build_number=42' -- BASE_URL="$url" APP=android OPERATION=increment API_KEY=test-key-123
run increment-no-key 1 'api-key is required' -- BASE_URL="$url" APP=android OPERATION=increment
run increment-bad-key 1 'rejected the API key \(HTTP 403\)' -- BASE_URL="$url" APP=android OPERATION=increment API_KEY=wrong
grep -q 'wrong' <<<"$(sed -n '/Fuelrod rejected/p' <<<"$LAST" | grep -v '::error::Fuelrod rejected')" && echo "(key echoed?)"
run unknown-app 1 'does not know app .nope. \(HTTP 404\).*Unknown app' -- BASE_URL="$url" APP=nope OPERATION=get
run server-500 1 'HTTP 500.*Server exploded' -- BASE_URL="$url" APP=boom OPERATION=get
run html-200 1 'not a JSON object' -- BASE_URL="$url" APP=html OPERATION=get
run bad-build 1 'build_number missing or not an integer' -- BASE_URL="$url" APP=badbuild OPERATION=get
run get-retries-503 0 'build_number=' -- BASE_URL="$url" APP=flaky OPERATION=get
run bad-op 1 "operation must be" -- BASE_URL="$url" APP=android OPERATION=delete
run bad-app 1 'app must match' -- BASE_URL="$url" APP='a/../b' OPERATION=get
run http-remote-rejected 1 'must be an https' -- BASE_URL="http://example.com" APP=android OPERATION=get
run unreachable 1 'Could not reach Fuelrod' -- BASE_URL="http://127.0.0.1:1" APP=android OPERATION=get MAX_ATTEMPTS=2
run key-injection 1 'invalid characters' -- BASE_URL="$url" APP=android OPERATION=increment API_KEY=$'a"b'

# increment must not double-count: bump counter exactly once per call
before="$(curl -s "$url/__stats" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["calls"])')"
echo "mock increments performed: $before (expected 1)"; [ "$before" = 1 ] && pass=$((pass+1)) || failn=$((failn+1))

echo "passed=$pass failed=$failn"; [ "$failn" = 0 ]
