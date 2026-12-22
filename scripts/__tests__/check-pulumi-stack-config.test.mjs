import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  extractRequiredConfigKeys,
  parsePulumiProjectName,
  parsePulumiStackConfigKeys,
  scanPulumiRequiredConfigKeys,
  checkPulumiStackConfig,
} from "../check-pulumi-stack-config.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

describe("parsePulumiProjectName", () => {
  it("reads the top-level name from Pulumi.yaml", () => {
    expect(parsePulumiProjectName("name: mbe-infrastructure\nruntime:\n  name: nodejs\n")).toBe(
      "mbe-infrastructure"
    );
  });
});

describe("parsePulumiStackConfigKeys", () => {
  it("reads scalar and encrypted secret keys under config: and ignores comments", () => {
    const yaml = `
config:
  mbe-infrastructure:domain: example.com
  # commented:key: ignored
  auth0:domain: tenant.us.auth0.com
  mbe-infrastructure:databaseUrl:
    secure: v1:abc:def
encryptionsalt: v1:salt
`;
    expect([...parsePulumiStackConfigKeys(yaml)].sort()).toEqual([
      "auth0:domain",
      "mbe-infrastructure:databaseUrl",
      "mbe-infrastructure:domain",
    ]);
  });

  it("omits keys whose scalar value is empty", () => {
    const yaml = `
config:
  mbe-infrastructure:emptyKey:
  mbe-infrastructure:realKey: value
`;
    expect([...parsePulumiStackConfigKeys(yaml)]).toEqual(["mbe-infrastructure:realKey"]);
  });
});

describe("extractRequiredConfigKeys", () => {
  it("finds require and requireSecret calls with default and explicit namespaces", () => {
    const src = `
      import * as pulumi from "@pulumi/pulumi";
      const config = new pulumi.Config();
      const auth0Config = new pulumi.Config("auth0");

      const domain = config.require("domain");
      const dbUrl = config.requireSecret("databaseUrl");
      const optional = config.get("optionalThing");
      const optionalSecret = config.getSecret("optionalSecret");
      const auth0Domain = auth0Config.require("domain");
      // config.require("commentedOut")
    `;
    expect(extractRequiredConfigKeys(src, "index.ts", "mbe-infrastructure")).toEqual([
      { key: "mbe-infrastructure:domain", method: "require", line: 6 },
      { key: "mbe-infrastructure:databaseUrl", method: "requireSecret", line: 7 },
      { key: "auth0:domain", method: "require", line: 10 },
    ]);
  });
});

describe("scanPulumiRequiredConfigKeys", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "pulumi-stack-config-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("scans non-test .ts files and skips *.test.ts", () => {
    writeFileSync(
      join(tmpDir, "index.ts"),
      `import * as pulumi from "@pulumi/pulumi";\nconst c = new pulumi.Config();\nc.require("domain");\n`
    );
    writeFileSync(
      join(tmpDir, "index.test.ts"),
      `import * as pulumi from "@pulumi/pulumi";\nconst c = new pulumi.Config();\nc.require("testOnly");\n`
    );
    expect(scanPulumiRequiredConfigKeys(tmpDir, "mbe-infrastructure")).toEqual([
      { key: "mbe-infrastructure:domain", method: "require", file: "index.ts", line: 3 },
    ]);
  });
});

describe("checkPulumiStackConfig", () => {
  it("reports missing required config keys and passes when all are present", () => {
    const required = [
      { key: "mbe-infrastructure:domain", method: "require", file: "index.ts", line: 5 },
      { key: "mbe-infrastructure:missingKey", method: "requireSecret", file: "auth0.ts", line: 12 },
    ];
    const present = new Set(["mbe-infrastructure:domain"]);
    const findings = checkPulumiStackConfig(required, present);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      key: "mbe-infrastructure:missingKey",
      method: "requireSecret",
      file: "auth0.ts",
      line: 12,
    });
    expect(checkPulumiStackConfig([required[0]], present)).toEqual([]);
  });
});

describe("pulumi stack config completeness (real repo)", () => {
  it("every config.require/requireSecret key in infrastructure/pulumi/*.ts exists in Pulumi.prod.yaml", () => {
    const pulumiDir = join(ROOT, "infrastructure/pulumi");
    const projectName = parsePulumiProjectName(
      readFileSync(join(pulumiDir, "Pulumi.yaml"), "utf8")
    );
    const stackKeys = parsePulumiStackConfigKeys(
      readFileSync(join(pulumiDir, "Pulumi.prod.yaml"), "utf8")
    );
    const required = scanPulumiRequiredConfigKeys(pulumiDir, projectName);
    expect(required.length).toBeGreaterThan(0);
    expect(checkPulumiStackConfig(required, stackKeys)).toEqual([]);
  });

  it("is wired into scripts/run-repo-audit.mjs", () => {
    expect(REPO_AUDIT_CHECKS.flatMap((check) => check.args)).toContain(
      "scripts/check-pulumi-stack-config.mjs"
    );
  });
});
