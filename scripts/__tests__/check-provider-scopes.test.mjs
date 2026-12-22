import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeJwtPayload,
  getRequiredScopesByProvider,
  checkAuth0Scopes,
  checkCloudflareToken,
  checkDigitalOceanToken,
  runProviderScopePreflight,
} from "../check-provider-scopes.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

function makeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

function mockResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe("decodeJwtPayload", () => {
  it("decodes a valid JWT payload", () => {
    const jwt = makeJwt({ scope: "read:clients update:clients" });
    expect(decodeJwtPayload(jwt)).toEqual({ scope: "read:clients update:clients" });
  });

  it("throws without echoing the token value on malformed JWT", () => {
    const secret = "not-a-jwt-SUPER_SECRET_VALUE";
    expect(() => decodeJwtPayload(secret)).toThrow(/Invalid JWT format/);
    try {
      decodeJwtPayload(secret);
    } catch (err) {
      expect(String(err)).not.toContain("SUPER_SECRET_VALUE");
    }
  });
});

describe("getRequiredScopesByProvider", () => {
  it("aggregates unique sorted required scopes per provider", () => {
    const manifest = {
      resources: {
        "auth0.Client": { provider: "auth0", requiredScopes: ["read:clients", "update:clients"] },
        "auth0.Tenant": {
          provider: "auth0",
          requiredScopes: ["read:tenant_settings", "read:clients"],
        },
        "cloudflare.DnsRecord": { provider: "cloudflare", requiredScopes: ["Zone:DNS:Edit"] },
      },
    };
    expect(getRequiredScopesByProvider(manifest)).toEqual({
      auth0: ["read:clients", "read:tenant_settings", "update:clients"],
      cloudflare: ["Zone:DNS:Edit"],
    });
  });
});

