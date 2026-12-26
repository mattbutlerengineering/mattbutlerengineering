/**
 * Guards parity between production's Prisma 7 migration image
 * (`infrastructure/migrate/Dockerfile`), its local-dev reference script
 * (`infrastructure/migrate/migrate.sh`), the workspace's resolved Prisma
 * version, and the CI migration dry-run steps in `.github/workflows/ci.yml`.
 *
 * Refs #13103.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";
import { discoverPrismaServices } from "../discover-prisma-services.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const DOCKERFILE_PATH = "infrastructure/migrate/Dockerfile";
const MIGRATE_SH_PATH = "infrastructure/migrate/migrate.sh";

function readRepoFile(relPath) {
  return readFileSync(resolve(ROOT, relPath), "utf8");
}

/** Extract the exact resolved `prisma` version from pnpm-lock.yaml's packages map. */
function resolvedPrismaVersionFromLockfile() {
  const lockfile = readRepoFile("pnpm-lock.yaml");
  const versions = [...lockfile.matchAll(/^ {2}prisma@(\d+\.\d+\.\d+):$/gm)].map((m) => m[1]);
  const unique = [...new Set(versions)];
  expect(unique, "expected a single resolved prisma version in pnpm-lock.yaml").toHaveLength(1);
  return unique[0];
}

/** Extract executable lines (stripping blank lines and `# ...` comments, preserving shebang). */
function executableShellLines(script) {
  return script
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line, idx) => line !== "" && (idx === 0 || !line.trimStart().startsWith("#")));
}

/** Decode the inline `/migrate.sh` printf format string from the Dockerfile. */
function extractInlineMigrateScript(dockerfile) {
  const match = dockerfile.match(/^RUN printf '([^']+)' > \/migrate\.sh\b/m);
  expect(match, "expected inline printf > /migrate.sh in Dockerfile").not.toBeNull();
  return match[1].replace(/\\n/g, "\n");
}

describe("infrastructure/migrate Prisma 7 parity (#13103)", () => {
  const dockerfile = readRepoFile(DOCKERFILE_PATH);
  const migrateSh = readRepoFile(MIGRATE_SH_PATH);
  const lockfileVersion = resolvedPrismaVersionFromLockfile();

  it("pins an exact prisma@X.Y.Z version in Dockerfile matching pnpm-lock.yaml", () => {
    const match = dockerfile.match(/^RUN npm install -g prisma@(\S+)\s*$/m);
    expect(match, "expected `RUN npm install -g prisma@<version>` in Dockerfile").not.toBeNull();
    expect(match[1], "Dockerfile must pin an exact semver, not a floating major").toMatch(
      /^\d+\.\d+\.\d+$/
    );
    expect(match[1]).toBe(lockfileVersion);
  });

  it("matches every Prisma service's devDependencies.prisma version declaration", () => {
    const services = discoverPrismaServices();
    expect(services.length).toBeGreaterThanOrEqual(3);
    for (const service of services) {
      const pkg = JSON.parse(readRepoFile(`services/${service}/package.json`));
      const own = pkg.devDependencies?.prisma;
      expect(own, `services/${service}/package.json devDependencies.prisma`).toBeDefined();
      // `catalog:` defers to the single pin in pnpm-workspace.yaml.
      const declared =
        own === "catalog:"
          ? readRepoFile("pnpm-workspace.yaml").match(/^ {2}prisma: "([^"]+)"$/m)?.[1]
          : own;
      expect(declared, "pnpm-workspace.yaml catalog entry for prisma").toBeDefined();
      const base = declared.replace(/^[\^~]/, "");
      expect(base, `services/${service} prisma pin should match lockfile`).toBe(lockfileVersion);
    }
  });

  it("keeps NODE_PATH and non-root USER app in Dockerfile", () => {
    expect(dockerfile).toMatch(/^ENV NODE_PATH=\/usr\/local\/lib\/node_modules$/m);
    expect(dockerfile).toMatch(/^USER app$/m);
  });

  it("keeps migrate.sh executable lines identical to the Dockerfile inline script", () => {
    const inlineLines = executableShellLines(extractInlineMigrateScript(dockerfile));
    const fileLines = executableShellLines(migrateSh);
    expect(fileLines).toEqual(inlineLines);
    expect(fileLines.join("\n")).toContain('cd "/app/services/$SERVICE_NAME"');
    expect(fileLines.join("\n")).toContain("prisma migrate deploy");
    expect(fileLines.join("\n")).not.toContain("--schema");
  });
});

