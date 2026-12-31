import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import ts from "typescript";

/**
 * Local, DB-free proof that every interactive `$transaction(async (tx) => ...)`
 * under `src/` either sets the Postgres venue context first or says why it
 * does not (ADR-026). An unscoped transaction reads zero rows or silently
 * writes nothing under RLS, and a misplaced write path can skip the venue check
 * entirely (#8656, `c17b303a6`). Array-form `$transaction([...])` is out of
 * scope: each wrapped call carries its own scope.
 *
 * An `inVenueTransaction(...)` call is scoped by construction. A raw callback is
 * scoped when the first thing it does with its transaction parameter is pass it
 * to `setVenueContext(...)` or to a function listed in `VENUE_CONTEXT_HELPERS`.
 * Anything else must be in `UNSCOPED_TRANSACTIONS`,
 * keyed `"<file relative to src>:<enclosing function>"` (no line numbers, so
 * edits do not churn it). Unlisted sites and stale entries both fail.
 */
type UnscopedReason =
  | "all-venue cron"
  | "venue resolution by slug"
  | "venue resolution by proposal token"
  | "platform admin"
  | "user-scoped cross-venue read"
  | "user-scoped personal access token"
  | "the scoping wrapper itself"
  | "scheduled job queue cross-venue claim"
  | "scheduled job cancel by key"
  | "venue-group sibling recognition lookup"
  | "venue-group overflow sibling lookup"
  | "integration test seeding, which sets app.venue_id itself";

// Every site below assumes `app_reservations` via `assumeAppRole` and reads
// through a SECURITY DEFINER function (ADR-026 §3.1), except the wrapper,
// which sets context through its `dynamicTx` alias.
const UNSCOPED_TRANSACTIONS: Readonly<Record<string, UnscopedReason>> = {
  "services/lapsed-guest-cron.ts:getAllVenueIds": "all-venue cron",
  "services/resolve-venue.ts:resolveVenueId": "venue resolution by slug",
  "services/public-proposal.ts:resolveProposalVenueId": "venue resolution by proposal token",
  "services/venue.ts:list": "platform admin",
  "services/reservation.ts:listByUserId": "user-scoped cross-venue read",
  "services/access-token.ts:mint": "user-scoped personal access token",
  "services/venue-scoped-prisma.ts:get": "the scoping wrapper itself",
  "services/postgres-job-worker.ts:claimBatch": "scheduled job queue cross-venue claim",
  "services/postgres-job-scheduler.ts:cancelWithoutVenueContext": "scheduled job cancel by key",
  "services/group-guest-consent.ts:lookupSiblingGroupRecognition":
    "venue-group sibling recognition lookup",
  "services/group-overflow.ts:listOverflowSiblings": "venue-group overflow sibling lookup",
  "test/booking-race-helpers.ts:inVenue":
    "integration test seeding, which sets app.venue_id itself",
};

/** Functions that set venue context on the transaction handed to them. */
const VENUE_CONTEXT_HELPERS: Readonly<Record<string, string>> = {};

const SRC_ROOT = fileURLToPath(new URL("..", import.meta.url));

function listSourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "generated" ? [] : listSourceFiles(full);
    }
    const isSource = entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts");
    const isTest = /\.(test|spec)\.ts$/.test(entry.name);
    return isSource && !isTest ? [full] : [];
  });
}

type FunctionLike =
  ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration;

function isFunctionLike(node: ts.Node): node is FunctionLike {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  );
}

function nameOf(node: ts.Node): string | undefined {
  if (!isFunctionLike(node)) return undefined;
  if (node.name !== undefined) return node.name.getText();
  // `const fn = async () => ...` / `{ fn: async () => ... }`
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) {
    return parent.name.getText();
  }
  return undefined;
}

/** Nearest named ancestor of the `$transaction` call, ignoring anonymous closures. */
function enclosingName(call: ts.CallExpression): string {
  for (let node: ts.Node | undefined = call.parent; node; node = node.parent) {
    const name = nameOf(node);
    if (name !== undefined) return name;
  }
  return "<module>";
}

function firstTxUse(callback: FunctionLike, txName: string): ts.Identifier | undefined {
  let first: ts.Identifier | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === txName && !isDeclarationName(node)) {
      if (first === undefined || node.getStart() < first.getStart()) first = node;
    }
    ts.forEachChild(node, visit);
  };
  if (callback.body) visit(callback.body);
  return first;
}

function isDeclarationName(id: ts.Identifier): boolean {
  const parent = id.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === id) ||
    (ts.isPropertyAssignment(parent) && parent.name === id)
  );
}

function setsContextFirst(callback: FunctionLike, helpers: ReadonlySet<string>): boolean {
  const param = callback.parameters[0];
  if (param === undefined || !ts.isIdentifier(param.name)) return false;
  const use = firstTxUse(callback, param.name.text);
  const parent = use?.parent;
  if (parent === undefined || !ts.isCallExpression(parent)) return false;
  if (!parent.arguments.includes(use as ts.Expression)) return false;
  const callee = ts.isIdentifier(parent.expression)
    ? parent.expression.text
    : ts.isPropertyAccessExpression(parent.expression)
      ? parent.expression.name.text
      : "";
  return callee === "setVenueContext" || helpers.has(callee);
}

