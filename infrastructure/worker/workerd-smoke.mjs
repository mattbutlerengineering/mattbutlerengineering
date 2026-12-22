#!/usr/bin/env node
/**
 * Runtime smoke test for the esbuild-bundled edge router inside real `workerd`.
 *
 * Node unit tests import unbundled source with mocked bindings and cannot catch:
 *   - Node-only API imports leaking into the production bundle
 *   - Top-level Worker initialization crashes (which return HTTP 403 globally)
 *   - `workerd` Response/Headers immutability errors (e.g. Response.redirect)
 *   - Real HTMLRewriter nonce injection errors
 *   - Compressed bundle size regressions against Cloudflare's 1 MiB free tier
 *
 * Uses the same pinned Wrangler CLI version as deploy-static.yml /
 * preview-deploy.yml (`4.171.0`) via `npx`, keeping pnpm-lock.yaml untouched.
 *
 * Usage:
 *   node infrastructure/worker/workerd-smoke.mjs
 *   pnpm --filter @mbe/edge-worker test:workerd
 */

import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const WORKER_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(WORKER_DIR, "../..");
const BUNDLE_REL_PATH = "infrastructure/worker/dist/edge-router.js";
export const BUNDLE_PATH = resolve(REPO_ROOT, BUNDLE_REL_PATH);

// Keep in sync with scripts/__tests__/wrangler-cli-pin.test.mjs.
const WRANGLER_VERSION = "4.171.0";

// Exact esbuild flags used by .github/workflows/pulumi-up.yml and pulumi-preview.yml.
export const ESBUILD_ARGS = Object.freeze([
  "infrastructure/worker/edge-router.js",
  "--bundle",
  "--format=esm",
  `--outfile=${BUNDLE_REL_PATH}`,
]);

// Cloudflare Workers free-tier compressed script limit is 1 MiB (1,048,576 bytes).
// Cap well below it (256 KiB gzipped; bundle is ~21 KiB today) to catch accidental
// dependency or polyfill bloat early.
export const FREE_TIER_GZIP_LIMIT_BYTES = 1024 * 1024;
export const MAX_GZIP_BYTES = 256 * 1024;

const STUB_WORKER_NAME = "mbe-smoke-stub";
const POLL_INTERVAL_MS = 250;
const REQUEST_TIMEOUT_MS = 10_000;
const SERVER_READY_TIMEOUT_MS = 30_000;
const STOP_KILL_GRACE_MS = 5_000;
const REQUIRED_SECURITY_HEADERS = Object.freeze([
  ["strict-transport-security", /max-age=31536000/i],
  ["x-frame-options", /^DENY$/i],
  ["x-content-type-options", /^nosniff$/i],
  ["x-xss-protection", /^0$/],
  ["referrer-policy", /strict-origin-when-cross-origin/i],
  ["permissions-policy", /camera=\(\)/i],
  ["reporting-endpoints", /csp-endpoint="\/csp-report"/],
]);

/**
 * Measure raw and gzip-compressed bundle size and assert it fits within budget.
 *
 * @param {Buffer} bundleBuffer
 * @param {number} [maxGzipBytes]
 */
export function measureAndCheckBundleSize(bundleBuffer, maxGzipBytes = MAX_GZIP_BYTES) {
  if (!bundleBuffer || bundleBuffer.length === 0) {
    throw new Error("Bundled edge-router.js is empty.");
  }
  const rawBytes = bundleBuffer.length;
  const gzipBytes = gzipSync(bundleBuffer).length;
  if (gzipBytes > maxGzipBytes) {
    throw new Error(
      `Bundled edge-router.js gzip size (${gzipBytes} bytes) exceeds budget (${maxGzipBytes} bytes; free-tier limit is ${FREE_TIER_GZIP_LIMIT_BYTES} bytes).`
    );
  }
  return {
    rawBytes,
    gzipBytes,
    maxGzipBytes,
    freeTierLimitBytes: FREE_TIER_GZIP_LIMIT_BYTES,
  };
}

