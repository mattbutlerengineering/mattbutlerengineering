import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  extractPulumiResourceTypes,
  scanPulumiResourceTypes,
  checkPulumiResourceTypes,
} from "../check-pulumi-resource-types.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

describe("extractPulumiResourceTypes", () => {
  it("extracts namespace-imported provider resource types", () => {
    const src = `
      import * as pulumi from "@pulumi/pulumi";
      import * as auth0 from "@pulumi/auth0";
      import * as cloudflare from "@pulumi/cloudflare";

      const cfg = new pulumi.Config();
      export const client = new auth0.Client("app", {});
      export const kv = new cloudflare.WorkersKvNamespace("kv", {});
    `;
    const types = extractPulumiResourceTypes(src, "index.ts");
    expect(types).toEqual([
      { type: "auth0.Client", line: 7 },
      { type: "cloudflare.WorkersKvNamespace", line: 8 },
    ]);
  });

  it("handles aliased namespace and named imports", () => {
    const src = `
      import * as doProv from "@pulumi/digitalocean";
      import { Branding, Tenant as Auth0Tenant } from "@pulumi/auth0";

      export const app = new doProv.App("api", {});
      export const branding = new Branding("b", {});
      export const tenant = new Auth0Tenant("t", {});
    `;
    const types = extractPulumiResourceTypes(src, "stack.ts");
    expect(types).toEqual([
      { type: "digitalocean.App", line: 5 },
      { type: "auth0.Branding", line: 6 },
      { type: "auth0.Tenant", line: 7 },
    ]);
  });

  it("ignores comments, string literals, and @pulumi/pulumi core constructs", () => {
    const src = `
      import * as pulumi from "@pulumi/pulumi";
      import * as auth0 from "@pulumi/auth0";

      // new auth0.Action("fake", {})
      const doc = 'new auth0.Role("fake", {})';
      const cfg = new pulumi.Config();
      const s = new pulumi.StackReference("other");
    `;
    expect(extractPulumiResourceTypes(src, "index.ts")).toEqual([]);
  });

  it("ignores non-pulumi package imports", () => {
    const src = `
      import * as custom from "./local-auth0";
      export const x = new custom.Action("a", {});
    `;
    expect(extractPulumiResourceTypes(src, "index.ts")).toEqual([]);
  });
});

describe("scanPulumiResourceTypes", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "pulumi-resource-types-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("scans non-test .ts files and skips *.test.ts and *.d.ts", () => {
    writeFileSync(
      join(tmpDir, "auth0.ts"),
      `import * as auth0 from "@pulumi/auth0";\nexport const u = new auth0.User("u", {});\n`
    );
    writeFileSync(
      join(tmpDir, "auth0.test.ts"),
      `import * as auth0 from "@pulumi/auth0";\nnew auth0.Role("r", {});\n`
    );
    writeFileSync(
      join(tmpDir, "types.d.ts"),
      `import * as auth0 from "@pulumi/auth0";\nexport const r: auth0.Role;\n`
    );
    mkdirSync(join(tmpDir, "node_modules"), { recursive: true });
    writeFileSync(
      join(tmpDir, "node_modules", "ignored.ts"),
      `import * as auth0 from "@pulumi/auth0";\nnew auth0.Action("a", {});\n`
    );

    expect(scanPulumiResourceTypes(tmpDir)).toEqual([
      { type: "auth0.User", file: "auth0.ts", line: 2 },
    ]);
  });
});

describe("checkPulumiResourceTypes", () => {
  const manifest = {
    resources: {
      "auth0.Client": {
        provider: "auth0",
        requiredScopes: ["read:clients", "create:clients"],
      },
    },
  };

  it("returns no findings when every used type is authorized with valid scopes", () => {
    const usages = [{ type: "auth0.Client", file: "auth0.ts", line: 10 }];
    expect(checkPulumiResourceTypes(usages, manifest)).toEqual([]);
  });

  it("flags an unlisted provider resource type", () => {
    const usages = [{ type: "auth0.Action", file: "auth0.ts", line: 42 }];
    const findings = checkPulumiResourceTypes(usages, manifest);
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe("unlisted-resource-type");
    expect(findings[0].resourceType).toBe("auth0.Action");
    expect(findings[0].file).toBe("auth0.ts");
    expect(findings[0].line).toBe(42);
  });

  it("flags a manifest entry missing provider or non-empty requiredScopes", () => {
    const badManifest = {
      resources: {
        "auth0.Client": { provider: "auth0", requiredScopes: [] },
        "cloudflare.DnsRecord": { requiredScopes: ["Zone:DNS:Edit"] },
      },
    };
    const findings = checkPulumiResourceTypes([], badManifest);
    expect(findings.map((f) => f.rule)).toEqual([
      "invalid-manifest-entry",
      "invalid-manifest-entry",
    ]);
  });
});

describe("pulumi resource-type allowlist (real repo)", () => {
  it("authorizes every provider resource type currently declared in infrastructure/pulumi", () => {
    const pulumiDir = join(ROOT, "infrastructure/pulumi");
    const manifest = JSON.parse(
      readFileSync(join(pulumiDir, "authorized-resource-types.json"), "utf8")
    );
    const usages = scanPulumiResourceTypes(pulumiDir);
    expect(usages.length).toBeGreaterThan(0);
    expect(checkPulumiResourceTypes(usages, manifest)).toEqual([]);
  });

  it("is wired into scripts/run-repo-audit.mjs", () => {
    expect(REPO_AUDIT_CHECKS.flatMap((check) => check.args)).toContain(
      "scripts/check-pulumi-resource-types.mjs"
    );
  });
});
