#!/usr/bin/env node
/**
 * check-pulumi-resource-types.mjs — allowlist gate for Pulumi provider resource types.
 *
 * Mock-provider unit tests cannot verify that CI credentials hold the live API
 * scopes required by a newly added Pulumi resource type (#4924 403'd on
 * `auth0.Tenant` / `auth0.Branding` on its first real `pulumi up`; RCA:
 * `.claude/reflections/RCA-PR-4924.md`).
 *
 * This parses every non-test `.ts` file under `infrastructure/pulumi/` via the
 * TypeScript AST, extracts every `new <provider>.<ResourceType>(...)` (and
 * named-import) instantiation for `@pulumi/<provider>` packages (excluding
 * core `@pulumi/pulumi`), and fails if any resource type is missing from
 * `infrastructure/pulumi/authorized-resource-types.json` or if a manifest entry
 * omits its provider or required scopes.
 *
 * Usage: node scripts/check-pulumi-resource-types.mjs
 * Exit code: 0 if every declared resource type is authorized, 1 otherwise.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_REL_PATH = "infrastructure/pulumi/authorized-resource-types.json";
const PULUMI_PKG_PREFIX = "@pulumi/";
const IGNORED_DIRS = new Set(["node_modules", "dist"]);

/**
 * Extracts `{ type, line }` entries for every `@pulumi/<provider>` resource
 * instantiation in `source` (ignoring `@pulumi/pulumi` core constructs).
 *
 * @param {string} source
 * @param {string} fileName
 * @returns {{ type: string, line: number }[]}
 */
export function extractPulumiResourceTypes(source, fileName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const namespaceImports = new Map();
  const namedImports = new Map();

  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!spec.startsWith(PULUMI_PKG_PREFIX)) continue;
    const provider = spec.slice(PULUMI_PKG_PREFIX.length);
    if (!provider || provider === "pulumi") continue;

    const clause = stmt.importClause;
    if (!clause?.namedBindings) continue;

    if (ts.isNamespaceImport(clause.namedBindings)) {
      namespaceImports.set(clause.namedBindings.name.text, provider);
    } else if (ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        const importedName = el.propertyName ? el.propertyName.text : el.name.text;
        namedImports.set(el.name.text, `${provider}.${importedName}`);
      }
    }
  }

  const found = [];

  const visit = (node) => {
    if (ts.isNewExpression(node)) {
      let resourceType;
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression)
      ) {
        const provider = namespaceImports.get(node.expression.expression.text);
        if (provider) resourceType = `${provider}.${node.expression.name.text}`;
      } else if (ts.isIdentifier(node.expression)) {
        resourceType = namedImports.get(node.expression.text);
      }

      if (resourceType) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        found.push({ type: resourceType, line: line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return found;
}

function collectTsFiles(dir, rootDir = dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectTsFiles(full, rootDir));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts") && !entry.endsWith(".d.ts")) {
      files.push({ full, rel: relative(rootDir, full) });
    }
  }
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * Scans every non-test `.ts` file under `pulumiDir` for provider resource instantiations.
 *
 * @param {string} pulumiDir
 * @returns {{ type: string, file: string, line: number }[]}
 */
export function scanPulumiResourceTypes(pulumiDir) {
  const usages = [];
  for (const { full, rel } of collectTsFiles(pulumiDir)) {
    const source = readFileSync(full, "utf8");
    for (const hit of extractPulumiResourceTypes(source, rel)) {
      usages.push({ type: hit.type, file: rel, line: hit.line });
    }
  }
  return usages;
}

/**
 * Checks scanned usages against the authorized-resource-types manifest.
 *
 * @param {{ type: string, file: string, line: number }[]} usages
 * @param {{ resources?: Record<string, { provider?: unknown, requiredScopes?: unknown }> }} manifest
 * @returns {{ rule: string, resourceType: string, file?: string, line?: number, message: string }[]}
 */
export function checkPulumiResourceTypes(usages, manifest) {
  const findings = [];
  const resources = manifest?.resources;
  if (!resources || typeof resources !== "object" || Array.isArray(resources)) {
    return [
      {
        rule: "invalid-manifest",
        resourceType: "(manifest)",
        message: "manifest must contain a `resources` object",
      },
    ];
  }

  for (const [resourceType, entry] of Object.entries(resources)) {
    const validProvider = typeof entry?.provider === "string" && entry.provider.trim().length > 0;
    const validScopes =
      Array.isArray(entry?.requiredScopes) &&
      entry.requiredScopes.length > 0 &&
      entry.requiredScopes.every((s) => typeof s === "string" && s.trim().length > 0);
    if (!validProvider || !validScopes) {
      findings.push({
        rule: "invalid-manifest-entry",
        resourceType,
        message: `${resourceType} must specify a non-empty \`provider\` and non-empty \`requiredScopes\` string array`,
      });
    }
  }

  for (const usage of usages) {
    if (!Object.prototype.hasOwnProperty.call(resources, usage.type)) {
      findings.push({
        rule: "unlisted-resource-type",
        resourceType: usage.type,
        file: usage.file,
        line: usage.line,
        message:
          `${usage.file}:${usage.line} declares \`${usage.type}\`, which is not in ${MANIFEST_REL_PATH}. ` +
          "Verify the CI credential holds its required scopes first (see scripts/check-provider-scopes.mjs and .claude/reflections/RCA-PR-4924.md).",
      });
    }
  }

  return findings;
}

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit */
const isMain = process.argv[1] && process.argv[1].endsWith("check-pulumi-resource-types.mjs");

if (isMain) {
  const pulumiDir = join(DEFAULT_ROOT, "infrastructure/pulumi");
  const manifest = JSON.parse(readFileSync(join(DEFAULT_ROOT, MANIFEST_REL_PATH), "utf8"));
  const usages = scanPulumiResourceTypes(pulumiDir);
  const findings = checkPulumiResourceTypes(usages, manifest);

  process.exit(
    runCheck({
      name: "Pulumi resource-type allowlist",
      findings,
      formatFinding: (f) => `[${f.rule}] ${f.message}`,
      passMessage: `PASS: all ${usages.length} Pulumi provider resource declaration(s) match ${MANIFEST_REL_PATH}`,
      failMessage:
        "FAIL: unlisted or malformed Pulumi provider resource type detected.\n" +
        "Confirm live CI credential scopes before adding new resource types (#4924).",
    })
  );
}
/* c8 ignore stop */
