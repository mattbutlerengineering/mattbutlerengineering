import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Agent service image (#12699): DO build logs showed ~93s extracting the production
 * install cache layer. pnpm's content-addressable store sits in the same layer as
 * node_modules, so the layer carries every package twice. Pruning the store in the
 * SAME `RUN` as the install (a later RUN cannot shrink an earlier layer) keeps the
 * frozen dependency graph and the installed modules, and drops the duplicate payload.
 */
const dockerfile = readFileSync(resolve(ROOT, "services/agent/Dockerfile"), "utf8");
// Join line continuations so each RUN is one string.
const runs = dockerfile
  .replace(/\\\n/g, " ")
  .split("\n")
  .filter((l) => l.startsWith("RUN "));

describe("services/agent/Dockerfile install layers", () => {
  const installs = runs.filter((r) => r.includes("pnpm install --frozen-lockfile"));

  it("has a builder and a production install", () => {
    expect(installs).toHaveLength(2);
  });

  it("keeps the frozen lockfile install", () => {
    for (const r of installs) expect(r).toContain("--frozen-lockfile");
  });

  it("removes the pnpm store in the same RUN as each install", () => {
    for (const r of installs) {
      const afterInstall = r.slice(r.indexOf("pnpm install"));
      expect(afterInstall).toMatch(/&&\s*rm -rf "\$\(pnpm store path\)"/);
    }
  });
});
