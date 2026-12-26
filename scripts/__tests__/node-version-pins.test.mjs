import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const NVMRC = readFileSync(resolve(ROOT, ".nvmrc"), "utf8").trim();
const MAJOR = Number(NVMRC);

function read(rel) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

describe("Node version pins track .nvmrc (#13984)", () => {
  it(".nvmrc declares a supported Node major", () => {
    expect(Number.isInteger(MAJOR)).toBe(true);
    expect(MAJOR).toBeGreaterThanOrEqual(22);
  });

  it("package.json engines.node matches .nvmrc", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.engines?.node).toBe(`>=${MAJOR}`);
  });

  it("Dockerfiles use the same Node major as .nvmrc", () => {
    const dockerfiles = [
      "services/users/Dockerfile",
      "services/agent/Dockerfile",
      "services/reservations/Dockerfile",
      "infrastructure/docker/node.Dockerfile",
      "infrastructure/migrate/Dockerfile",
    ];
    for (const file of dockerfiles) {
      const content = read(file);
      const fromLines = content.split("\n").filter((l) => /^FROM\s+node:/.test(l));
      expect(fromLines.length, `${file} has a node FROM`).toBeGreaterThan(0);
      for (const line of fromLines) {
        expect(line, `${file}: ${line}`).toContain(`node:${MAJOR}-alpine@sha256:`);
      }
      // Node 25+ does not bundle Corepack; Dockerfiles must not rely on it.
      expect(content, `${file} must not use corepack`).not.toMatch(/\bcorepack\b/);
    }
  });

  it("GitHub workflows do not pin Node 20 or 22", () => {
    const dir = resolve(ROOT, ".github/workflows");
    const files = readdirSync(dir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
    const offenders = [];
    for (const file of files) {
      const content = read(`.github/workflows/${file}`);
      // Hard-coded numeric node-version pins to 20 or 22 (not node-version-file, not matrix expressions).
      const matches = content.match(/^\s*node-version:\s*["']?(20|22)["']?\s*$/gm);
      if (matches) offenders.push({ file, matches: matches.map((m) => m.trim()) });
      // Matrix literal [20] / [22]
      const matrix = content.match(/node-version:\s*\[\s*(20|22)\s*\]/g);
      if (matrix) offenders.push({ file, matches: matrix });
    }
    expect(offenders).toEqual([]);
  });

  it("ci.yml test matrix uses the .nvmrc major", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toMatch(new RegExp(`node-version:\\s*\\[\\s*${MAJOR}\\s*\\]`));
    expect(ci).not.toMatch(/node-version:\s*\[\s*(20|22)\s*\]/);
  });
});
