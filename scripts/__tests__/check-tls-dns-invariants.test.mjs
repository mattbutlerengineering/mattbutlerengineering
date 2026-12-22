import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  API_HOSTNAME,
  EXPECTED_API_CNAME_SUFFIX,
  MIN_CERT_DAYS_REMAINING,
  RESOLVE_HOSTNAMES,
  TLS_DOMAINS,
  daysRemaining,
  evaluateApiCname,
  evaluateHostResolution,
  evaluateTlsCert,
  runTlsDnsInvariants,
} from "../check-tls-dns-invariants.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = new Date("2026-12-22T12:00:00Z");

const isoInDays = (days) => new Date(NOW.getTime() + days * 86_400_000).toUTCString();

function makePassingDeps(overrides = {}) {
  return {
    fetchPeerCert: async () => ({
      valid_from: isoInDays(-30),
      valid_to: isoInDays(60),
    }),
    resolveCname: async () => ["mattbutlerengineering-api-abcde.ondigitalocean.app"],
    resolveAddresses: async () => [{ address: "104.21.1.1", family: 4 }],
    ...overrides,
  };
}

describe("daysRemaining", () => {
  it("computes fractional days remaining from a TLS valid_to string", () => {
    expect(daysRemaining(isoInDays(14.5), NOW)).toBeCloseTo(14.5, 4);
  });

  it("returns negative values for expired timestamps", () => {
    expect(daysRemaining(isoInDays(-3), NOW)).toBeCloseTo(-3, 4);
  });

  it("returns null for unparseable timestamps", () => {
    expect(daysRemaining("not-a-date", NOW)).toBeNull();
    expect(daysRemaining("", NOW)).toBeNull();
    expect(daysRemaining(undefined, NOW)).toBeNull();
  });
});

describe("evaluateTlsCert", () => {
  it("passes when more than 14 days remain", () => {
    const result = evaluateTlsCert(
      "mattbutlerengineering.com",
      { valid_from: isoInDays(-30), valid_to: isoInDays(45) },
      { now: NOW }
    );
    expect(result.ok).toBe(true);
    expect(result.check).toBe("tls");
    expect(result.target).toBe("mattbutlerengineering.com");
    expect(result.daysRemaining).toBeCloseTo(45, 1);
  });

  it("fails when certificate expires within 14 days (including exact boundary)", () => {
    const expiringSoon = evaluateTlsCert(
      "api.mattbutlerengineering.com",
      { valid_from: isoInDays(-80), valid_to: isoInDays(10) },
      { now: NOW }
    );
    expect(expiringSoon.ok).toBe(false);
    expect(expiringSoon.daysRemaining).toBeCloseTo(10, 1);
    expect(expiringSoon.reason).toMatch(/expires in 10\.0 days/i);

    const exactBoundary = evaluateTlsCert(
      "eat-sheet.com",
      { valid_from: isoInDays(-76), valid_to: isoInDays(MIN_CERT_DAYS_REMAINING) },
      { now: NOW }
    );
    expect(exactBoundary.ok).toBe(false);
    expect(exactBoundary.reason).toMatch(/minimum > 14 days/i);
  });

  it("fails when certificate is expired", () => {
    const result = evaluateTlsCert(
      "eat-sheet.com",
      { valid_from: isoInDays(-95), valid_to: isoInDays(-2) },
      { now: NOW }
    );
    expect(result.ok).toBe(false);
    expect(result.daysRemaining).toBeCloseTo(-2, 1);
    expect(result.reason).toMatch(/expired/i);
  });

  it("fails when certificate is not yet valid", () => {
    const result = evaluateTlsCert(
      "mattbutlerengineering.com",
      { valid_from: isoInDays(2), valid_to: isoInDays(90) },
      { now: NOW }
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/not yet valid/i);
  });

  it("fails when peer certificate or valid_to is missing or invalid", () => {
    expect(evaluateTlsCert("mattbutlerengineering.com", null, { now: NOW }).ok).toBe(false);
    expect(evaluateTlsCert("mattbutlerengineering.com", {}, { now: NOW }).ok).toBe(false);
    expect(
      evaluateTlsCert("mattbutlerengineering.com", { valid_to: "bogus" }, { now: NOW }).ok
    ).toBe(false);
  });
});

describe("evaluateApiCname", () => {
  it("passes for a DigitalOcean App Platform CNAME", () => {
    const result = evaluateApiCname(API_HOSTNAME, [
      "mattbutlerengineering-api-abcde.ondigitalocean.app",
    ]);
    expect(result.ok).toBe(true);
    expect(result.check).toBe("dns-cname");
    expect(result.target).toBe(API_HOSTNAME);
  });

  it("normalizes trailing dots and uppercase hostnames", () => {
    const result = evaluateApiCname(API_HOSTNAME, [
      "MATTBUTLERENGINEERING-API-ABCDE.ONDIGITALOCEAN.APP.",
    ]);
    expect(result.ok).toBe(true);
    expect(result.cnames).toEqual(["mattbutlerengineering-api-abcde.ondigitalocean.app"]);
  });

  it("fails when CNAME points to a non-DigitalOcean host or spoofed suffix", () => {
    const wrong = evaluateApiCname(API_HOSTNAME, ["proxy.cloudflare.net"]);
    expect(wrong.ok).toBe(false);
    expect(wrong.reason).toContain(EXPECTED_API_CNAME_SUFFIX);
    expect(wrong.reason).toMatch(/proxied: false/i);

    const spoofed = evaluateApiCname(API_HOSTNAME, ["evilondigitalocean.app"]);
    expect(spoofed.ok).toBe(false);

    const bare = evaluateApiCname(API_HOSTNAME, ["ondigitalocean.app"]);
    expect(bare.ok).toBe(false);
  });

  it("fails when any returned CNAME is not a DigitalOcean target", () => {
    const result = evaluateApiCname(API_HOSTNAME, [
      "mattbutlerengineering-api-abcde.ondigitalocean.app",
      "unexpected.example.com",
    ]);
    expect(result.ok).toBe(false);
  });

  it("fails when no CNAME records are returned (proxied/flattened)", () => {
    const result = evaluateApiCname(API_HOSTNAME, []);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no CNAME record/i);
  });
});

