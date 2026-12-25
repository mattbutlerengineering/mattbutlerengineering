import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { buildPlan, selectDue } from "../../../scripts/ui-quality/ledger-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * A public (unauthenticated: any top-level route in `main.tsx` other than the
 * `<App />` shell) route whose
 * page hits a real API gets a 502 in the ui-quality capture unless that API is
 * mocked in `ui-quality.capture.ts` — three separate pages (invites #8763,
 * proposals #11939, feedback #13817) shipped their route before their mock, each
 * requiring its own follow-up fix. This maps every public page that fetches
 * unconditionally to the mock(s) it needs, so adding a ninth such page without
 * updating this map — and installing the mock it names — fails here instead of
 * at the next ui-quality audit.
 */
const PUBLIC_PAGE_TO_MOCKS: Record<string, string[]> = {
  PublicBookingPage: ["mockApi"],
  PublicBookingCheckoutPage: ["mockApi"],
  PublicMenusPage: ["mockPublicMenu"],
  PublicMenuPage: ["mockPublicMenu"],
  InvitePage: ["mockPublicInvite"],
  ProposalPage: ["mockPublicProposal"],
  PublicFeedbackPage: ["mockPublicFeedback"],
};

/**
 * ManageReservationPage and ManageSlotAlertPage fetch only once a URL query
 * param (`token`, `venue`) is present (`ManageReservationPage.tsx`'s
 * `enabled: !!token`, `ManageSlotAlertPage.tsx`'s `enabled: Boolean(venueSlug)`).
 * The capture visits each at its bare route, so neither fetches and no mock
 * exists for either. A `route-fixtures.json` override alone changes nothing:
 * `ledger-audit.mjs` reads fixtures only for routes containing `:` or `*`. So
 * this watches the path the planner emits and the capture spec visits. Once
 * either carries a query string, add a mock and move the page into
 * `PUBLIC_PAGE_TO_MOCKS`.
 */
const UNFIXTURED_GATED_PAGES: Record<string, string> = {
  ManageReservationPage: "reservations/manage",
  ManageSlotAlertPage: "slot-alerts/manage",
};

/** Route-tree wrappers that are not the page itself. */
const WRAPPERS = new Set(["GuestSurface", "Suspense"]);
const DEV_ONLY_ROUTES = "...(import.meta.env.DEV ? identitySheetRoutes() : [])";

const parse = (src: string): ts.SourceFile =>
  ts.createSourceFile("source.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** Every `name(...)` call under `node`. Comments are not nodes, so they never match. */
function findCalls(node: ts.Node, name: string): ts.CallExpression[] {
  const isMatch =
    ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
  return [
    ...(isMatch ? [node] : []),
    ...node.getChildren().flatMap((child) => findCalls(child, name)),
  ];
}

function propertyValue(node: ts.Node | undefined, name: string): ts.Expression | undefined {
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
  return node.properties
    .filter(ts.isPropertyAssignment)
    .find((property) => property.name.getText() === name)?.initializer;
}

/** Components rendered by a JSX tree. Attributes are skipped, so `fallback={...}` is not a page. */
function componentTags(node: ts.Node): string[] {
  if (ts.isJsxAttributes(node)) return [];
  const tag =
    ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
      ? node.tagName.getText()
      : undefined;
  return [
    ...(tag && /^[A-Z]/.test(tag) && !WRAPPERS.has(tag) ? [tag] : []),
    ...node.getChildren().flatMap(componentTags),
  ];
}

/** Throws on a route shape it cannot read, so no public page is skipped silently. */
function routePages(route: ts.Expression): string[] {
  if (route.getText() === DEV_ONLY_ROUTES) return [];
  const element = propertyValue(route, "element");
  const tags = element ? componentTags(element) : [];
  if (tags.length === 1 && tags[0] === "App") return []; // the auth-gated shell
  if (tags.length === 0 || propertyValue(route, "children")) {
    throw new Error(`cannot tell which pages this public route renders: ${route.getText()}`);
  }
  return tags;
}

function publicPages(mainTsxSrc: string): Set<string> {
  const routes = findCalls(parse(mainTsxSrc), "createBrowserRouter")[0]?.arguments[0];
  if (!routes || !ts.isArrayLiteralExpression(routes)) {
    throw new Error("no createBrowserRouter([...]) route array found");
  }
  return new Set(routes.elements.flatMap(routePages));
}

/** Which of `mocks` the source calls with `page`. */
function installedMocks(src: string, mocks: string[]): string[] {
  const source = parse(src);
  return mocks.filter((mock) =>
    findCalls(source, mock).some((call) => call.arguments[0]?.getText() === "page")
  );
}

/** The `path` expression the capture spec hands to `capturePage`. */
function visitedPath(captureSrc: string): string | undefined {
  const options = findCalls(parse(captureSrc), "capturePage")[0]?.arguments[2];
  return propertyValue(options, "path")?.getText();
}

const route = (element: string) =>
  `createBrowserRouter([{ path: "x", element: (${element}) }, { element: <App />, children: [] }]);`;

describe("guard detectors", () => {
  it.each([
    ["a GuestSurface with props", "<GuestSurface wide><NewPage /></GuestSurface>", "NewPage"],
    ["a child not named *Page", "<GuestSurface><GiftCard /></GuestSurface>", "GiftCard"],
    ["a public route without GuestSurface", "<NewPage />", "NewPage"],
  ])("detects %s", (_name, element, page) => {
    expect([...publicPages(route(element))]).toEqual([page]);
  });

  it.each([
    ["a lazy route with no element", '{ path: "x", lazy: loadPage }'],
    ["a public layout with children", "{ element: <Layout />, children: [] }"],
    ["an unknown spread", "...moreRoutes"],
  ])("rejects %s instead of skipping it", (_name, entry) => {
    expect(() => publicPages(`createBrowserRouter([${entry}]);`)).toThrow("cannot tell");
  });

  it("does not count a commented-out mock call", () => {
    expect(installedMocks("// await mockPublicMenu(page);", ["mockPublicMenu"])).toEqual([]);
    expect(installedMocks("/* mockPublicMenu(page) */", ["mockPublicMenu"])).toEqual([]);
  });
});

describe("ui-quality public mock coverage", () => {
  const mainTsxSrc = readFileSync(resolve(__dirname, "../src/main.tsx"), "utf8");
  const captureSrc = readFileSync(resolve(__dirname, "ui-quality.capture.ts"), "utf8");
  const routeFixtures = JSON.parse(
    readFileSync(resolve(__dirname, "../../../scripts/ui-quality/route-fixtures.json"), "utf8")
  ) as Record<string, Record<string, string>>;

  it("maps every public page in main.tsx — adding a new one needs an entry here", () => {
    const actual = [...publicPages(mainTsxSrc)].sort();
    const expected = [
      ...Object.keys(PUBLIC_PAGE_TO_MOCKS),
      ...Object.keys(UNFIXTURED_GATED_PAGES),
    ].sort();
    expect(actual).toEqual(expected);
  });

  it("installs every mapped mock in the ui-quality capture spec", () => {
    const requiredMocks = [...new Set(Object.values(PUBLIC_PAGE_TO_MOCKS).flat())].sort();
    expect(installedMocks(captureSrc, requiredMocks)).toEqual(requiredMocks);
  });

  it("captures each unfixtured gated page without a query string", () => {
    const routes = Object.values(UNFIXTURED_GATED_PAGES);
    const rows = routes.map((r) => ({ app: "hospitality", route: r, kind: "page" }));
    const { due } = selectDue(rows, {
      now: new Date().toISOString(),
      ttlDays: 1,
      maxRoutes: rows.length,
      fixtures: routeFixtures,
      rubricVersion: 1,
    });
    const entries: { path: string }[] = buildPlan(due, []).hospitality ?? [];
    const planned = entries.map((entry) => entry.path);

    expect(planned.sort()).toEqual(routes.map((r) => `/${r}`).sort());
    expect(visitedPath(captureSrc)).toBe("entry.path");
  });
});
