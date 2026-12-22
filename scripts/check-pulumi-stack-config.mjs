#!/usr/bin/env node
/**
 * check-pulumi-stack-config.mjs — verify every required Pulumi config key
 * exists in `infrastructure/pulumi/Pulumi.prod.yaml`.
 *
 * Parses every non-test `.ts` file under `infrastructure/pulumi/` via the
 * TypeScript AST, resolves `new pulumi.Config([namespace])` bindings against
 * the project name in `Pulumi.yaml`, collects every `.require*("key")` call,
 * and fails if any `<namespace>:<key>` is missing or empty in `Pulumi.prod.yaml`.
 *
 * Usage: node scripts/check-pulumi-stack-config.mjs
 * Exit code: 0 if every required config key exists in Pulumi.prod.yaml, 1 otherwise.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const IGNORED_DIRS = new Set(["node_modules", "dist"]);
const REQUIRE_METHODS = new Set([
  "require",
  "requireSecret",
  "requireObject",
  "requireNumber",
  "requireBoolean",
]);

/**
 * Reads the top-level `name:` field from `Pulumi.yaml`.
 *
 * @param {string} yamlSource
 * @returns {string}
 */
export function parsePulumiProjectName(yamlSource) {
  const match = yamlSource.match(/^name:\s*["']?([^\s"'#]+)["']?\s*$/m);
  if (!match) {
    throw new Error("Could not find top-level `name:` in Pulumi.yaml");
  }
  return match[1];
}

/**
 * Parses keys declared under the top-level `config:` block of a Pulumi stack YAML.
 * Supports both scalar values (`ns:key: value`) and nested `secure:` entries.
 *
 * @param {string} yamlSource
 * @returns {Set<string>}
 */
export function parsePulumiStackConfigKeys(yamlSource) {
  const lines = yamlSource.split(/\r?\n/);
  const keys = new Set();
  let inConfig = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

    if (!inConfig) {
      if (/^config:\s*$/.test(line)) {
        inConfig = true;
      }
      continue;
    }

    // Any non-indented line ends the `config:` block.
    if (/^\S/.test(line)) break;

    const entry = line.match(/^ {2}([^\s:#][^:]*:\S+)\s*:\s*(.*)$/);
    if (!entry) continue;
    const [, key, rawValue] = entry;
    const value = rawValue.trim();

    if (value !== "" && !value.startsWith("#")) {
      keys.add(key);
      continue;
    }

    // Look ahead for nested mapping (e.g. `    secure: v1:...`).
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (next.trim() === "" || next.trimStart().startsWith("#")) continue;
      if (/^ {4}\S/.test(next)) {
        keys.add(key);
      }
      break;
    }
  }

  return keys;
}

/**
 * Extracts every `config.require*("key")` call from TypeScript source.
 *
 * @param {string} source
 * @param {string} fileName
 * @param {string} projectName
 * @returns {{ key: string, method: string, line: number }[]}
 */
export function extractRequiredConfigKeys(source, fileName, projectName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const pulumiNamespaces = new Set();
  const configCtors = new Set();

  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (stmt.moduleSpecifier.text !== "@pulumi/pulumi") continue;
    const clause = stmt.importClause;
    if (!clause?.namedBindings) continue;

    if (ts.isNamespaceImport(clause.namedBindings)) {
      pulumiNamespaces.add(clause.namedBindings.name.text);
    } else if (ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        const imported = el.propertyName ? el.propertyName.text : el.name.text;
        if (imported === "Config") configCtors.add(el.name.text);
      }
    }
  }

  const configVarNamespaces = new Map();

  const resolveConfigNamespace = (node) => {
    if (!ts.isNewExpression(node)) return undefined;
    const isPulumiConfig =
      (ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        pulumiNamespaces.has(node.expression.expression.text) &&
        node.expression.name.text === "Config") ||
      (ts.isIdentifier(node.expression) && configCtors.has(node.expression.text));
    if (!isPulumiConfig) return undefined;

    const firstArg = node.arguments?.[0];
    if (!firstArg) return projectName;
    if (ts.isStringLiteralLike(firstArg)) return firstArg.text;
    return undefined;
  };

  const results = [];

  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const ns = resolveConfigNamespace(node.initializer);
      if (ns) configVarNamespaces.set(node.name.text, ns);
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      REQUIRE_METHODS.has(node.expression.name.text)
    ) {
      const ns = configVarNamespaces.get(node.expression.expression.text);
      const keyArg = node.arguments[0];
      if (ns && keyArg && ts.isStringLiteralLike(keyArg)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        results.push({
          key: `${ns}:${keyArg.text}`,
          method: node.expression.name.text,
          line: line + 1,
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return results;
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
 * Scans every non-test `.ts` file under `pulumiDir` for required config keys.
 *
 * @param {string} pulumiDir
 * @param {string} projectName
 * @returns {{ key: string, method: string, file: string, line: number }[]}
 */
export function scanPulumiRequiredConfigKeys(pulumiDir, projectName) {
  const required = [];
  for (const { full, rel } of collectTsFiles(pulumiDir)) {
    const source = readFileSync(full, "utf8");
    for (const hit of extractRequiredConfigKeys(source, rel, projectName)) {
      required.push({ key: hit.key, method: hit.method, file: rel, line: hit.line });
    }
  }
  return required;
}

/**
 * Returns findings for any required key absent from `stackKeys`.
 *
 * @param {{ key: string, method: string, file: string, line: number }[]} required
 * @param {Set<string>} stackKeys
 */
export function checkPulumiStackConfig(required, stackKeys) {
  return required
    .filter((entry) => !stackKeys.has(entry.key))
    .map((entry) => ({
      key: entry.key,
      method: entry.method,
      file: entry.file,
      line: entry.line,
      message: `${entry.file}:${entry.line} calls config.${entry.method}("${entry.key.split(":").slice(1).join(":")}"), but "${entry.key}" is missing from Pulumi.prod.yaml`,
    }));
}

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit */
const isMain = process.argv[1] && process.argv[1].endsWith("check-pulumi-stack-config.mjs");

if (isMain) {
  const pulumiDir = join(DEFAULT_ROOT, "infrastructure/pulumi");
  const projectName = parsePulumiProjectName(readFileSync(join(pulumiDir, "Pulumi.yaml"), "utf8"));
  const stackKeys = parsePulumiStackConfigKeys(
    readFileSync(join(pulumiDir, "Pulumi.prod.yaml"), "utf8")
  );
  const required = scanPulumiRequiredConfigKeys(pulumiDir, projectName);
  const findings = checkPulumiStackConfig(required, stackKeys);

  process.exit(
    runCheck({
      name: "Pulumi stack config completeness",
      findings,
      formatFinding: (f) => f.message,
      passMessage: `PASS: all ${required.length} required Pulumi config key(s) present in infrastructure/pulumi/Pulumi.prod.yaml`,
      failMessage:
        "FAIL: required Pulumi config key(s) missing from infrastructure/pulumi/Pulumi.prod.yaml.",
    })
  );
}
/* c8 ignore stop */