/**
 * Extract `[[analytics_engine_datasets]]` and `[[ratelimits]]` sections plus
 * `compatibility_date` from production wrangler.toml so local workerd runs with
 * the exact same runtime semantics and binding names.
 */
function extractProductionSections(productionToml) {
  const compatMatch = /^\s*compatibility_date\s*=\s*"([^"]+)"/m.exec(productionToml);
  if (!compatMatch) {
    throw new Error("Could not find compatibility_date in infrastructure/worker/wrangler.toml");
  }
  const compatibilityDate = compatMatch[1];

  const blocks = [];
  const lines = productionToml.split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    const header = /^\s*\[\[([^\]]+)\]\]\s*$/.exec(line);
    if (header) {
      if (current) blocks.push(current);
      const section = header[1].trim();
      current =
        section === "analytics_engine_datasets" || section === "ratelimits"
          ? { section, lines: [line] }
          : null;
      continue;
    }
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) {
      if (current) blocks.push(current);
      current = null;
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);

  return {
    compatibilityDate,
    extraToml: blocks.map((b) => b.lines.join("\n").trimEnd()).join("\n\n"),
  };
}

/**
 * Build a temporary wrangler.toml targeting the pre-bundled edge-router.js,
 * local stub origin, and local stub service-binding Worker.
 */
export function buildLocalWranglerConfig({
  productionToml,
  routesConfig,
  bundlePath,
  apiOrigin,
  stubWorkerName = STUB_WORKER_NAME,
}) {
  const { compatibilityDate, extraToml } = extractProductionSections(productionToml);
  const serviceBlocks = routesConfig.staticRoutes
    .map((route) => `[[services]]\nbinding = "${route.binding}"\nservice = "${stubWorkerName}"`)
    .join("\n\n");

  return [
    `name = "mattbutlerengineering-edge-router-smoke"`,
    `main = ${JSON.stringify(bundlePath)}`,
    `compatibility_date = ${JSON.stringify(compatibilityDate)}`,
    ``,
    `[vars]`,
    `API_ORIGIN = ${JSON.stringify(apiOrigin)}`,
    ``,
    serviceBlocks,
    ``,
    `[[kv_namespaces]]`,
    `binding = "HEALTH_STATE"`,
    `id = "00000000000000000000000000000000"`,
    ``,
    extraToml,
    ``,
  ].join("\n");
}

/**
 * Validate security headers, optional CSP nonce injection in HTML, validator
 * stripping, and optional extra connect-src origin on a response.
 *
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {{ htmlBody?: string, expectNoValidators?: boolean, extraConnectSrc?: string }} [options]
 * @returns {string[]} List of validation error messages (empty when valid).
 */
export function validateSecurityHeaders(headers, options = {}) {
  const errors = [];
  const get = (name) => {
    const val = headers[name.toLowerCase()];
    return Array.isArray(val) ? val.join(", ") : val;
  };

  for (const [name, pattern] of REQUIRED_SECURITY_HEADERS) {
    const value = get(name);
    if (!value || !pattern.test(value)) {
      errors.push(`Header "${name}" expected ${pattern}, got ${JSON.stringify(value)}`);
    }
  }

  const csp = get("content-security-policy") ?? "";
  if (!csp) {
    errors.push('Missing "content-security-policy" header');
  } else {
    const nonceMatch = /script-src[^;]*'nonce-([A-Za-z0-9]+)'/.exec(csp);
    if (!nonceMatch) {
      errors.push(`CSP missing per-request nonce in script-src: ${csp}`);
    } else if (options.htmlBody !== undefined) {
      const expectedAttr = `<script nonce="${nonceMatch[1]}"`;
      if (!options.htmlBody.includes(expectedAttr)) {
        errors.push(`HTML body missing injected nonce attribute (${expectedAttr})`);
      }
    }
    if (options.extraConnectSrc) {
      const connectMatch = /connect-src([^;]*)/.exec(csp);
      if (!connectMatch || !connectMatch[1].includes(options.extraConnectSrc)) {
        errors.push(`CSP connect-src missing "${options.extraConnectSrc}": ${csp}`);
      }
    }
  }

  if (options.expectNoValidators) {
    if (get("etag")) errors.push(`Expected ETag to be stripped, got ${get("etag")}`);
    if (get("last-modified")) {
      errors.push(`Expected Last-Modified to be stripped, got ${get("last-modified")}`);
    }
  }

  return errors;
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close((err) => {
        if (err) reject(err);
        else resolvePort(address.port);
      });
    });
  });
}

