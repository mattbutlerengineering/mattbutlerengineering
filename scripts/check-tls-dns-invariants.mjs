#!/usr/bin/env node
/**
 * scripts/check-tls-dns-invariants.mjs
 *
 * Synthetic monitoring check for production TLS certificate expiry and critical
 * DNS routing/proxy invariants (#13105).
 *
 * Checks (Node built-ins only — zero npm dependencies):
 *   1. TLS certificate validity > 14 days remaining for:
 *      - mattbutlerengineering.com
 *      - api.mattbutlerengineering.com
 *      - eat-sheet.com
 *   2. api.mattbutlerengineering.com CNAME resolves to DigitalOcean
 *      (*.ondigitalocean.app) rather than being proxied/flattened by Cloudflare
 *      (invariant documented in infrastructure/CLAUDE.md and
 *      infrastructure/pulumi/index.ts).
 *   3. Apex (mattbutlerengineering.com) and www.mattbutlerengineering.com
 *      resolve cleanly to one or more DNS addresses.
 *
 * Usage:
 *   node scripts/check-tls-dns-invariants.mjs [--min-days <n>] [--timeout <ms>]
 *
 * Prints one JSON object to stdout and exits 0 if all invariants hold, 1 otherwise.
 */

import dns from "node:dns/promises";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

export const TLS_DOMAINS = [
  "mattbutlerengineering.com",
  "api.mattbutlerengineering.com",
  "eat-sheet.com",
];

export const API_HOSTNAME = "api.mattbutlerengineering.com";
export const EXPECTED_API_CNAME_SUFFIX = ".ondigitalocean.app";

export const RESOLVE_HOSTNAMES = ["mattbutlerengineering.com", "www.mattbutlerengineering.com"];

export const MIN_CERT_DAYS_REMAINING = 14;
const DEFAULT_TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;

/**
 * Computes fractional days remaining until a TLS certificate expiry timestamp.
 *
 * @param {string | number | Date | undefined | null} validTo
 * @param {Date} [now]
 * @returns {number | null}
 */
export function daysRemaining(validTo, now = new Date()) {
  if (validTo === undefined || validTo === null || validTo === "") return null;
  const expiryMs = validTo instanceof Date ? validTo.getTime() : Date.parse(String(validTo));
  if (!Number.isFinite(expiryMs)) return null;
  return (expiryMs - now.getTime()) / DAY_MS;
}

/**
 * Evaluates a peer TLS certificate against the minimum remaining validity window.
 *
 * @param {string} hostname
 * @param {{ valid_from?: string, valid_to?: string } | null | undefined} cert
 * @param {{ now?: Date, minDays?: number }} [options]
 */
export function evaluateTlsCert(
  hostname,
  cert,
  { now = new Date(), minDays = MIN_CERT_DAYS_REMAINING } = {}
) {
  if (!cert || !cert.valid_to) {
    return {
      ok: false,
      check: "tls",
      target: hostname,
      reason: "missing peer certificate or valid_to field",
    };
  }

  if (cert.valid_from) {
    const validFromMs = Date.parse(String(cert.valid_from));
    if (Number.isFinite(validFromMs) && validFromMs > now.getTime()) {
      return {
        ok: false,
        check: "tls",
        target: hostname,
        validFrom: cert.valid_from,
        validTo: cert.valid_to,
        reason: `certificate is not yet valid (valid_from: ${cert.valid_from})`,
      };
    }
  }

  const remaining = daysRemaining(cert.valid_to, now);
  if (remaining === null) {
    return {
      ok: false,
      check: "tls",
      target: hostname,
      validTo: cert.valid_to,
      reason: `invalid certificate expiry timestamp: ${String(cert.valid_to)}`,
    };
  }

  const rounded = Number(remaining.toFixed(1));
  if (remaining <= 0) {
    return {
      ok: false,
      check: "tls",
      target: hostname,
      daysRemaining: rounded,
      validTo: cert.valid_to,
      reason: `certificate expired ${Math.abs(rounded).toFixed(1)} days ago (${cert.valid_to})`,
    };
  }

  if (remaining <= minDays) {
    return {
      ok: false,
      check: "tls",
      target: hostname,
      daysRemaining: rounded,
      validTo: cert.valid_to,
      reason: `certificate expires in ${rounded.toFixed(1)} days (minimum > ${minDays} days, valid_to: ${cert.valid_to})`,
    };
  }

  return {
    ok: true,
    check: "tls",
    target: hostname,
    daysRemaining: rounded,
    validTo: cert.valid_to,
  };
}

/**
 * Evaluates whether the API subdomain CNAME points to DigitalOcean App Platform
 * rather than being proxied/flattened by Cloudflare.
 *
 * @param {string} hostname
 * @param {string[] | null | undefined} cnames
 * @param {{ expectedSuffix?: string }} [options]
 */
