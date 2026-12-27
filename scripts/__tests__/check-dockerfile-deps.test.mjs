import { describe, test, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { checkService, findDockerfileDepsFindings } from "../check-dockerfile-deps.js";

const GOOD = [
  "FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS prepare",
  "ARG TURBO_VERSION=2.11.13",
  "RUN sha256sum -c /tmp/turbo.sha256",
  "COPY . .",
  "RUN turbo prune @mbe/users-service --docker",
  "FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder",
  "COPY --from=prepare /app/out/json/ ./",
  "RUN pnpm install --frozen-lockfile --ignore-scripts && \\",
  '    rm -rf "$(pnpm store path)"',
  "COPY --from=prepare /app/out/full/ ./",
  "RUN pnpm turbo run build --filter=@mbe/users-service...",
  "FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runner",
  "COPY --from=prepare /app/out/json/ ./",
  "RUN pnpm install --frozen-lockfile --prod --ignore-scripts && \\",
  '    rm -rf "$(pnpm store path)"',
  "COPY --from=builder /artifacts/ ./",
  "USER app",
].join("\n");

const TURBO_JSON = {
  futureFlags: { pruneIncludesGlobalFiles: true },
  globalDependencies: ["patches/**"],
};

describe("check-dockerfile-deps (turbo prune layout)", () => {
  let root;

  const write = (rel, content) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  };

  const errorsFor = (dockerfile) => {
    write("services/users/Dockerfile", dockerfile);
    return checkService("users", root).errors.join("\n");
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "dockerfile-deps-"));
    write("package.json", {
      devDependencies: { turbo: "^2.11.13" },
    });
    write("pnpm-workspace.yaml", 'patchedDependencies:\n  "a@1.0.0": "patches/a.patch"\n');
    write("turbo.json", TURBO_JSON);
    write("services/users/package.json", { name: "@mbe/users-service" });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("is skipped when the service has no Dockerfile", () => {
    const result = checkService("users", root);
    expect(result.skipped).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("passes the turbo prune layout", () => {
    expect(errorsFor(GOOD)).toBe("");
  });

  test("flags pruning a package other than the service", () => {
    expect(
      errorsFor(GOOD.replace("turbo prune @mbe/users-service", "turbo prune @mbe/users"))
    ).toMatch(/turbo prune @mbe\/users-service --docker/);
  });

  test("flags a TURBO_VERSION that drifted from root devDependencies.turbo", () => {
    expect(errorsFor(GOOD.replace("TURBO_VERSION=2.11.13", "TURBO_VERSION=2.11.5"))).toMatch(
      /TURBO_VERSION/
    );
  });

  test("flags an unverified turbo download", () => {
    expect(errorsFor(GOOD.replace("sha256sum -c", "true"))).toMatch(/sha256sum -c/);
  });

  test("flags a hand-maintained COPY from the build context", () => {
    const dockerfile = GOOD.replace(
      "COPY --from=builder /artifacts/ ./",
      "COPY packages/types/package.json ./packages/types/"
    );
    expect(errorsFor(dockerfile)).toMatch(/runner.*COPY packages\/types/);
  });

  test("flags an install that does not copy the pruned manifests first", () => {
    const dockerfile = GOOD.replace("COPY --from=prepare /app/out/json/ ./\n", "");
    expect(errorsFor(dockerfile)).toMatch(/builder.*out\/json/);
  });

  test("flags an install that keeps the pnpm store", () => {
    const dockerfile = GOOD.replace('    rm -rf "$(pnpm store path)"', "    true");
    expect(errorsFor(dockerfile)).toMatch(/builder.*pnpm store/);
  });

  test("flags an install without a frozen lockfile", () => {
    expect(errorsFor(GOOD.replace("--frozen-lockfile --prod", "--prod"))).toMatch(
      /runner.*--frozen-lockfile/
    );
  });

  test("flags a runner that installs dev dependencies", () => {
    expect(errorsFor(GOOD.replace(" --prod", ""))).toMatch(/runner.*--prod/);
  });

  test("flags a build that skips the service's workspace dependencies", () => {
    expect(errorsFor(GOOD.replace("users-service...", "users-service"))).toMatch(
      /--filter=@mbe\/users-service\.\.\./
    );
  });

  test("flags patches that would be missing from the pruned output", () => {
    write("turbo.json", { ...TURBO_JSON, futureFlags: {} });
    expect(errorsFor(GOOD)).toMatch(/pruneIncludesGlobalFiles/);
    write("turbo.json", { ...TURBO_JSON, globalDependencies: [] });
    expect(errorsFor(GOOD)).toMatch(/patches\/\*\*/);
  });

  test("aggregates findings across services", () => {
    write(
      "services/users/Dockerfile",
      "FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33\n"
    );
    const { results, findings } = findDockerfileDepsFindings(root, ["users", "agent"]);
    expect(results[1].skipped).toBe(true);
    expect(findings.every((f) => f.service === "users")).toBe(true);
    expect(findings.length).toBeGreaterThan(0);
  });

  test("the repository's own service Dockerfiles pass", () => {
    expect(findDockerfileDepsFindings().findings).toEqual([]);
  });
});
