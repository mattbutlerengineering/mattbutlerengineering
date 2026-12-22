import { describe, it, expect } from "vitest";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUNDLE_PATH,
  ESBUILD_ARGS,
  MAX_GZIP_BYTES,
  FREE_TIER_GZIP_LIMIT_BYTES,
  measureAndCheckBundleSize,
  buildLocalWranglerConfig,
  validateSecurityHeaders,
} from "./workerd-smoke.mjs";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const routesConfig = JSON.parse(readFileSync(resolve(__dirname, "routes-config.json"), "utf8"));
const productionToml = readFileSync(resolve(__dirname, "wrangler.toml"), "utf8");

describe("workerd-smoke bundle configuration", () => {
  it("uses the exact esbuild flags from pulumi-up.yml", () => {
    const pulumiUp = readFileSync(resolve(REPO_ROOT, ".github/workflows/pulumi-up.yml"), "utf8");
    const match = pulumiUp.match(/pnpm exec esbuild\s+([\s\S]*?)--outfile=\S+/);
    expect(match).not.toBeNull();
    const expectedTokens = match[0]
      .replace(/^pnpm exec esbuild\s+/, "")
      .replace(/\\\n/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    expect(ESBUILD_ARGS).toEqual(expectedTokens);
    expect(BUNDLE_PATH).toContain("infrastructure/worker/dist/edge-router.js");
  });

  it("sets a gzip budget well below Cloudflare's 1 MiB free-tier limit", () => {
    expect(FREE_TIER_GZIP_LIMIT_BYTES).toBe(1024 * 1024);
    expect(MAX_GZIP_BYTES).toBeGreaterThan(0);
    expect(MAX_GZIP_BYTES).toBeLessThanOrEqual(FREE_TIER_GZIP_LIMIT_BYTES / 2);
  });
});

describe("measureAndCheckBundleSize", () => {
  it("passes for a small bundle", () => {
    const result = measureAndCheckBundleSize(Buffer.from("export default { fetch() {} };"));
    expect(result.rawBytes).toBeGreaterThan(0);
    expect(result.gzipBytes).toBeGreaterThan(0);
    expect(result.gzipBytes).toBeLessThanOrEqual(MAX_GZIP_BYTES);
  });

  it("throws on an empty bundle", () => {
    expect(() => measureAndCheckBundleSize(Buffer.alloc(0))).toThrow(/empty/i);
  });

  it("throws when gzip size exceeds the configured budget", () => {
    const payload = Buffer.from("x".repeat(2048));
    expect(() => measureAndCheckBundleSize(payload, 10)).toThrow(/exceeds/i);
  });
});

describe("buildLocalWranglerConfig", () => {
  it("preserves compatibility_date, service bindings, analytics, and ratelimits from production config", () => {
    const toml = buildLocalWranglerConfig({
      productionToml,
      routesConfig,
      bundlePath: "/tmp/bundle/edge-router.js",
      apiOrigin: "http://127.0.0.1:4567",
      stubWorkerName: "mbe-smoke-stub",
    });

    expect(toml).toContain('compatibility_date = "2026-03-25"');
    expect(toml).toContain('main = "/tmp/bundle/edge-router.js"');
    expect(toml).toContain('API_ORIGIN = "http://127.0.0.1:4567"');

    for (const route of routesConfig.staticRoutes) {
      expect(toml).toContain(`binding = "${route.binding}"`);
    }
    expect(toml).toContain('binding = "HEALTH_STATE"');
    expect(toml).toContain('binding = "ANALYTICS"');
    expect(toml).toContain('binding = "CSP_REPORTS"');
    expect(toml).toContain('name = "RATE_LIMIT_API"');
    expect(toml).toContain('name = "RATE_LIMIT_PUBLIC"');
    expect(toml).toContain('name = "RATE_LIMIT_HEALTH_SYSTEM"');
  });
});

describe("validateSecurityHeaders", () => {
  const baseHeaders = {
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "x-xss-protection": "0",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "reporting-endpoints": 'csp-endpoint="/csp-report"',
    "content-security-policy":
      "default-src 'self'; script-src 'nonce-abc123' 'self'; connect-src 'self' https://api.mattbutlerengineering.com https://mattbutlerengineering.com",
  };

  it("returns no errors for valid HTML headers with matching nonce and stripped validators", () => {
    const errors = validateSecurityHeaders(baseHeaders, {
      htmlBody: '<html><script nonce="abc123">ok</script></html>',
      expectNoValidators: true,
      extraConnectSrc: "https://mattbutlerengineering.com",
    });
    expect(errors).toEqual([]);
  });

  it("reports missing security headers, nonce mismatch, lingering validators, and missing connect-src", () => {
    const errors = validateSecurityHeaders(
      {
        ...baseHeaders,
        "x-frame-options": "ALLOWALL",
        etag: '"still-here"',
        "content-security-policy": "default-src 'self'; script-src 'nonce-abc123' 'self'",
      },
      {
        htmlBody: '<html><script nonce="wrong">ok</script></html>',
        expectNoValidators: true,
        extraConnectSrc: "https://mattbutlerengineering.com",
      }
    );
    expect(errors.length).toBeGreaterThanOrEqual(4);
  });
});
