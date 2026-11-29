import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard for the table event log (CLAUDE.md Invariants: "Every
 * `Table.status` change must call `recordTableEvent(tx, …)` in the same
 * transaction. No test enforces this, so a missed call silently drops
 * events from `table_events`."). Mirrors reservation-event-coverage.test.ts's
 * guard for `recordReservationEvent`. A future `table.update`/`updateMany`
 * call site whose `data` sets `status` and skips the event fails the
 * ordinary `test` job.
 */
const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const CALL_RE = /\b(\w+)\.table\.(update|updateMany)\(/g;

/** Replaces comments with spaces (offsets and newlines preserved). */
function blankComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, " "));
}

function matchingParen(source: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return i;
  }
  return source.length;
}

/**
 * Index of the `{` opening the call's own top-level `data: {` value, or -1.
 * Only a `data` key at brace depth 1 of the argument object counts, at a key
 * boundary (previous significant char `{` or `,`), so a nested `data` key or a
 * field merely ending in "data" (`shapeMetadata:`) is never mistaken for it.
 * Quoted strings are skipped. Limitation: template-literal `${}` bodies are
 * treated as plain string text, and `//` inside a string is blanked earlier
 * by blankComments.
 */
function topLevelDataBrace(args: string): number {
  let depth = 0;
  let prev = "";
  for (let i = 0; i < args.length; i++) {
    const ch = args[i] as string;
    if (ch === '"' || ch === "'" || ch === "`") {
      i++;
      while (i < args.length && args[i] !== ch) i += args[i] === "\\" ? 2 : 1;
      prev = ch;
      continue;
    }
    if (depth === 1 && (prev === "{" || prev === ",")) {
      const key = /^data\s*:\s*\{/.exec(args.slice(i));
      if (key) return i + key[0].length - 1;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    if (!/\s/.test(ch)) prev = ch;
  }
  return -1;
}

/**
 * True when the call's own `data:` object sets a `status` field (a `where:`
 * filter does not count).
 */
function callWritesStatus(source: string, callOpenParen: number): boolean {
  const callEnd = matchingParen(source, callOpenParen);
  const args = source.slice(callOpenParen, callEnd);
  const braceStart = topLevelDataBrace(args);
  if (braceStart === -1) return false;
  let depth = 0;
  let braceEnd = args.length;
  for (let i = braceStart; i < args.length; i++) {
    if (args[i] === "{") depth++;
    else if (args[i] === "}" && --depth === 0) {
      braceEnd = i;
      break;
    }
  }
  return /\bstatus\s*:/.test(args.slice(braceStart, braceEnd));
}

/**
 * Start/end offsets of the innermost function-like block enclosing `index`:
 * a `{` whose header contains `=>` or `function`, or ends in `)` / `): Type`
 * that is not a control-flow statement.
 */
function enclosingFunctionBody(source: string, index: number): [number, number] {
  let depth = 0;
  for (let i = index; i >= 0; i--) {
    const ch = source[i];
    if (ch === "}") depth++;
    else if (ch === "{") {
      if (depth > 0) {
        depth--;
        continue;
      }
      const header =
        source
          .slice(Math.max(0, i - 300), i)
          .split(/[;{}]/)
          .pop() ?? "";
      const isControlFlow = /\b(if|for|while|switch|catch|try|else|do)\b[^=]*$/.test(
        header.replace(/=>[\s\S]*$/, "=>")
      );
      const isFunction =
        /=>\s*$/.test(header) ||
        /\bfunction\b/.test(header) ||
        (endsWithParams(header) && !isControlFlow);
      if (isFunction) return [i, closingBrace(source, i)];
    }
  }
  return [0, source.length];
}

/** True for `...)` or `...): ReturnType` (a method or function signature). */
function endsWithParams(header: string): boolean {
  const trimmed = header.trimEnd();
  const close = trimmed.lastIndexOf(")");
  if (close === -1) return false;
  const tail = trimmed.slice(close + 1).trim();
  return tail === "" || (tail.startsWith(":") && !/[={)]/.test(tail));
}

function closingBrace(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return i;
  }
  return source.length;
}

/** `receiver.table.method` for each status-write site whose function records no event. */
function unEventedStatusSites(source: string): string[] {
  const code = blankComments(source);
  const flagged: string[] = [];
  for (const match of code.matchAll(CALL_RE)) {
    const openParen = (match.index ?? 0) + match[0].length - 1;
    if (!callWritesStatus(code, openParen)) continue;
    const [start, end] = enclosingFunctionBody(code, match.index ?? 0);
    if (!code.slice(start, end).includes("recordTableEvent(")) {
      flagged.push(`${match[1]}.table.${match[2]}`);
    }
  }
  return flagged;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

describe("unEventedStatusSites", () => {
  it("flags a table status update with no recordTableEvent in its function", () => {
    const src = `async function occupy() { await tx.table.update({ where: { id }, data: { status: "OCCUPIED" } }); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.update"]);
  });

  it("flags an un-evented status CAS via updateMany", () => {
    const src = `async function cas() { await tx.table.updateMany({ where: { id, status: current }, data: { status: next } }); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.updateMany"]);
  });

  it("passes a site whose function also records an event", () => {
    const src = `async function ok() { await tx.table.update({ data: { status: "DIRTY" } }); await recordTableEvent(tx, {}); }`;
    expect(unEventedStatusSites(src)).toEqual([]);
  });

  it("does not flag a table update that leaves status alone", () => {
    const src = `async function rename() { await prisma.table.update({ where: { id }, data: { name: "A" } }); }`;
    expect(unEventedStatusSites(src)).toEqual([]);
  });

  it("does not credit a status key appearing only in the where filter", () => {
    const src = `async function f() { await tx.table.update({ where: { id, status: "OLD" }, data: { name: "A" } }); }`;
    expect(unEventedStatusSites(src)).toEqual([]);
  });

  it("still flags a status write when an earlier key's name ends in 'data'", () => {
    const src = `async function dirty() { await tx.table.updateMany({ where: { id, shapeMetadata: { not: null } }, data: { status: "DIRTY" } }); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.updateMany"]);
  });

  it("still flags a status write when a nested key named 'data' precedes the top-level data", () => {
    const src = `async function f() { await tx.table.updateMany({ where: { id, config: { data: { foo: true } } }, data: { status: "DIRTY" } }); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.updateMany"]);
  });

  it("does not credit a nested 'data' key's status after a top-level data without status", () => {
    const src = `async function f() { await tx.table.update({ data: { name: "A" }, include: { data: { status: true } } }); }`;
    expect(unEventedStatusSites(src)).toEqual([]);
  });

  it("is not thrown off by braces and data-like text inside strings", () => {
    const src = `async function f() { await tx.table.update({ where: { label: "}, data: { x" }, data: { status: "DIRTY" } }); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.update"]);
  });

  it("does not credit an event recorded in a different function", () => {
    const src = `async function a() { await tx.table.update({ data: { status: "READY" } }); }\nasync function b() { await recordTableEvent(tx, {}); }`;
    expect(unEventedStatusSites(src)).toEqual(["tx.table.update"]);
  });

  it("ignores mentions in comments", () => {
    expect(
      unEventedStatusSites(
        `// call tx.table.update({ data: { status: "X" } })\n/* prisma.table.updateMany( */`
      )
    ).toEqual([]);
  });
});

describe("table status event coverage", () => {
  it("every table status update records a table event", () => {
    const found = sourceFiles(srcDir).flatMap((path) => {
      const file = relative(srcDir, path).split("\\").join("/");
      return unEventedStatusSites(readFileSync(path, "utf8")).map((site) => `${file}: ${site}`);
    });
    expect(found).toEqual([]);
  });
});
