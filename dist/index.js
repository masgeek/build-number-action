// src/main.ts
import { appendFileSync } from "node:fs";

// src/build-number.ts
var BuildNumberError = class extends Error {
};
var APP_RE = /^[A-Za-z0-9_.-]{1,100}$/;
var LOOPBACK_HTTP_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/;
var NOT_PROCESSED = /* @__PURE__ */ new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"]);
function validate(o) {
  const op = o.operation.trim().toLowerCase();
  if (op !== "get" && op !== "increment") throw new BuildNumberError("operation must be 'get' or 'increment'");
  if (!o.baseUrl) throw new BuildNumberError("base-url is required");
  if (!o.app) throw new BuildNumberError("app is required");
  if (!APP_RE.test(o.app)) throw new BuildNumberError("app must match [A-Za-z0-9_.-]{1,100}");
  const base = o.baseUrl.trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^/\s]+/.test(base) && !LOOPBACK_HTTP_RE.test(base))
    throw new BuildNumberError("base-url must be an https:// URL");
  if (op === "increment") {
    if (!o.apiKey) throw new BuildNumberError("api-key is required for increment");
    if (/[\r\n]/.test(o.apiKey)) throw new BuildNumberError("api-key contains invalid characters");
  }
  const url = `${base}/app-releases/${o.app}${op === "increment" ? "/update" : ""}`;
  return { op, url };
}
function serverMessage(text) {
  try {
    const m = JSON.parse(text).message;
    if (typeof m === "string" && m) return ` (${m.replace(/\s+/g, " ").slice(0, 200)})`;
  } catch {
  }
  return "";
}
function errCode(e) {
  const c = e;
  return c?.cause?.code ?? c?.code ?? "";
}
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function parseRelease(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new BuildNumberError("Response from the server was not JSON (HTTP 200); check base-url");
  }
  if (typeof j !== "object" || j === null || Array.isArray(j))
    throw new BuildNumberError("Response from the server was not a JSON object (HTTP 200); check base-url");
  const r = j;
  const isInt = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (!isInt(r.build_number)) throw new BuildNumberError("Unexpected response: build_number missing or not an integer");
  if (r.min_build != null && !isInt(r.min_build))
    throw new BuildNumberError("Unexpected response: min_build is not an integer");
  const clean = (v, re, n) => typeof v === "string" ? v.replace(re, "").slice(0, n) : "";
  return {
    app: clean(r.app, /[^A-Za-z0-9_.-]/g, 100),
    buildNumber: r.build_number,
    minBuild: r.min_build == null ? null : r.min_build,
    updatedAt: clean(r.updated_at, /[^A-Za-z0-9:.+_ T-]/g, 64)
  };
}
async function callBuildNumber(o, log = () => {
}) {
  const { op, url } = validate(o);
  const maxAttempts = o.maxAttempts ?? 3;
  const delay = o.retryDelayMs ?? 2e3;
  const headers = { Accept: "application/json" };
  if (op === "increment") headers["X-Api-Key"] = o.apiKey;
  const method = op === "get" ? "GET" : "POST";
  const label = `${op} ${o.app}`;
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    let text = "";
    let failure = "";
    let retry = false;
    try {
      const res = await fetch(url, {
        method,
        headers,
        redirect: "manual",
        // never forward the key to a redirect target
        signal: AbortSignal.timeout(o.timeoutMs ?? 3e4)
      });
      status = res.status;
      text = await res.text();
      retry = status === 429 || op === "get" && [500, 502, 503, 504].includes(status);
    } catch (e) {
      const code = errCode(e);
      failure = code || e.name || "error";
      retry = NOT_PROCESSED.has(code) || op === "get";
    }
    if (retry && attempt < maxAttempts) {
      log(`Attempt ${attempt} failed (${failure || "HTTP " + status}); retrying`);
      await sleep(delay * attempt);
      continue;
    }
    if (failure) throw new BuildNumberError(`Could not reach the server for ${label}: ${failure}`);
    switch (true) {
      case status === 200:
        return parseRelease(text);
      case (status === 401 || status === 403):
        throw new BuildNumberError(
          `The server rejected the API key (HTTP ${status}) for ${label}; it needs the ci-release ability${serverMessage(text)}`
        );
      case status === 404:
        throw new BuildNumberError(`The server does not know app '${o.app}' (HTTP 404)${serverMessage(text)}`);
      case status === 429:
        throw new BuildNumberError(`The server throttled the request (HTTP 429) after ${attempt} attempts`);
      case (status >= 300 && status < 400):
        throw new BuildNumberError(`The server redirected (HTTP ${status}); check base-url (not followed)`);
      default:
        throw new BuildNumberError(`The server returned HTTP ${status} for ${label}${serverMessage(text)}`);
    }
  }
}

// src/main.ts
var input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim();
var escape = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
async function run() {
  const apiKey = process.env["INPUT_API-KEY"] ?? "";
  if (apiKey) console.log(`::add-mask::${escape(apiKey)}`);
  const r = await callBuildNumber(
    {
      baseUrl: input("base-url"),
      app: input("app"),
      operation: input("operation") || "get",
      apiKey: apiKey.trim() || void 0,
      maxAttempts: Number(process.env.BUILD_NUMBER_MAX_ATTEMPTS) || void 0,
      retryDelayMs: process.env.BUILD_NUMBER_RETRY_DELAY_MS ? Number(process.env.BUILD_NUMBER_RETRY_DELAY_MS) : void 0
    },
    (m) => console.error(m)
  );
  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    appendFileSync(
      out,
      `build-number=${r.buildNumber}
min-build=${r.minBuild ?? ""}
updated-at=${r.updatedAt}
app=${r.app}
`
    );
  }
  console.log(`Build number: ${r.buildNumber}${r.minBuild != null ? ` (min supported: ${r.minBuild})` : ""}`);
}
run().catch((e) => {
  const msg = e instanceof BuildNumberError ? e.message : `Unexpected error: ${e.message}`;
  console.log(`::error::${escape(msg)}`);
  process.exitCode = 1;
});
