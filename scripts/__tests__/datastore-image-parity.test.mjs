/**
 * Every Postgres and Redis container in CI, e2e, backup verification and local
 * compose runs one digest-pinned image (#13994). Postgres follows production
 * (17.6 on Supabase, #13993); a bump must change every reference together.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKFLOW_DIR = ".github/workflows";
const COMPOSE_PATH = "infrastructure/docker-compose.yml";

const PINNED = {
  postgres: /^postgres:17-alpine@sha256:[0-9a-f]{64}$/,
  redis: /^redis:8-alpine@sha256:[0-9a-f]{64}$/,
};

/** Image refs on any non-comment line: `image:` keys and `docker pull/run` args. */
function imageRefs(path) {
  return readFileSync(join(ROOT, path), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .flatMap((line) => line.match(/(?<![\w/.-])(postgres|redis):\d{1,2}(?!\d)[\w.@:-]*/g) ?? [])
    .map((ref) => ({ path, ref }));
}

const workflowPaths = readdirSync(join(ROOT, WORKFLOW_DIR))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `${WORKFLOW_DIR}/${name}`);

const refs = [...workflowPaths, COMPOSE_PATH].flatMap(imageRefs);

/** `services.<name>.image` across workflow jobs and compose, as parsed YAML. */
function declaredImages(path) {
  const doc = loadYaml(readFileSync(join(ROOT, path), "utf8"));
  const serviceMaps = doc.jobs
    ? Object.values(doc.jobs).map((job) => job.services)
    : [doc.services];
  return serviceMaps.flatMap((services) =>
    Object.entries(services ?? {})
      .filter(([name]) => name in PINNED)
      .map(([name, service]) => ({ path, name, ref: service.image }))
  );
}

describe("datastore image parity", () => {
  it.each(Object.keys(PINNED))("uses one digest-pinned %s image everywhere", (name) => {
    const found = refs.filter(({ ref }) => ref.startsWith(`${name}:`));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ ref }) => !PINNED[name].test(ref))).toEqual([]);
    expect([...new Set(found.map(({ ref }) => ref))]).toHaveLength(1);
  });

  it("pins every postgres and redis service container, whatever it is spelled as", () => {
    const declared = [...workflowPaths, COMPOSE_PATH].flatMap(declaredImages);
    expect(declared.map(({ path }) => path)).toEqual(
      expect.arrayContaining([
        `${WORKFLOW_DIR}/backup-verify.yml`,
        `${WORKFLOW_DIR}/ci.yml`,
        `${WORKFLOW_DIR}/e2e.yml`,
        COMPOSE_PATH,
      ])
    );
    expect(declared.filter(({ name, ref }) => !PINNED[name].test(ref))).toEqual([]);
  });

  it("tells developers how to recreate the local Postgres volume after a major bump", () => {
    const readme = readFileSync(join(ROOT, "infrastructure/README.md"), "utf8");
    expect(readme).toContain("docker compose down --volumes");
  });
});
