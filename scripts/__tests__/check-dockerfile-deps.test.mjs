import { describe, test, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function writePackage(root, dirName, pkg) {
  const dir = path.join(root, "packages", dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
}

function writeService(root, name, { pkg, dockerfile }) {
  const dir = path.join(root, "services", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
  if (dockerfile !== undefined) {
    fs.writeFileSync(path.join(dir, "Dockerfile"), dockerfile);
  }
}

function writeRootPkg(root, pkg) {
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
}

describe("check-dockerfile-deps", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dockerfile-deps-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("checkService", () => {
    test("is skipped when the service has no Dockerfile", async () => {
      writeService(tmpDir, "users", { pkg: { dependencies: {} } });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.skipped).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test("reports no errors when all @mbe/* deps are COPYed", async () => {
      writeService(tmpDir, "users", {
        pkg: { dependencies: { "@mbe/types": "workspace:*" } },
        dockerfile: [
          "COPY packages/types/package.json ./packages/types/package.json",
          "COPY packages/types ./packages/types",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.skipped).toBe(false);
      expect(result.errors).toHaveLength(0);
    });

    test("reports an error when a @mbe/* dep is missing its COPY step", async () => {
      writeService(tmpDir, "users", {
        pkg: { dependencies: { "@mbe/types": "workspace:*" } },
        dockerfile: "FROM node:22\n",
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0]).toContain("@mbe/types");
    });

    test("ignores @mbe/config as a build-time-only dependency", async () => {
      writeService(tmpDir, "users", {
        pkg: { dependencies: { "@mbe/config": "workspace:*" } },
        dockerfile: "FROM node:22\n",
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.errors).toHaveLength(0);
    });

    test("checks full transitive workspace dependency closure including non-@mbe packages", async () => {
      writePackage(tmpDir, "catalog", {
        name: "@mbe/catalog",
        dependencies: { "@mattbutlerengineering/rialto": "workspace:*" },
      });
      writePackage(tmpDir, "rialto", {
        name: "@mattbutlerengineering/rialto",
        dependencies: { "@mbe/nested": "workspace:*" },
      });
      writePackage(tmpDir, "nested", {
        name: "@mbe/nested",
        dependencies: {},
      });
      writeService(tmpDir, "agent", {
        pkg: { dependencies: { "@mbe/catalog": "workspace:*" } },
        dockerfile: [
          "FROM node:22 AS builder",
          "COPY packages/catalog/package.json ./packages/catalog/",
          "COPY packages/catalog/src ./packages/catalog/src",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("agent", tmpDir);

      expect(result.errors.some((e) => e.includes("@mattbutlerengineering/rialto"))).toBe(true);
      expect(result.errors.some((e) => e.includes("@mbe/nested"))).toBe(true);
      expect(result.errors.some((e) => e.includes("@mbe/catalog"))).toBe(false);
    });

    test("reports no error when full transitive workspace closure is COPYed", async () => {
      writePackage(tmpDir, "catalog", {
        name: "@mbe/catalog",
        dependencies: { "@mattbutlerengineering/rialto": "workspace:*" },
      });
      writePackage(tmpDir, "rialto", {
        name: "@mattbutlerengineering/rialto",
        dependencies: {},
      });
      writeService(tmpDir, "agent", {
        pkg: { dependencies: { "@mbe/catalog": "workspace:*" } },
        dockerfile: [
          "FROM node:22 AS builder",
          "COPY packages/catalog/package.json ./packages/catalog/",
          "COPY packages/catalog/src ./packages/catalog/src",
          "COPY packages/rialto/package.json ./packages/rialto/",
          "COPY packages/rialto/src ./packages/rialto/src",
          "COPY --from=builder /app/packages/rialto/dist ./packages/rialto/dist",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("agent", tmpDir);

      expect(result.errors).toEqual([]);
    });

    test("flags unused/dead workspace COPY lines outside the dependency closure", async () => {
      writePackage(tmpDir, "types", { name: "@mbe/types", dependencies: {} });
      writePackage(tmpDir, "api-client", { name: "@mbe/api-client", dependencies: {} });
      writeService(tmpDir, "reservations", {
        pkg: {
          dependencies: { "@mbe/types": "workspace:*" },
          devDependencies: { "@mbe/config": "workspace:*" },
        },
        dockerfile: [
          "FROM node:22 AS builder",
          "COPY packages/types/package.json ./packages/types/",
          "COPY packages/types/src ./packages/types/src",
          "COPY packages/config/package.json ./packages/config/",
          "COPY packages/config/typescript ./packages/config/typescript",
          "COPY packages/api-client/package.json ./packages/api-client/",
          "COPY packages/api-client/src ./packages/api-client/src",
          "# COPY packages/commented-out/package.json ./packages/commented-out/",
          "FROM node:22 AS runner",
          "COPY --from=builder /app/packages/api-client/dist ./packages/api-client/dist",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("reservations", tmpDir);

      expect(result.errors).toEqual([
        "packages/api-client: unused COPY in Dockerfile (not in reservations's dependency closure)",
      ]);
    });

    test("checks COPY patches in every stage running pnpm install when root patches exist", async () => {
      writeRootPkg(tmpDir, {
        pnpm: {
          patchedDependencies: {
            "some-pkg@1.0.0": "patches/some-pkg@1.0.0.patch",
          },
        },
      });
      writeService(tmpDir, "users", {
        pkg: { dependencies: {} },
        dockerfile: [
          "FROM node:22 AS builder",
          "COPY patches ./patches",
          "RUN pnpm install --frozen-lockfile --ignore-scripts",
          "FROM node:22 AS runner",
          "RUN pnpm install --frozen-lockfile --prod --ignore-scripts",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain("patches");
      expect(result.errors[0]).toContain("runner");
    });

    test("passes patches check when every pnpm install stage copies patches", async () => {
      writeRootPkg(tmpDir, {
        pnpm: {
          patchedDependencies: {
            "some-pkg@1.0.0": "patches/some-pkg@1.0.0.patch",
          },
        },
      });
      writeService(tmpDir, "users", {
        pkg: { dependencies: {} },
        dockerfile: [
          "FROM node:22 AS builder",
          "COPY patches ./patches",
          "RUN pnpm install --frozen-lockfile --ignore-scripts",
          "FROM node:22 AS runner",
          "COPY patches ./patches",
          "RUN pnpm install --frozen-lockfile --prod --ignore-scripts",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.errors).toEqual([]);
    });

    test("skips patches check when root package.json has no patchedDependencies", async () => {
      writeRootPkg(tmpDir, { name: "root" });
      writeService(tmpDir, "users", {
        pkg: { dependencies: {} },
        dockerfile: [
          "FROM node:22 AS builder",
          "RUN pnpm install --frozen-lockfile --ignore-scripts",
        ].join("\n"),
      });

      const { checkService } = await import("../check-dockerfile-deps.js");
      const result = checkService("users", tmpDir);

      expect(result.errors).toEqual([]);
    });
  });

  describe("findDockerfileDepsFindings", () => {
    test("aggregates findings across services, skipping ones with no Dockerfile", async () => {
      writeService(tmpDir, "users", {
        pkg: { dependencies: { "@mbe/types": "workspace:*" } },
        dockerfile: "FROM node:22\n",
      });
      writeService(tmpDir, "agent", { pkg: { dependencies: {} } });

      const { findDockerfileDepsFindings } = await import("../check-dockerfile-deps.js");
      const { results, findings } = findDockerfileDepsFindings(tmpDir, ["users", "agent"]);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every((f) => f.service === "users")).toBe(true);
      expect(results.find((r) => r.serviceName === "agent").skipped).toBe(true);
    });
  });
});
