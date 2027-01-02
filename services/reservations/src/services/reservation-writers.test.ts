import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Fitness guard for the booking seam (#15065): a `Reservation` row is inserted only where the
 * slot is locked and re-checked first. A new insert anywhere else can double-book a table.
 *
 * Route a new writer through `bookSlot` (`book-slot.ts`), then list it in {@link ALLOWLIST}.
 */
const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const INSERT_METHODS = new Set(["create", "createMany", "createManyAndReturn", "upsert"]);

interface AllowedWriter {
  /** Path relative to `src/`. */
  file: string;
  /** How many insert sites the file holds; one more fails, so it cannot hide behind the others. */
  sites: number;
  reason: string;
}

const ALLOWLIST: readonly AllowedWriter[] = [
  {
    file: "services/demo-venue-clone.ts",
    sites: 1,
    reason: "seeds fixed, non-overlapping bookings into a new or just-wiped demo clone",
  },
  {
    file: "services/confirm-hold.ts",
    sites: 1,
    reason: "hold confirmation, inside bookSlot's write",
  },
  {
    file: "services/reservation.ts",
    sites: 2,
    reason: "createWithConflictCheck and createWalkIn, each inside bookSlot's write",
  },
  {
    file: "services/eventAccept.ts",
    sites: 1,
    reason:
      "Big Table holdTables: venue share lock, then every table's advisory lock and overlap check",
  },
];

/** Line numbers of `<anything>.reservation.<insert>(` calls; comments and strings never parse as one. */
function insertLines(source: string): number[] {
  const file = ts.createSourceFile("writer.ts", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isReservationInsert(node.expression)) {
      lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

function isReservationInsert(callee: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(callee) &&
    INSERT_METHODS.has(callee.name.text) &&
    ts.isPropertyAccessExpression(callee.expression) &&
    callee.expression.name.text === "reservation"
  );
}

interface FoundWriter {
  file: string;
  lines: number[];
}

/** One message per file holding more inserts than the allowlist grants it. */
function violations(found: readonly FoundWriter[]): string[] {
  return found.flatMap(({ file, lines }) => {
    const allowed = ALLOWLIST.find((a) => a.file === file)?.sites ?? 0;
    if (lines.length <= allowed) return [];
    return [
      `${file} inserts a reservation at line(s) ${lines.join(", ")} (allowed: ${allowed}). ` +
        "Route it through bookSlot, then add it to ALLOWLIST in services/reservation-writers.test.ts.",
    ];
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "generated" || entry.name === "test" ? [] : sourceFiles(path);
    }
    return entry.name.endsWith(".ts") && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

describe("reservation writer detection", () => {
  it("finds a reservation insert", () => {
    expect(insertLines("async function f() {\n  await tx.reservation.create({});\n}")).toEqual([2]);
  });

  it("ignores a mention in a comment or a string", () => {
    const source = `// tx.reservation.create(\n/* prisma.reservation.create( */\nconst s = "tx.reservation.create(";`;
    expect(insertLines(source)).toEqual([]);
  });

  it("names the unlisted file and the allowlist", () => {
    const [message] = violations([{ file: "services/new-writer.ts", lines: [7] }]);
    expect(message).toContain("services/new-writer.ts");
    expect(message).toContain("ALLOWLIST");
  });

  it("flags one insert more than a listed file is allowed", () => {
    expect(violations([{ file: "services/reservation.ts", lines: [1, 2, 3] }])).toHaveLength(1);
  });
});

describe("reservation writers", () => {
  const found = sourceFiles(srcDir)
    .map((path) => ({
      file: relative(srcDir, path).split("\\").join("/"),
      lines: insertLines(readFileSync(path, "utf8")),
    }))
    .filter((writer) => writer.lines.length > 0);

  it("inserts reservations only at the allowlisted sites", () => {
    expect(violations(found)).toEqual([]);
  });

  it("has no stale allowlist entries", () => {
    const stale = ALLOWLIST.filter(
      (a) => found.find((w) => w.file === a.file)?.lines.length !== a.sites
    );
    expect(stale).toEqual([]);
  });
});

/** Line numbers of inserts whose arguments never name `guestId` (#15293). */
function unlinkedLines(source: string): number[] {
  const file = ts.createSourceFile("writer.ts", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      isReservationInsert(node.expression) &&
      !node.arguments.some((arg) => /\bguestId\b/.test(arg.getText(file)))
    ) {
      lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

describe("reservation writers link the guest profile", () => {
  it("flags an insert without a guestId", () => {
    expect(unlinkedLines("tx.reservation.create({ data: { guestEmail } });")).toEqual([1]);
  });

  it("names guestId at every insert, so no booking door drops the profile", () => {
    const unlinked = ALLOWLIST.flatMap(({ file }) =>
      unlinkedLines(readFileSync(join(srcDir, file), "utf8")).map((line) => `${file}:${line}`)
    );
    expect(unlinked).toEqual([]);
  });
});