describe("evaluateHostResolution", () => {
  it("passes when one or more addresses resolve", () => {
    const result = evaluateHostResolution("mattbutlerengineering.com", [
      { address: "104.21.1.1", family: 4 },
    ]);
    expect(result.ok).toBe(true);
    expect(result.check).toBe("dns-resolve");
    expect(result.addresses).toEqual(["104.21.1.1"]);
  });

  it("fails when no addresses resolve", () => {
    const result = evaluateHostResolution("www.mattbutlerengineering.com", []);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no DNS addresses/i);
  });
});

describe("runTlsDnsInvariants", () => {
  it("checks all required production domains, API CNAME, and apex/www resolution", async () => {
    const seenCerts = [];
    const seenCnames = [];
    const seenLookups = [];

    const result = await runTlsDnsInvariants({
      now: NOW,
      deps: makePassingDeps({
        fetchPeerCert: async (host) => {
          seenCerts.push(host);
          return { valid_from: isoInDays(-30), valid_to: isoInDays(60) };
        },
        resolveCname: async (host) => {
          seenCnames.push(host);
          return ["mattbutlerengineering-api-abcde.ondigitalocean.app"];
        },
        resolveAddresses: async (host) => {
          seenLookups.push(host);
          return [{ address: "104.21.1.1", family: 4 }];
        },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
    expect(seenCerts).toEqual([...TLS_DOMAINS]);
    expect(TLS_DOMAINS).toEqual([
      "mattbutlerengineering.com",
      "api.mattbutlerengineering.com",
      "eat-sheet.com",
    ]);
    expect(seenCnames).toEqual([API_HOSTNAME]);
    expect(seenLookups).toEqual([...RESOLVE_HOSTNAMES]);
    expect(RESOLVE_HOSTNAMES).toEqual([
      "mattbutlerengineering.com",
      "www.mattbutlerengineering.com",
    ]);
  });

  it("reports all failures without throwing when TLS or DNS lookups fail", async () => {
    const enodata = Object.assign(new Error("queryCname ENODATA api.mattbutlerengineering.com"), {
      code: "ENODATA",
    });

    const result = await runTlsDnsInvariants({
      now: NOW,
      deps: makePassingDeps({
        fetchPeerCert: async (host) => {
          if (host === "eat-sheet.com") {
            return { valid_from: isoInDays(-85), valid_to: isoInDays(5) };
          }
          if (host === "api.mattbutlerengineering.com") {
            throw new Error("TLS handshake timed out");
          }
          return { valid_from: isoInDays(-30), valid_to: isoInDays(60) };
        },
        resolveCname: async () => {
          throw enodata;
        },
        resolveAddresses: async (host) => {
          if (host === "www.mattbutlerengineering.com") {
            throw new Error("ENOTFOUND www.mattbutlerengineering.com");
          }
          return [{ address: "104.21.1.1", family: 4 }];
        },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.failures).toHaveLength(4);
    expect(result.failures.map((f) => `${f.check}:${f.target}`)).toEqual([
      "tls:api.mattbutlerengineering.com",
      "tls:eat-sheet.com",
      "dns-cname:api.mattbutlerengineering.com",
      "dns-resolve:www.mattbutlerengineering.com",
    ]);
    expect(result.failures[2].reason).toMatch(/proxied/i);
  });
});

describe("synthetic-monitoring.yml tls-dns-invariants wiring", () => {
  const workflow = readFileSync(
    resolve(ROOT, ".github/workflows/synthetic-monitoring.yml"),
    "utf8"
  );

  it("checks out and runs check-tls-dns-invariants.mjs alongside file-issue-cli.mjs", () => {
    expect(workflow).toContain("tls-dns-invariants:");
    expect(workflow).toMatch(/sparse-checkout:[\s\S]*scripts\/check-tls-dns-invariants\.mjs/);
    expect(workflow).toContain("node scripts/check-tls-dns-invariants.mjs");
    expect(workflow).toContain("synthetic-monitoring-tls-dns-invariants");
  });

  it("scopes auto-close to TLS & DNS Invariant Alert bodies", () => {
    const job = workflow.split("  tls-dns-invariants:")[1];
    expect(job).toBeDefined();
    expect(job).toContain('contains("## TLS & DNS Invariant Alert")');
    expect(job).toContain("gh issue close");
    expect(job).not.toMatch(/^\s*gh issue create/m);
  });
});
