#!/usr/bin/env node
/**
 * check-provider-scopes.mjs — read-only live preflight verifying CI provider
 * credentials hold the scopes required by `infrastructure/pulumi/authorized-resource-types.json`.
 *
 * Checks:
 *   - Auth0: mints an M2M Management API token (`client_credentials`), decodes
 *     its JWT `scope` claim, and reports any missing scope required by Auth0
 *     resources in the manifest.
 *   - Cloudflare: calls `GET /client/v4/user/tokens/verify` to confirm the token
 *     is active (never mutates resources; lists manifest permission names for
 *     manual verification because `/verify` does not return permission groups).
 *   - DigitalOcean: calls `GET /v2/account` and `GET /v2/apps?per_page=1` to
 *     confirm the token is active and holds app-platform read access.
 *
 * Security: never logs tokens, client secrets, or raw JWT payloads.
 *
 * Usage:
 *   node scripts/check-provider-scopes.mjs [--provider auth0|cloudflare|digitalocean] [--manifest <path>]
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MANIFEST = join(DEFAULT_ROOT, "infrastructure/pulumi/authorized-resource-types.json");

/**
 * Decodes the JSON payload segment of a JWT without verifying the signature.
 * Never includes the raw token value in error messages.
 *
 * @param {string} token
 * @returns {Record<string, unknown>}
 */
export function decodeJwtPayload(token) {
  if (typeof token !== "string") {
    throw new Error("Invalid JWT format: expected a string token");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new Error("Invalid JWT format: expected three dot-separated segments");
  }
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("payload is not a JSON object");
    }
    return payload;
  } catch {
    throw new Error("Invalid JWT format: payload could not be decoded as JSON");
  }
}

/**
 * Aggregates unique, sorted required scopes per provider from the manifest.
 *
 * @param {{ resources?: Record<string, { provider?: string, requiredScopes?: string[] }> }} manifest
 * @returns {Record<string, string[]>}
 */
export function getRequiredScopesByProvider(manifest) {
  const map = new Map();
  for (const entry of Object.values(manifest?.resources ?? {})) {
    if (!entry?.provider || !Array.isArray(entry.requiredScopes)) continue;
    let set = map.get(entry.provider);
    if (!set) {
      set = new Set();
      map.set(entry.provider, set);
    }
    for (const scope of entry.requiredScopes) {
      set.add(scope);
    }
  }
  return Object.fromEntries(
    [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([provider, set]) => [provider, [...set].sort()])
  );
}

/**
 * Inspects Auth0 M2M Management API token scopes (read-only token mint + JWT decode).
 *
 * @param {{ env: Record<string, string | undefined>, requiredScopes: string[], fetchImpl?: typeof fetch }} opts
 */
