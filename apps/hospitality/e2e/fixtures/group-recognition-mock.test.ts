import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { GroupGuestConsentStatusSchema } from "@mbe/types/schemas";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(__dirname, "../..");

function parseSource(relativePath: string, scriptKind: ts.ScriptKind): ts.SourceFile {
  const fullPath = resolve(APP_ROOT, relativePath);
  const text = readFileSync(fullPath, "utf8");
  return ts.createSourceFile(fullPath, text, ts.ScriptTarget.Latest, true, scriptKind);
}

function evalLiteral(expr: ts.Expression): unknown {
  if (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    return evalLiteral(expr.expression);
  }
  if (expr.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expr.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (expr.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  if (ts.isNumericLiteral(expr)) return Number(expr.text);
  if (
    ts.isPrefixUnaryExpression(expr) &&
    expr.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(expr.operand)
  ) {
    return -Number(expr.operand.text);
  }
  if (ts.isObjectLiteralExpression(expr)) {
    const obj: Record<string, unknown> = {};
    for (const prop of expr.properties) {
      if (!ts.isPropertyAssignment(prop)) {
        throw new Error(`Unsupported object property syntax: ${prop.getText()}`);
      }
      const key =
        ts.isIdentifier(prop.name) ||
        ts.isStringLiteral(prop.name) ||
        ts.isNumericLiteral(prop.name)
          ? prop.name.text
          : null;
      if (key === null) {
        throw new Error(`Unsupported object property key: ${prop.name.getText()}`);
      }
      obj[key] = evalLiteral(prop.initializer);
    }
    return obj;
  }
  throw new Error(`Unsupported literal expression: ${expr.getText()}`);
}

function collectNodes(root: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const matches: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return matches;
}

function requireSingle<T extends ts.Node>(matches: T[], description: string): T {
  if (matches.length !== 1) {
    throw new Error(`Expected exactly 1 match for ${description}, found ${matches.length}`);
  }
  return matches[0]!;
}

function extractVisualMock(): unknown {
  const source = parseSource("e2e/visual.spec.ts", ts.ScriptKind.TS);
  const entry = requireSingle(
    collectNodes(
      source,
      (node) =>
        ts.isArrayLiteralExpression(node) &&
        node.elements.length === 2 &&
        ts.isRegularExpressionLiteral(node.elements[0]!) &&
        node.elements[0]!.text.includes("manage\\/group-recognition")
    ) as ts.ArrayLiteralExpression[],
    "visual.spec.ts group-recognition route tuple"
  );
  return evalLiteral(entry.elements[1]!);
}

function extractLocaleSweepMock(): unknown {
  const source = parseSource("e2e/locale-sweep.spec.ts", ts.ScriptKind.TS);
  const routeCall = requireSingle(
    collectNodes(
      source,
      (node) =>
        ts.isCallExpression(node) &&
        node.arguments.length >= 2 &&
        ts.isStringLiteral(node.arguments[0]!) &&
        node.arguments[0]!.text.includes("/public/v1/reservations/manage/group-recognition")
    ) as ts.CallExpression[],
    "locale-sweep.spec.ts group-recognition page.route call"
  );
  const okCall = requireSingle(
    collectNodes(
      routeCall.arguments[1]!,
      (node) =>
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "ok" &&
        node.arguments.length === 1
    ) as ts.CallExpression[],
    "locale-sweep.spec.ts ok(...) call"
  );
  return evalLiteral(okCall.arguments[0]!);
}

function extractLocalizationTestMock(): unknown {
  const source = parseSource("src/i18n/guest-booking-localization.test.tsx", ts.ScriptKind.TSX);
  const prop = requireSingle(
    collectNodes(
      source,
      (node) =>
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "getManagedGroupRecognition"
    ) as ts.PropertyAssignment[],
    "guest-booking-localization.test.tsx getManagedGroupRecognition property"
  );
  const resolveCall = requireSingle(
    collectNodes(
      prop.initializer,
      (node) =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "Promise" &&
        node.expression.name.text === "resolve" &&
        node.arguments.length === 1
    ) as ts.CallExpression[],
    "guest-booking-localization.test.tsx Promise.resolve(...) call"
  );
  return evalLiteral(resolveCall.arguments[0]!);
}

const EXPECTED_HIDDEN_STATUS = {
  available: false,
  groupName: null,
  consented: false,
  consentedAt: null,
  revokedAt: null,
};

// #13850: GroupRecognitionCard swallows client schema errors, so stale mock shapes hid the card
// for the wrong reason instead of failing the tests.
describe("group-recognition mock bodies match GroupGuestConsentStatusSchema", () => {
  it("rejects the legacy { groupEnabled, siblingCount } shape", () => {
    const result = GroupGuestConsentStatusSchema.safeParse({
      groupEnabled: false,
      consented: false,
      consentedAt: null,
      revokedAt: null,
      siblingCount: 0,
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ["e2e/visual.spec.ts", extractVisualMock],
    ["e2e/locale-sweep.spec.ts", extractLocaleSweepMock],
    ["src/i18n/guest-booking-localization.test.tsx", extractLocalizationTestMock],
  ])("%s matches the exact schema shape and stays hidden", (_file, extract) => {
    const raw = extract();
    expect(raw).toBeTypeOf("object");
    expect(raw).not.toBeNull();
    const parsed = GroupGuestConsentStatusSchema.parse(raw);
    expect(Object.keys(raw as Record<string, unknown>).sort()).toEqual(
      Object.keys(GroupGuestConsentStatusSchema.shape).sort()
    );
    expect(parsed).toEqual(EXPECTED_HIDDEN_STATUS);
  });
});
