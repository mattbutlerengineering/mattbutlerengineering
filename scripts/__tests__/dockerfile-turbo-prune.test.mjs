import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

/**
 * ADR-080: the standalone turbo binary each service image downloads is pinned
 * by version and by the checksum GitHub published for that release. Bumping
 * root devDependencies.turbo fails here until both are updated together; take
 * the new values from the release's SHA256SUMS asset.
 */
const PINNED = {
  version: "2.11.17",
  x86_64: "d2697a6ef5786ed504a062d88f50f64c3b53e700b4fe11319ce10d30fc682899",
  aarch64: "606b5ae64c2ea41c1eec18135a773693ee111c3d428ed94532936a5eb31bd5a5",
};

describe("service Dockerfiles: turbo prune layout", () => {
  it("pins the version that root devDependencies.turbo declares", () => {
    const { devDependencies } = JSON.parse(read("package.json"));
    expect(devDependencies.turbo.replace(/^[\^~]/, "")).toBe(PINNED.version);
  });

  describe.each(["agent", "reservations", "users"])("services/%s/Dockerfile", (service) => {
    const dockerfile = read(`services/${service}/Dockerfile`);
    const stages = dockerfile.split(/^(?=FROM )/m).filter((s) => s.startsWith("FROM "));
    const alias = (stage) => /^FROM \S+ AS (\S+)/.exec(stage)?.[1];

    it("has prepare, builder and runner stages on digest-pinned bases", () => {
      expect(stages.map(alias)).toEqual(["prepare", "builder", "runner"]);
      for (const stage of stages) expect(stage).toMatch(/^FROM \S+@sha256:[0-9a-f]{64} /);
    });

    it("downloads the pinned turbo release and verifies its published checksum", () => {
      const prepare = stages[0];
      expect(prepare).toContain(`ARG TURBO_VERSION=${PINNED.version}\n`);
      expect(prepare).toContain(PINNED.x86_64);
      expect(prepare).toContain(PINNED.aarch64);
      expect(prepare.indexOf("sha256sum -c")).toBeGreaterThan(prepare.indexOf("wget "));
      expect(prepare.indexOf("tar -xzf")).toBeGreaterThan(prepare.indexOf("sha256sum -c"));
    });

    it("runs as non-root USER app and ships no turbo binary download", () => {
      const runner = stages[2];
      expect(runner).toMatch(/^USER app$/m);
      expect(runner).not.toContain("wget ");
    });

    it("carries only dist output (and the generated Prisma client) out of the builder", () => {
      expect(stages[2].match(/^COPY --from=builder .*$/gm)).toEqual([
        "COPY --from=builder /artifacts/ ./",
      ]);
      expect(stages[1]).toContain("src/generated/prisma/.");
    });
  });
});