describe("ci.yml migration dry-run executes infrastructure/migrate/Dockerfile (#13103)", () => {
  const ci = loadWorkflow("ci.yml");
  const buildJob = getJob(ci, "build");
  const dryRunSteps = buildJob.steps.filter((s) => /^Dry-run - /.test(s.name ?? ""));

  it("has no prisma@6 install step", () => {
    const allDryRunText = dryRunSteps.map((s) => s.run ?? "").join("\n");
    expect(allDryRunText).not.toMatch(/npm install -g prisma@/);
    expect(allDryRunText).not.toContain("prisma@6");
  });

  it("triggers on migration files and migrate-image/prisma-config inputs", () => {
    const checkStep = getStep(buildJob, "Dry-run - check for migration changes");
    expect(checkStep).not.toBeNull();
    expect(checkStep.run).toContain("services/*/prisma/migrations/");
    expect(checkStep.run).toContain("infrastructure/migrate/");
    expect(checkStep.run).toContain("packages/database/src/prisma-config.ts");
    expect(checkStep.run).toContain("services/*/prisma.config.ts");
  });

  it("creates the dryrun_shadow database before running drift checks", () => {
    const startStep = getStep(buildJob, "Dry-run - start postgres");
    expect(startStep).not.toBeNull();
    expect(startStep.run).toMatch(/createdb\b.*dryrun_shadow/);
  });

  it("builds infrastructure/migrate/Dockerfile", () => {
    const buildImgStep = getStep(buildJob, "Dry-run - build migrate image");
    expect(buildImgStep).not.toBeNull();
    expect(buildImgStep.run).toMatch(/docker build\b.*-f infrastructure\/migrate\/Dockerfile\b/);
  });

  it("runs the built migrate container twice per service without overriding USER to root", () => {
    const applyStep = getStep(buildJob, "Dry-run - apply existing migrations");
    expect(applyStep).not.toBeNull();
    expect(applyStep.run).toContain("docker run");
    expect(applyStep.run).toContain("--network host");
    expect(applyStep.run).toContain("SERVICE_NAME=");
    expect(applyStep.run).toMatch(/for RUN in 1 2;/);
    expect(applyStep.run).not.toMatch(/--user\s+root|-u\s+root|--user\s+0|-u\s+0/);
    for (const service of ["users", "reservations", "agent"]) {
      expect(applyStep.run).toContain(service);
    }
  });

  it("runs Prisma 7 migrate diff fail-closed via check-prisma-migrate-diff.mjs across all services", () => {
    const startStep = getStep(buildJob, "Dry-run - start postgres");
    expect(startStep.run).toMatch(/pg_isready\s+-h\s+127\.0\.0\.1\s+-U\s+dryrun/);

    const applyStep = getStep(buildJob, "Dry-run - apply existing migrations");
    expect(applyStep.run).toContain('0:* | "root" | root:*');

    const diffStep = getStep(buildJob, "Dry-run - validate schema consistency");
    expect(diffStep).not.toBeNull();
    expect(diffStep.env?.SHADOW_DATABASE_URL).toContain("dryrun_shadow");
    expect(diffStep.run).toContain("node scripts/check-prisma-migrate-diff.mjs");
    expect(diffStep.run).toContain('--service "$SERVICE"');
    expect(diffStep.run).toContain("FAILED=1");
    expect(diffStep.run).toContain('exit "$FAILED"');
    expect(diffStep.run).not.toContain("--to-schema-datamodel");
    expect(diffStep.run).not.toContain("--shadow-database-url");
    expect(diffStep.run).not.toContain("|| true");
    expect(diffStep.run).not.toContain("::warning::");
  });
});
