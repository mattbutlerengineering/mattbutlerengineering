/**
 * Guard for #12067: every static-site app's `public/_headers` carries the
 * baseline response headers on its catch-all (`/*`) block. Existing gaps are
 * tolerated only via the ratchet allowlist (ADR-066).
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHeadersFile, applyAllowlist } from "../check-security-headers.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-security-headers.mjs");

const COMPLETE = `/*
  Content-Security-Policy: default-src 'self'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

const NO_REFERRER = COMPLETE.replace("  Referrer-Policy: strict-origin-when-cross-origin\n", "");
const CSP_NO_FRAME_ANCESTORS = COMPLETE.replace("; frame-ancestors 'none'", "");
const ONLY_ASSETS = `/assets/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`;
const LOWERCASE = COMPLETE.toLowerCase();

const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture(sites, allowlist) {
  const root = mkdtempSync(join(tmpdir(), "sec-headers-"));
  dirs.push(root);
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const [app, text] of Object.entries(sites)) {
    mkdirSync(join(root, "apps", app, "public"), { recursive: true });
    writeFileSync(join(root, "apps", app, "public", "_headers"), text);
  }
  if (allowlist) {
    writeFileSync(
      join(root, "scripts", "security-headers-allowlist.json"),
      JSON.stringify(allowlist)
    );
  }
  return root;
}

function run(root) {
  try {
    const stdout = execFileSync("node", [SCRIPT, "--root", root], {
      encoding: "utf-8",
      stdio: "pipe",
    });
    return { code: 0, out: stdout };
  } catch (error) {
    return { code: error.status, out: `${error.stdout}${error.stderr}` };
  }
}

describe("checkHeadersFile", () => {
  it("passes a complete headers file", () => {
    expect(checkHeadersFile("a/_headers", COMPLETE)).toEqual([]);
  });

  it("flags a missing header by file and header name", () => {
    expect(checkHeadersFile("a/_headers", NO_REFERRER)).toEqual([
      expect.objectContaining({
        rule: "missing-header",
        file: "a/_headers",
        identifier: "Referrer-Policy",
      }),
    ]);
  });

  it("requires frame-ancestors inside the Content-Security-Policy", () => {
    expect(checkHeadersFile("a/_headers", CSP_NO_FRAME_ANCESTORS)).toEqual([
      expect.objectContaining({ identifier: "Content-Security-Policy" }),
    ]);
  });

  it("does not count headers set only on a narrower path", () => {
    expect(checkHeadersFile("a/_headers", ONLY_ASSETS).map((f) => f.identifier)).toEqual([
      "Content-Security-Policy",
      "X-Content-Type-Options",
      "Referrer-Policy",
    ]);
  });

  it("matches header names case-insensitively", () => {
    expect(checkHeadersFile("a/_headers", LOWERCASE)).toEqual([]);
  });
});

describe("applyAllowlist", () => {
  const finding = {
    rule: "missing-header",
    file: "a/_headers",
    identifier: "Referrer-Policy",
    message: "m",
  };

  it("tolerates an allowlisted gap", () => {
    const allow = { "missing-header": { "a/_headers": ["Referrer-Policy"] } };
    expect(applyAllowlist([finding], allow)).toEqual({ newViolations: [], staleEntries: [] });
  });

  it("reports an entry for a gap that no longer exists", () => {
    const allow = { "missing-header": { "a/_headers": ["Referrer-Policy"] } };
    expect(applyAllowlist([], allow).staleEntries).toHaveLength(1);
  });
});

describe("CLI", () => {
  it("exits 0 when every site is complete", () => {
    expect(run(fixture({ one: COMPLETE, two: COMPLETE })).code).toBe(0);
  });

  it("exits 1 naming file and header for a gap not on the allowlist", () => {
    const { code, out } = run(fixture({ one: COMPLETE, two: NO_REFERRER }));
    expect(code).toBe(1);
    expect(out).toContain("apps/two/public/_headers");
    expect(out).toContain("Referrer-Policy");
  });

  it("exits 0 when the gap is allowlisted", () => {
    const root = fixture(
      { two: NO_REFERRER },
      { _comment: "x", "missing-header": { "apps/two/public/_headers": ["Referrer-Policy"] } }
    );
    expect(run(root).code).toBe(0);
  });

  it("exits 1 for an allowlist entry that is now satisfied", () => {
    const root = fixture(
      { one: COMPLETE },
      { "missing-header": { "apps/one/public/_headers": ["Referrer-Policy"] } }
    );
    const { code, out } = run(root);
    expect(code).toBe(1);
    expect(out).toContain("no longer matches");
  });
});

describe("real tree", () => {
  it("passes with the committed allowlist", () => {
    expect(run(join(dirname(SCRIPT), "..")).code).toBe(0);
  });
});