interface TransactionSite {
  readonly key: string;
  readonly scoped: boolean;
}

function scanSource(
  fileName: string,
  text: string,
  rel: string,
  helpers: ReadonlySet<string>
): readonly TransactionSite[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const sites: TransactionSite[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "$transaction"
    ) {
      const callback = node.arguments[0];
      // Array-form (batch) is out of scope. Anything else that is not an inline
      // function (a callback passed by reference) cannot be inspected, so it
      // fails safe: not scoped, hence registered or inlined.
      if (callback !== undefined && !ts.isArrayLiteralExpression(callback)) {
        sites.push({
          key: `${rel}:${enclosingName(node)}`,
          scoped: isFunctionLike(callback) && setsContextFirst(callback, helpers),
        });
      }
    }
    // Scoped by construction: the function sets context before its `work` runs.
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "inVenueTransaction"
    ) {
      sites.push({ key: `${rel}:${enclosingName(node)}`, scoped: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

function findSites(file: string, helpers: ReadonlySet<string>): readonly TransactionSite[] {
  const rel = relative(SRC_ROOT, file).split(sep).join("/");
  return scanSource(file, readFileSync(file, "utf8"), rel, helpers);
}

function scanAll(helpers: ReadonlySet<string>): readonly TransactionSite[] {
  return listSourceFiles(SRC_ROOT).flatMap((file) => findSites(file, helpers));
}

describe("explicit $transaction venue context", () => {
  const sites = scanAll(new Set(Object.keys(VENUE_CONTEXT_HELPERS)));

  it("finds the call sites (guards against a scanner that matches nothing)", () => {
    expect(sites.length).toBeGreaterThan(20);
  });

  it("proves inVenueTransaction itself sets venue context first", () => {
    // Every inVenueTransaction call is trusted on the strength of this one site.
    expect(sites).toContainEqual({
      key: "services/in-venue-transaction.ts:inVenueTransaction",
      scoped: true,
    });
  });

  it("sets venue context first, or is listed in UNSCOPED_TRANSACTIONS", () => {
    const unlisted = [
      ...new Set(
        sites.filter((s) => !s.scoped && !(s.key in UNSCOPED_TRANSACTIONS)).map((s) => s.key)
      ),
    ].sort();
    expect(unlisted).toEqual([]);
  });

  it("has no UNSCOPED_TRANSACTIONS entry for a site that is gone or now scoped", () => {
    const unscopedKeys = new Set(sites.filter((s) => !s.scoped).map((s) => s.key));
    const stale = Object.keys(UNSCOPED_TRANSACTIONS)
      .filter((key) => !unscopedKeys.has(key))
      .sort();
    expect(stale).toEqual([]);
  });

  it("has no VENUE_CONTEXT_HELPERS entry that nothing uses", () => {
    // A helper entry is live only if some callback's first tx use is that call.
    const helpers = Object.keys(VENUE_CONTEXT_HELPERS);
    const without = (name: string): number =>
      scanAll(new Set(helpers.filter((h) => h !== name))).filter((s) => !s.scoped).length;
    const baseline = sites.filter((s) => !s.scoped).length;
    const unused = helpers.filter((name) => without(name) === baseline).sort();
    expect(unused).toEqual([]);
  });
});

describe("scanSource", () => {
  const scan = (code: string, helpers: readonly string[] = []) =>
    scanSource("x.ts", code, "x.ts", new Set(helpers));

  it("treats a callback passed by reference as not scoped", () => {
    const sites = scan(`
      export function run(prisma: P) {
        const work = async (tx: Tx) => { await tx.reservation.findMany(); };
        return prisma.$transaction(work);
      }`);
    expect(sites).toEqual([{ key: "x.ts:run", scoped: false }]);
  });

  it("accepts an inline callback that sets context first", () => {
    const sites = scan(`
      export function run(prisma: P) {
        return prisma.$transaction(async (tx) => {
          await setVenueContext(tx, "v");
          return tx.table.findMany();
        });
      }`);
    expect(sites).toEqual([{ key: "x.ts:run", scoped: true }]);
  });

  it("rejects an inline callback that touches tx before setting context", () => {
    const sites = scan(`
      export function run(prisma: P) {
        return prisma.$transaction(async (tx) => {
          await tx.table.findMany();
          await setVenueContext(tx, "v");
        });
      }`);
    expect(sites).toEqual([{ key: "x.ts:run", scoped: false }]);
  });

  it("counts an inVenueTransaction call as a scoped site", () => {
    const sites = scan(`
      export function run(client: C) {
        return inVenueTransaction(client, "v", (tx) => tx.table.findMany());
      }`);
    expect(sites).toEqual([{ key: "x.ts:run", scoped: true }]);
  });

  it("accepts a listed helper and ignores array-form batches", () => {
    const sites = scan(
      `
      export function run(prisma: P) {
        prisma.$transaction([prisma.a.findMany()]);
        return prisma.$transaction(async (tx) => { await scopeIt(tx, "v"); });
      }`,
      ["scopeIt"]
    );
    expect(sites).toEqual([{ key: "x.ts:run", scoped: true }]);
  });
});