function startStubOrigin(routesConfig) {
  const healthPaths = new Set(routesConfig.services.map((service) => service.healthPath));
  const originPrefixes = routesConfig.originRoutes.map((prefix) => `${prefix}/`);

  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (healthPaths.has(pathname)) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          version: "smoke",
          checks: { database: { status: "ok" } },
        })
      );
      return;
    }
    if (originPrefixes.some((prefix) => pathname.startsWith(prefix))) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          upstream: req.url,
          host: req.headers.host ?? null,
          forwardedHost: req.headers["x-forwarded-host"] ?? null,
          requestId: req.headers["x-request-id"] ?? null,
        })
      );
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unexpected origin path", path: req.url }));
  });

  return new Promise((resolveServer, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolveServer({
        server,
        origin: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

function requestLocal({ port, path, host, method = "GET" }) {
  return new Promise((resolveReq, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { Host: host },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolveReq({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`Request timed out: ${host}${path}`));
    });
    req.on("error", reject);
    req.end();
  });
}

async function waitForServer({ port, child, getLogs, timeoutMs = SERVER_READY_TIMEOUT_MS }) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early (code ${child.exitCode}).\n${getLogs()}`);
    }
    try {
      const res = await requestLocal({
        port,
        path: "/.well-known/security.txt",
        host: "mattbutlerengineering.com",
      });
      if (res.status > 0) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  const detail = lastError ? ` Last error: ${lastError.message}` : "";
  throw new Error(`Timed out waiting for workerd on port ${port}.${detail}\n${getLogs()}`);
}

export function signalChildTree(
  child,
  signal,
  { platform = process.platform, kill = process.kill } = {}
) {
  if (!child) return;
  if (platform !== "win32" && typeof child.pid === "number" && child.pid > 0) {
    try {
      kill(-child.pid, signal);
      return;
    } catch (error) {
      if (error?.code === "ESRCH") return;
      console.warn(
        `[workerd-smoke] Failed to ${signal} process group -${child.pid}: ${error.message}`
      );
    }
  }
  try {
    child.kill?.(signal);
  } catch (error) {
    if (error?.code !== "ESRCH") {
      console.warn(`[workerd-smoke] Failed to ${signal} wrangler: ${error.message}`);
    }
  }
}

export function stopChild(
  child,
  { platform = process.platform, kill = process.kill, graceMs = STOP_KILL_GRACE_MS } = {}
) {
  const cleanupHandles = () => {
    child?.stdout?.destroy?.();
    child?.stderr?.destroy?.();
    child?.unref?.();
  };
  return new Promise((resolveStop) => {
    if (!child || (child.exitCode !== null && child.exitCode !== undefined)) {
      signalChildTree(child, "SIGKILL", { platform, kill });
      cleanupHandles();
      resolveStop();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signalChildTree(child, "SIGKILL", { platform, kill });
      cleanupHandles();
      resolveStop();
    };
    const timer = setTimeout(finish, graceMs);
    child.once("exit", finish);
    signalChildTree(child, "SIGTERM", { platform, kill });
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function runSmokeSuite(port, routesConfig) {
  const [apiPrefix, publicPrefix] = routesConfig.originRoutes;
  const apiSmokePath = `${apiPrefix}/smoke-check`;
  const publicSmokePath = `${publicPrefix}/v1/smoke-check`;
  const checks = [
    {
      name: "GET / (marketing)",
      request: { path: "/", host: "mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        assert(
          res.headers["x-stub-binding-host"] === "mattbutlerengineering-marketing.workers.dev",
          `unexpected binding host: ${res.headers["x-stub-binding-host"]}`
        );
        assert(
          res.headers["x-stub-path"] === "/",
          `unexpected path: ${res.headers["x-stub-path"]}`
        );
        assert(
          res.headers["cache-control"] === "public, max-age=0, must-revalidate",
          `unexpected cache-control: ${res.headers["cache-control"]}`
        );
        const headerErrors = validateSecurityHeaders(res.headers, {
          htmlBody: res.body,
          expectNoValidators: true,
        });
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
    {
      name: "GET /hospitality/",
      request: { path: "/hospitality/", host: "mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        assert(
          res.headers["x-stub-binding-host"] === "mattbutlerengineering-hospitality.workers.dev",
          `unexpected binding host: ${res.headers["x-stub-binding-host"]}`
        );
        assert(
          res.headers["x-stub-path"] === "/",
          `unexpected path: ${res.headers["x-stub-path"]}`
        );
        const headerErrors = validateSecurityHeaders(res.headers, {
          htmlBody: res.body,
          expectNoValidators: true,
        });
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
    {
      name: `GET ${publicSmokePath}`,
      request: { path: publicSmokePath, host: "mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        const json = JSON.parse(res.body);
        assert(json.ok === true, `expected ok=true, got ${res.body}`);
        assert(json.upstream === publicSmokePath, `unexpected upstream: ${json.upstream}`);
        assert(
          json.forwardedHost === "mattbutlerengineering.com",
          `unexpected forwardedHost: ${json.forwardedHost}`
        );
        assert(Boolean(json.requestId), "missing x-request-id forwarded to origin");
        const headerErrors = validateSecurityHeaders(res.headers);
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
    {
      name: `GET ${apiSmokePath}`,
      request: { path: apiSmokePath, host: "mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        const json = JSON.parse(res.body);
        assert(json.ok === true, `expected ok=true, got ${res.body}`);
        assert(json.upstream === apiSmokePath, `unexpected upstream: ${json.upstream}`);
        assert(
          json.forwardedHost === "mattbutlerengineering.com",
          `unexpected forwardedHost: ${json.forwardedHost}`
        );
        assert(Boolean(json.requestId), "missing x-request-id forwarded to origin");
        const headerErrors = validateSecurityHeaders(res.headers);
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
    {
      name: "GET /health/system",
      request: { path: "/health/system", host: "mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        const json = JSON.parse(res.body);
        assert(
          json.subsystems?.services?.status === "healthy",
          `expected services=healthy, got ${res.body}`
        );
        assert(
          json.subsystems?.static_sites?.status === "healthy",
          `expected static_sites=healthy, got ${res.body}`
        );
      },
    },
    {
      name: "GET / (Host: eat-sheet.com)",
      request: { path: "/", host: "eat-sheet.com" },
      verify: (res) => {
        assert(res.status === 200, `expected 200, got ${res.status} (${res.body.slice(0, 200)})`);
        assert(
          res.headers["x-stub-binding-host"] === "mattbutlerengineering-hospitality.workers.dev",
          `unexpected binding host: ${res.headers["x-stub-binding-host"]}`
        );
        assert(
          res.headers["x-stub-path"] === "/",
          `unexpected path: ${res.headers["x-stub-path"]}`
        );
        const headerErrors = validateSecurityHeaders(res.headers, {
          htmlBody: res.body,
          expectNoValidators: true,
          extraConnectSrc: "https://mattbutlerengineering.com",
        });
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
    {
      name: "GET /some-path?foo=bar (www redirect)",
      request: { path: "/some-path?foo=bar", host: "www.mattbutlerengineering.com" },
      verify: (res) => {
        assert(res.status === 301, `expected 301, got ${res.status} (${res.body.slice(0, 200)})`);
        assert(
          res.headers.location === "https://mattbutlerengineering.com/some-path?foo=bar",
          `unexpected Location: ${res.headers.location}`
        );
        const headerErrors = validateSecurityHeaders(res.headers);
        assert(headerErrors.length === 0, headerErrors.join("; "));
      },
    },
  ];

  for (const check of checks) {
    const res = await requestLocal({ port, ...check.request });
    try {
      check.verify(res);
    } catch (error) {
      throw new Error(`[${check.name}] ${error.message}`, { cause: error });
    }
    process.stdout.write(`  PASS  ${check.name} -> HTTP ${res.status}\n`);
  }
}

const STUB_WORKER_SOURCE = `export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = {
      "Content-Type": "text/html; charset=UTF-8",
      "X-Stub-Binding-Host": url.hostname,
      "X-Stub-Path": url.pathname,
      "ETag": '"stub-etag"',
      "Last-Modified": "Wed, 01 Jan 2025 00:00:00 GMT",
    };
    if (request.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    return new Response(
      "<!doctype html><html><head><title>stub</title></head><body><script>window.__ok=true;</script>stub</body></html>",
      { status: 200, headers }
    );
  },
};
`;

async function main() {
  mkdirSync(dirname(BUNDLE_PATH), { recursive: true });
  execFileSync("pnpm", ["exec", "esbuild", ...ESBUILD_ARGS], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });

  const bundleBuffer = readFileSync(BUNDLE_PATH);
  const size = measureAndCheckBundleSize(bundleBuffer);
  const pctOfFreeTier = ((size.gzipBytes / size.freeTierLimitBytes) * 100).toFixed(2);
  process.stdout.write(
    `Bundle size: raw=${size.rawBytes} bytes (${(size.rawBytes / 1024).toFixed(2)} KiB), ` +
      `gzip=${size.gzipBytes} bytes (${(size.gzipBytes / 1024).toFixed(2)} KiB) — ` +
      `${pctOfFreeTier}% of 1 MiB free-tier limit (budget: ${size.maxGzipBytes} bytes)\n`
  );

  const routesConfig = JSON.parse(readFileSync(resolve(WORKER_DIR, "routes-config.json"), "utf8"));
  const productionToml = readFileSync(resolve(WORKER_DIR, "wrangler.toml"), "utf8");
  const tempDir = mkdtempSync(join(tmpdir(), "mbe-workerd-smoke-"));
  const { server: originServer, origin: apiOrigin } = await startStubOrigin(routesConfig);

  let wranglerChild = null;
  try {
    const stubScriptPath = join(tempDir, "stub-worker.js");
    const stubConfigPath = join(tempDir, "stub-wrangler.toml");
    const routerConfigPath = join(tempDir, "router-wrangler.toml");
    const persistDir = join(tempDir, "state");

    writeFileSync(stubScriptPath, STUB_WORKER_SOURCE);
    writeFileSync(
      stubConfigPath,
      [
        `name = ${JSON.stringify(STUB_WORKER_NAME)}`,
        `main = ${JSON.stringify(stubScriptPath)}`,
        `compatibility_date = "2026-03-25"`,
        ``,
      ].join("\n")
    );
    writeFileSync(
      routerConfigPath,
      buildLocalWranglerConfig({
        productionToml,
        routesConfig,
        bundlePath: BUNDLE_PATH,
        apiOrigin,
      })
    );

    const port = await getFreePort();
    const logs = [];
    const appendLog = (chunk) => {
      logs.push(chunk.toString("utf8"));
      if (logs.length > 200) logs.shift();
    };

    wranglerChild = spawn(
      "npx",
      [
        "--yes",
        `wrangler@${WRANGLER_VERSION}`,
        "dev",
        "--local",
        "--no-bundle",
        "--infer-origin-from-routes=false",
        "--port",
        String(port),
        "--inspector-port",
        "0",
        "--persist-to",
        persistDir,
        "--show-interactive-dev-session=false",
        "--config",
        routerConfigPath,
        "--config",
        stubConfigPath,
      ],
      {
        cwd: tempDir,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" },
      }
    );
    wranglerChild.stdout.on("data", appendLog);
    wranglerChild.stderr.on("data", appendLog);

    await waitForServer({ port, child: wranglerChild, getLogs: () => logs.join("") });
    process.stdout.write(`workerd runtime smoke checks (port ${port}):\n`);
    await runSmokeSuite(port, routesConfig);
    process.stdout.write("All workerd runtime smoke checks passed.\n");
  } finally {
    await stopChild(wranglerChild);
    await new Promise((resolveClose) => originServer.close(resolveClose));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(`[workerd-smoke] FAIL: ${error.message}`);
    process.exit(1);
  });
}
