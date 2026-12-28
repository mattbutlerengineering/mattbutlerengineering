import { describe, expect, it } from "vitest";
import {
  lockfilePackageVersions,
  liveGhsaIds,
  staleIgnoreEntries,
} from "../check-stale-audit-ignores.mjs";

/**
 * #<pending>: `pnpm-workspace.yaml`'s `audit.ignore` list drifts from its
 * source — the npm registry's advisory data — whenever GitHub withdraws an
 * advisory or an override/catalog bump moves the installed version past the
 * patch. Three entries had already gone stale this way (GHSA-mrhx-c7xc-m3w5
 * is actually zod, patched at the catalog's pinned 4.6.6; GHSA-gcqx-w48m-w2h4
 * and GHSA-fc5q-39xc-vjpf were both withdrawn). These pure functions are the
 * part `scripts/check-stale-audit-ignores.mjs`'s CLI wraps with a live
 * `fetch` to the npm registry's bulk-advisories endpoint — no network here.
 */
describe("lockfilePackageVersions", () => {
  it("maps each locked package name to the set of versions pnpm resolved", () => {
    const lockfileYaml = `
packages:
  zod@4.6.6: {}
  picomatch@4.0.5: {}
  picomatch@2.3.1: {}
`;
    const map = lockfilePackageVersions(lockfileYaml);
    expect([...map.zod]).toEqual(["4.6.6"]);
    expect([...map.picomatch].sort()).toEqual(["2.3.1", "4.0.5"]);
  });

  it("strips a peer-dependency suffix before splitting name from version, even when the peer has its own scoped @", () => {
    const lockfileYaml = `
packages:
  "@ai-sdk/anthropic@4.0.115(zod@4.6.7)": {}
`;
    const map = lockfilePackageVersions(lockfileYaml);
    expect([...map["@ai-sdk/anthropic"]]).toEqual(["4.0.115"]);
  });
});

describe("liveGhsaIds", () => {
  it("extracts the GHSA id from each advisory's url", () => {
    const bulkResponse = {
      picomatch: [
        { url: "https://github.com/advisories/GHSA-3v7f-55p6-f55p" },
        { url: "https://github.com/advisories/GHSA-c2c7-rcm5-vvqj" },
      ],
      zod: [],
    };
    expect(liveGhsaIds(bulkResponse)).toEqual(
      new Set(["GHSA-3v7f-55p6-f55p", "GHSA-c2c7-rcm5-vvqj"])
    );
  });

  it("returns an empty set for an empty response", () => {
    expect(liveGhsaIds({})).toEqual(new Set());
  });
});

describe("staleIgnoreEntries", () => {
  it("keeps an ignore entry that still matches a live advisory", () => {
    const bulkResponse = {
      picomatch: [{ url: "https://github.com/advisories/GHSA-3v7f-55p6-f55p" }],
    };
    expect(staleIgnoreEntries(["GHSA-3v7f-55p6-f55p"], bulkResponse)).toEqual([]);
  });

  it("flags an ignore entry with no matching advisory anywhere in the response", () => {
    const bulkResponse = {
      picomatch: [{ url: "https://github.com/advisories/GHSA-3v7f-55p6-f55p" }],
    };
    expect(
      staleIgnoreEntries(["GHSA-3v7f-55p6-f55p", "GHSA-gcqx-w48m-w2h4"], bulkResponse)
    ).toEqual(["GHSA-gcqx-w48m-w2h4"]);
  });

  it("flags every ignore entry against an empty response", () => {
    expect(staleIgnoreEntries(["GHSA-mrhx-c7xc-m3w5", "GHSA-fc5q-39xc-vjpf"], {})).toEqual([
      "GHSA-mrhx-c7xc-m3w5",
      "GHSA-fc5q-39xc-vjpf",
    ]);
  });
});
