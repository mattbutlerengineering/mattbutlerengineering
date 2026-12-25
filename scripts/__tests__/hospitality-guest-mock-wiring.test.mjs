import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Wiring guards for the guest mocks in hospitality's Playwright specs (#13859).
 *
 * They live here, not beside the specs, because `@mbe/hospitality`'s test tasks
 * exclude `e2e/**\/*.spec.ts` from their turbo inputs (#10180): a guard there
 * would replay a cached pass after a spec-only change. `@mbe/scripts` hashes
 * `apps/**` (scripts/turbo.json), so these rerun.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const E2E = join(ROOT, "apps/hospitality/e2e");
const MOCK_NAME = "HIDDEN_GROUP_RECOGNITION";
const MOCK_MODULE = "./fixtures/group-recognition-mock.js";

function parseSpec(name) {
  const path = join(E2E, name);
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}

function collect(root, predicate) {
  const matches = [];
  const visit = (node) => {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return matches;
}

function importsSharedMock(source) {
  return source.statements.some(
    (node) =>
      ts.isImportDeclaration(node) &&
      node.moduleSpecifier.text === MOCK_MODULE &&
      (node.importClause?.namedBindings?.elements ?? []).some(
        (element) => element.name.text === MOCK_NAME && !element.propertyName
      )
  );
}

/** The bodies `visual.spec.ts`'s VISUAL_ROUTES table serves for `url`. */
function visualBodiesFor(url) {
  const [table] = collect(
    parseSpec("visual.spec.ts"),
    (node) => ts.isVariableDeclaration(node) && node.name.getText() === "VISUAL_ROUTES"
  );
  return table.initializer.elements
    .filter((tuple) => {
      const literal = tuple.elements[0].getText();
      const end = literal.lastIndexOf("/");
      return new RegExp(literal.slice(1, end), literal.slice(end + 1)).test(url);
    })
    .map((tuple) => tuple.elements[1]);
}

describe("visual.spec.ts guest mocks", () => {
  it("serves the shared hidden group-recognition state", () => {
    const bodies = visualBodiesFor("/public/v1/reservations/manage/group-recognition");

    expect(bodies.map((body) => body.getText())).toEqual([MOCK_NAME]);
    expect(importsSharedMock(parseSpec("visual.spec.ts"))).toBe(true);
  });

  // #13816: Apps Visual Regression failed on an unmocked /feedback/:token request.
  it("serves an unsubmitted feedback form", () => {
    const bodies = visualBodiesFor("/public/v1/feedback/fb_e2e_001");

    expect(bodies).toHaveLength(1);
    const served = Object.fromEntries(
      bodies[0].properties.map((prop) => [prop.name.getText(), prop.initializer.getText()])
    );
    expect(Object.keys(served).sort()).toEqual([
      "submitted",
      "venueName",
      "venueSlug",
      "visitDate",
    ]);
    expect(served.submitted).toBe("false");
  });
});

describe("locale-sweep.spec.ts guest mocks", () => {
  it("serves the shared hidden group-recognition state", () => {
    const source = parseSpec("locale-sweep.spec.ts");
    const routes = collect(
      source,
      (node) =>
        ts.isCallExpression(node) &&
        node.arguments.length >= 2 &&
        ts.isStringLiteral(node.arguments[0]) &&
        node.arguments[0].text.endsWith("/manage/group-recognition")
    );
    expect(routes).toHaveLength(1);
    const fulfilled = collect(
      routes[0].arguments[1],
      (node) => ts.isCallExpression(node) && node.expression.getText() === "route.fulfill"
    ).map((call) => call.arguments[0].getText());

    expect(fulfilled).toEqual([`ok(${MOCK_NAME})`]);
    expect(importsSharedMock(source)).toBe(true);
  });
});

// The hospitality-side guards must not take the spec reads back.
describe("hospitality mock guards", () => {
  it.each(["fixtures/group-recognition-mock.test.ts", "ui-quality-feedback-mock.test.ts"])(
    "%s reads no turbo-excluded Playwright spec",
    (name) => {
      const specReads = collect(
        parseSpec(name),
        (node) => ts.isStringLiteral(node) && node.text.endsWith(".spec.ts")
      );

      expect(specReads.map((node) => node.text)).toEqual([]);
    }
  );
});