describe("checkAuth0Scopes", () => {
  const env = {
    AUTH0_DOMAIN: "tenant.us.auth0.com",
    AUTH0_CLIENT_ID: "client-id-123",
    AUTH0_CLIENT_SECRET: "client-secret-SHOULD_NOT_LEAK",
  };

  it("passes when the minted JWT carries every required scope", async () => {
    const jwt = makeJwt({ scope: "read:clients read:branding update:branding" });
    const fetchImpl = async () => mockResponse({ access_token: jwt });

    const result = await checkAuth0Scopes({
      env,
      requiredScopes: ["read:clients", "update:branding"],
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(result.missingScopes).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("client-secret-SHOULD_NOT_LEAK");
    expect(JSON.stringify(result)).not.toContain(jwt);
  });

  it("reports exact missing scopes when the JWT lacks required claims", async () => {
    const jwt = makeJwt({ scope: "read:clients" });
    const fetchImpl = async () => mockResponse({ access_token: jwt });

    const result = await checkAuth0Scopes({
      env,
      requiredScopes: ["read:clients", "read:tenant_settings", "update:tenant_settings"],
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(result.missingScopes).toEqual(["read:tenant_settings", "update:tenant_settings"]);
  });

  it("fails cleanly without leaking secrets when env vars are missing", async () => {
    const result = await checkAuth0Scopes({
      env: { AUTH0_DOMAIN: "tenant.us.auth0.com" },
      requiredScopes: ["read:clients"],
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("AUTH0_CLIENT_ID");
    expect(result.detail).toContain("AUTH0_CLIENT_SECRET");
  });

  it("handles Auth0 token endpoint HTTP errors without leaking secret values", async () => {
    const fetchImpl = async () =>
      mockResponse({ error: "access_denied" }, { ok: false, status: 403 });
    const result = await checkAuth0Scopes({
      env,
      requiredScopes: ["read:clients"],
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("403");
    expect(JSON.stringify(result)).not.toContain("client-secret-SHOULD_NOT_LEAK");
  });
});

describe("checkCloudflareToken", () => {
  const cfToken = "cf-token-SHOULD_NOT_LEAK";

  it("passes when /user/tokens/verify reports active", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, method: init?.method ?? "GET" });
      return mockResponse({ success: true, result: { status: "active" } });
    };
    const result = await checkCloudflareToken({
      env: { CLOUDFLARE_API_TOKEN: cfToken },
      requiredScopes: ["Zone:DNS:Edit"],
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      { url: "https://api.cloudflare.com/client/v4/user/tokens/verify", method: "GET" },
    ]);
    expect(JSON.stringify(result)).not.toContain(cfToken);
  });

  it("supports MBE_CLOUDFLARE_API_TOKEN fallback", async () => {
    const fetchImpl = async () => mockResponse({ success: true, result: { status: "active" } });
    const result = await checkCloudflareToken({
      env: { MBE_CLOUDFLARE_API_TOKEN: cfToken },
      requiredScopes: ["Zone:DNS:Edit"],
      fetchImpl,
    });
    expect(result.ok).toBe(true);
  });

  it("fails when token status is not active or token is missing", async () => {
    const inactive = await checkCloudflareToken({
      env: { CLOUDFLARE_API_TOKEN: cfToken },
      requiredScopes: ["Zone:DNS:Edit"],
      fetchImpl: async () => mockResponse({ success: true, result: { status: "expired" } }),
    });
    expect(inactive.ok).toBe(false);
    expect(inactive.detail).toContain("expired");
    expect(JSON.stringify(inactive)).not.toContain(cfToken);

    const missing = await checkCloudflareToken({
      env: {},
      requiredScopes: ["Zone:DNS:Edit"],
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(missing.ok).toBe(false);
    expect(missing.detail).toContain("CLOUDFLARE_API_TOKEN");
  });
});

describe("checkDigitalOceanToken", () => {
  const doToken = "do-token-SHOULD_NOT_LEAK";

  it("passes when /v2/account is active and /v2/apps returns 200", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/v2/account")) {
        return mockResponse({ account: { status: "active" } });
      }
      return mockResponse({ apps: [] });
    };
    const result = await checkDigitalOceanToken({
      env: { DIGITALOCEAN_TOKEN: doToken },
      requiredScopes: ["app:read"],
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      { url: "https://api.digitalocean.com/v2/account", method: "GET" },
      { url: "https://api.digitalocean.com/v2/apps?per_page=1", method: "GET" },
    ]);
    expect(JSON.stringify(result)).not.toContain(doToken);
  });

  it("fails when /v2/apps returns 403 (missing app access)", async () => {
    const fetchImpl = async (url) => {
      if (url.endsWith("/v2/account")) {
        return mockResponse({ account: { status: "active" } });
      }
      return mockResponse({ id: "forbidden" }, { ok: false, status: 403 });
    };
    const result = await checkDigitalOceanToken({
      env: { DIGITALOCEAN_TOKEN: doToken },
      requiredScopes: ["app:read"],
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("403");
    expect(JSON.stringify(result)).not.toContain(doToken);
  });
});

describe("runProviderScopePreflight", () => {
  it("evaluates all providers without short-circuiting", async () => {
    const manifest = {
      resources: {
        "auth0.Client": { provider: "auth0", requiredScopes: ["read:clients"] },
        "cloudflare.DnsRecord": { provider: "cloudflare", requiredScopes: ["Zone:DNS:Edit"] },
        "digitalocean.App": { provider: "digitalocean", requiredScopes: ["app:read"] },
      },
    };
    const res = await runProviderScopePreflight({
      env: {
        AUTH0_DOMAIN: "t.auth0.com",
        AUTH0_CLIENT_ID: "id",
        AUTH0_CLIENT_SECRET: "sec",
        CLOUDFLARE_API_TOKEN: "cf",
        DIGITALOCEAN_TOKEN: "do",
      },
      manifest,
      fetchImpl: async (url) => {
        if (url.includes("/oauth/token")) {
          return mockResponse({ access_token: makeJwt({ scope: "" }) });
        }
        if (url.includes("cloudflare.com")) {
          return mockResponse({ success: true, result: { status: "active" } });
        }
        if (url.endsWith("/v2/account")) {
          return mockResponse({ account: { status: "active" } });
        }
        return mockResponse({ apps: [] });
      },
    });
    expect(res.ok).toBe(false);
    expect(res.results.map((r) => [r.provider, r.ok])).toEqual([
      ["auth0", false],
      ["cloudflare", true],
      ["digitalocean", true],
    ]);
  });
});

describe("check-provider-scopes.yml workflow", () => {
  it("is workflow_dispatch-only and read-only", () => {
    const workflow = readFileSync(
      join(ROOT, ".github/workflows/check-provider-scopes.yml"),
      "utf8"
    );
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).not.toMatch(/^\s*(push|pull_request|schedule|workflow_run):/m);
    expect(workflow).toContain("contents: read");
    expect(workflow).toContain("node scripts/check-provider-scopes.mjs");
  });
});
