import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const NVMRC = readFileSync(resolve(ROOT, ".nvmrc"), "utf8").trim();
const MAJOR = Number(NVMRC);

function read(rel) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

/** Every workflow and composite-action YAML file, as repo-relative paths. */
function githubYamlFiles() {
  return [".github/workflows", ".github/actions"].flatMap((dir) =>
    readdirSync(resolve(ROOT, dir), { recursive: true })
      .filter((f) => /\.ya?ml$/.test(f))
      .map((f) => `${dir}/${f}`)
  );
}

/**
 * Literal `node-version` values anywhere in a parsed YAML document (step inputs,
 * matrices, action input defaults) whose major differs from .nvmrc.
 * Expressions and the empty string are not literals.
 */
function offMajorPins(node) {
  if (node === null || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) => {
    if (key !== "node-version") return offMajorPins(value);
    // An action input is declared as a mapping; its literal is `default`.
    const declared = value?.constructor === Object ? value.default : value;
    return [declared ?? []]
      .flat()
      .map(String)
      .filter((v) => v !== "" && !v.includes("${{"))
      .filter((v) => Number(v.split(".")[0]) !== MAJOR);
  });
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

  it("finds literal node-version pins with another major", () => {
    const doc = load(`
      inputs:
        node-version: { default: "20" }
      matrix:
        node-version: [24, ${MAJOR}]
      steps:
        - with: { node-version: "22.12" }
        - with: { node-version: "lts/*" }
        - with: { node-version: "${MAJOR}.1" }
        - with: { node-version: "\${{ matrix.node-version }}" }
    `);
    expect(offMajorPins(doc)).toEqual(["20", "24", "22.12", "lts/*"]);
  });

  it("workflows and composite actions pin no other Node major", () => {
    const files = githubYamlFiles();
    expect(files).toContain(".github/actions/setup-workspace/action.yml");
    const offenders = files.flatMap((file) =>
      offMajorPins(load(read(file))).map((pin) => `${file}: ${pin}`)
    );
    expect(offenders).toEqual([]);
  });

  it("jobs check out the repo before any step reads node-version-file", () => {
    const offenders = githubYamlFiles()
      .filter((file) => file.startsWith(".github/workflows/"))
      .flatMap((file) =>
        Object.entries(load(read(file)).jobs ?? {}).flatMap(([job, { steps = [] }]) => {
          const checkout = steps.findIndex((s) => s.uses?.startsWith("actions/checkout@"));
          return steps
            .filter((s, i) => s.with?.["node-version-file"] && (checkout < 0 || checkout > i))
            .map(() => `${file}: ${job}`);
        })
      );
    expect(offenders).toEqual([]);
  });

  it("ci.yml test matrix uses the .nvmrc major", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toMatch(new RegExp(`node-version:\\s*\\[\\s*${MAJOR}\\s*\\]`));
    expect(ci).not.toMatch(/node-version:\s*\[\s*(20|22)\s*\]/);
  });
});