export function evaluateApiCname(
  hostname,
  cnames,
  { expectedSuffix = EXPECTED_API_CNAME_SUFFIX } = {}
) {
  const normalized = Array.isArray(cnames)
    ? cnames.map((entry) => String(entry).trim().toLowerCase().replace(/\.$/, "")).filter(Boolean)
    : [];

  if (normalized.length === 0) {
    return {
      ok: false,
      check: "dns-cname",
      target: hostname,
      cnames: [],
      reason:
        "no CNAME record found (may be flattened or proxied via Cloudflare; api must remain proxied: false)",
    };
  }

  const suffix = expectedSuffix.toLowerCase();
  const valid = normalized.every((entry) => entry.endsWith(suffix));
  if (!valid) {
    return {
      ok: false,
      check: "dns-cname",
      target: hostname,
      cnames: normalized,
      reason: `expected CNAME ending in ${expectedSuffix}, got ${normalized.join(", ")} (api must remain proxied: false)`,
    };
  }

  return {
    ok: true,
    check: "dns-cname",
    target: hostname,
    cnames: normalized,
  };
}

/**
 * Evaluates whether a hostname resolved to at least one DNS address.
 *
 * @param {string} hostname
 * @param {Array<{ address: string, family?: number }> | string[] | null | undefined} records
 */
export function evaluateHostResolution(hostname, records) {
  const addresses = Array.isArray(records)
    ? records
        .map((entry) => (typeof entry === "string" ? entry : entry?.address))
        .filter((addr) => typeof addr === "string" && addr.trim() !== "")
    : [];

  if (addresses.length === 0) {
    return {
      ok: false,
      check: "dns-resolve",
      target: hostname,
      addresses: [],
      reason: "no DNS addresses resolved",
    };
  }

  return {
    ok: true,
    check: "dns-resolve",
    target: hostname,
    addresses,
  };
}

/**
 * Connects over TLS with SNI and returns the peer leaf certificate metadata.
 *
 * @param {string} hostname
 * @param {{ port?: number, timeoutMs?: number }} [options]
 * @returns {Promise<{ valid_from?: string, valid_to?: string }>}
 */
export function fetchPeerCert(hostname, { port = 443, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value);
    };

    const socket = tls.connect({
      host: hostname,
      port,
      servername: hostname,
      rejectUnauthorized: true,
    });

    socket.setTimeout(timeoutMs, () => {
      socket.destroy(new Error(`TLS handshake timed out after ${timeoutMs}ms`));
    });

    socket.once("secureConnect", () => {
      try {
        const cert = socket.getPeerCertificate();
        const result = cert ? { valid_from: cert.valid_from, valid_to: cert.valid_to } : null;
        socket.end();
        finish(null, result);
      } catch (err) {
        socket.destroy();
        finish(err);
      }
    });

    socket.once("error", (err) => {
      finish(err);
    });
  });
}

function createDefaultDeps(timeoutMs) {
  return {
    fetchPeerCert: (hostname) => fetchPeerCert(hostname, { timeoutMs }),
    resolveCname: (hostname) => dns.resolveCname(hostname),
    resolveAddresses: (hostname) => dns.lookup(hostname, { all: true }),
  };
}

/**
 * Runs all TLS certificate expiry and DNS proxy/resolution invariant checks.
 *
 * @param {{
 *   now?: Date,
 *   minDays?: number,
 *   timeoutMs?: number,
 *   tlsDomains?: string[],
 *   apiHostname?: string,
 *   resolveHostnames?: string[],
 *   deps?: {
 *     fetchPeerCert: (hostname: string) => Promise<{ valid_from?: string, valid_to?: string } | null>,
 *     resolveCname: (hostname: string) => Promise<string[]>,
 *     resolveAddresses: (hostname: string) => Promise<Array<{ address: string, family?: number }>>,
 *   },
 * }} [options]
 */
export async function runTlsDnsInvariants({
  now = new Date(),
  minDays = MIN_CERT_DAYS_REMAINING,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  tlsDomains = TLS_DOMAINS,
  apiHostname = API_HOSTNAME,
  resolveHostnames = RESOLVE_HOSTNAMES,
  deps = createDefaultDeps(timeoutMs),
} = {}) {
  const checks = [];

  for (const domain of tlsDomains) {
    try {
      const cert = await deps.fetchPeerCert(domain);
      checks.push(evaluateTlsCert(domain, cert, { now, minDays }));
    } catch (err) {
      checks.push({
        ok: false,
        check: "tls",
        target: domain,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    const cnames = await deps.resolveCname(apiHostname);
    checks.push(evaluateApiCname(apiHostname, cnames));
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    const message = err instanceof Error ? err.message : String(err);
    const hint =
      code === "ENODATA" || code === "ENOTFOUND"
        ? " (record may be proxied/flattened by Cloudflare; api must remain proxied: false)"
        : "";
    checks.push({
      ok: false,
      check: "dns-cname",
      target: apiHostname,
      cnames: [],
      reason: `${message}${hint}`,
    });
  }

  for (const hostname of resolveHostnames) {
    try {
      const records = await deps.resolveAddresses(hostname);
      checks.push(evaluateHostResolution(hostname, records));
    } catch (err) {
      checks.push({
        ok: false,
        check: "dns-resolve",
        target: hostname,
        addresses: [],
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    checkedAt: now.toISOString(),
    minDays,
    checks,
    failures,
  };
}

function numericFlag(argv, flag, fallback) {
  const idx = argv.indexOf(flag);
  if (idx === -1) return fallback;
  const value = Number(argv[idx + 1]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const argv = process.argv.slice(2);
  const minDays = numericFlag(argv, "--min-days", MIN_CERT_DAYS_REMAINING);
  const timeoutMs = numericFlag(argv, "--timeout", DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  const result = await runTlsDnsInvariants({ minDays, timeoutMs });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