export async function checkAuth0Scopes({ env, requiredScopes, fetchImpl = fetch }) {
  const missingEnv = ["AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET"].filter(
    (key) => !env[key]?.trim()
  );
  if (missingEnv.length > 0) {
    return {
      provider: "auth0",
      ok: false,
      missingScopes: [],
      detail: `Missing required environment variable(s): ${missingEnv.join(", ")}`,
    };
  }

  const domain = env.AUTH0_DOMAIN.trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const audience = `https://${domain}/api/v2/`;

  let response;
  try {
    response = await fetchImpl(`https://${domain}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "client_credentials",
        client_id: env.AUTH0_CLIENT_ID.trim(),
        client_secret: env.AUTH0_CLIENT_SECRET.trim(),
        audience,
      }),
    });
  } catch (err) {
    return {
      provider: "auth0",
      ok: false,
      missingScopes: [],
      detail: `Auth0 token request failed: ${err instanceof Error ? err.name : "network error"}`,
    };
  }

  if (!response.ok) {
    return {
      provider: "auth0",
      ok: false,
      missingScopes: [],
      detail: `Auth0 token endpoint returned HTTP ${response.status}`,
    };
  }

  const body = await response.json();
  if (typeof body?.access_token !== "string") {
    return {
      provider: "auth0",
      ok: false,
      missingScopes: [],
      detail: "Auth0 token response did not include an access_token",
    };
  }

  let payload;
  try {
    payload = decodeJwtPayload(body.access_token);
  } catch (err) {
    return {
      provider: "auth0",
      ok: false,
      missingScopes: [],
      detail: err instanceof Error ? err.message : "Failed to decode Auth0 JWT payload",
    };
  }

  const granted = new Set(
    typeof payload.scope === "string" ? payload.scope.split(/\s+/).filter(Boolean) : []
  );
  const missingScopes = requiredScopes.filter((scope) => !granted.has(scope));

  if (missingScopes.length > 0) {
    return {
      provider: "auth0",
      ok: false,
      missingScopes,
      detail: `Missing Auth0 Management API scope(s): ${missingScopes.join(", ")}`,
    };
  }

  return {
    provider: "auth0",
    ok: true,
    missingScopes: [],
    detail: `All ${requiredScopes.length} required Auth0 scope(s) present on M2M token`,
  };
}

/**
 * Verifies the Cloudflare API token via `/client/v4/user/tokens/verify`.
 *
 * @param {{ env: Record<string, string | undefined>, requiredScopes: string[], fetchImpl?: typeof fetch }} opts
 */
export async function checkCloudflareToken({ env, requiredScopes, fetchImpl = fetch }) {
  const token = (env.CLOUDFLARE_API_TOKEN || env.MBE_CLOUDFLARE_API_TOKEN || "").trim();
  if (!token) {
    return {
      provider: "cloudflare",
      ok: false,
      missingScopes: [],
      detail:
        "Missing required environment variable: CLOUDFLARE_API_TOKEN (or MBE_CLOUDFLARE_API_TOKEN)",
    };
  }

  let response;
  try {
    response = await fetchImpl("https://api.cloudflare.com/client/v4/user/tokens/verify", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (err) {
    return {
      provider: "cloudflare",
      ok: false,
      missingScopes: [],
      detail: `Cloudflare verify request failed: ${err instanceof Error ? err.name : "network error"}`,
    };
  }

  if (!response.ok) {
    return {
      provider: "cloudflare",
      ok: false,
      missingScopes: [],
      detail: `Cloudflare /user/tokens/verify returned HTTP ${response.status}`,
    };
  }

  const body = await response.json();
  const status = body?.result?.status;
  if (body?.success !== true || status !== "active") {
    return {
      provider: "cloudflare",
      ok: false,
      missingScopes: [],
      detail: `Cloudflare token is not active (status=${String(status ?? "unknown")})`,
    };
  }

  return {
    provider: "cloudflare",
    ok: true,
    missingScopes: [],
    detail: `Cloudflare token is active; verify dashboard grants include: ${requiredScopes.join(", ")}`,
  };
}

/**
 * Verifies the DigitalOcean token via read-only GET probes (`/v2/account`, `/v2/apps?per_page=1`).
 *
 * @param {{ env: Record<string, string | undefined>, requiredScopes: string[], fetchImpl?: typeof fetch }} opts
 */
export async function checkDigitalOceanToken({ env, requiredScopes, fetchImpl = fetch }) {
  const token = (env.DIGITALOCEAN_TOKEN || "").trim();
  if (!token) {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: "Missing required environment variable: DIGITALOCEAN_TOKEN",
    };
  }

  const headers = { Authorization: `Bearer ${token}` };

  let accountResp;
  try {
    accountResp = await fetchImpl("https://api.digitalocean.com/v2/account", {
      method: "GET",
      headers,
    });
  } catch (err) {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: `DigitalOcean /v2/account request failed: ${err instanceof Error ? err.name : "network error"}`,
    };
  }

  if (!accountResp.ok) {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: `DigitalOcean /v2/account returned HTTP ${accountResp.status}`,
    };
  }

  const accountBody = await accountResp.json();
  const accountStatus = accountBody?.account?.status;
  if (accountStatus !== "active") {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: `DigitalOcean account is not active (status=${String(accountStatus ?? "unknown")})`,
    };
  }

  let appsResp;
  try {
    appsResp = await fetchImpl("https://api.digitalocean.com/v2/apps?per_page=1", {
      method: "GET",
      headers,
    });
  } catch (err) {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: `DigitalOcean /v2/apps request failed: ${err instanceof Error ? err.name : "network error"}`,
    };
  }

  if (!appsResp.ok) {
    return {
      provider: "digitalocean",
      ok: false,
      missingScopes: [],
      detail: `DigitalOcean /v2/apps?per_page=1 returned HTTP ${appsResp.status}`,
    };
  }

  return {
    provider: "digitalocean",
    ok: true,
    missingScopes: [],
    detail: `DigitalOcean token active with App Platform read access; confirm write scopes: ${requiredScopes.join(", ")}`,
  };
}

const CHECKERS = {
  auth0: checkAuth0Scopes,
  cloudflare: checkCloudflareToken,
  digitalocean: checkDigitalOceanToken,
};

/**
 * Runs read-only scope/access checks for all (or selected) providers without short-circuiting.
 *
 * @param {{ env: Record<string, string | undefined>, manifest: object, providers?: string[], fetchImpl?: typeof fetch }} opts
 */
export async function runProviderScopePreflight({ env, manifest, providers, fetchImpl = fetch }) {
  const scopesByProvider = getRequiredScopesByProvider(manifest);
  const selected = providers?.length
    ? providers
    : Object.keys(scopesByProvider).filter((provider) => provider in CHECKERS);

  const results = [];
  for (const provider of selected) {
    const checker = CHECKERS[provider];
    if (!checker) {
      results.push({
        provider,
        ok: false,
        missingScopes: [],
        detail: `Unsupported provider: ${provider}`,
      });
      continue;
    }
    results.push(
      await checker({
        env,
        requiredScopes: scopesByProvider[provider] ?? [],
        fetchImpl,
      })
    );
  }

  return {
    ok: results.every((r) => r.ok),
    results,
  };
}

/* c8 ignore start -- CLI entrypoint */
const isMain = process.argv[1] && process.argv[1].endsWith("check-provider-scopes.mjs");

if (isMain) {
  const args = process.argv.slice(2);
  const providerIdx = args.indexOf("--provider");
  const manifestIdx = args.indexOf("--manifest");
  const providers =
    providerIdx !== -1 && args[providerIdx + 1] ? [args[providerIdx + 1]] : undefined;
  const manifestPath =
    manifestIdx !== -1 && args[manifestIdx + 1] ? args[manifestIdx + 1] : DEFAULT_MANIFEST;

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const { ok, results } = await runProviderScopePreflight({
    env: process.env,
    manifest,
    providers,
  });

  for (const result of results) {
    const label = result.ok ? "PASS" : "FAIL";
    process.stdout.write(`${label}  ${result.provider}: ${result.detail}\n`);
  }
  process.exit(ok ? 0 : 1);
}
/* c8 ignore stop */
