/**
 * Unit tests for scripts/check-prisma-migrate-diff.mjs (#13103).
 */
import { describe, it, expect } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateMigrateDiff,
  findActivePartialUniqueIndexes,
  findActivePartialUniqueIndexesFromSql,
  loadAllowlist,
  parseMigrateDiff,
} from "../check-prisma-migrate-diff.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const REAL_RESERVATIONS_DIFF = `
[*] Changed the \`closure_outcomes\` table
  [-] Removed foreign key on columns (date_rule_id)
  [+] Added foreign key on columns (date_rule_id)

[*] Changed the \`deposits\` table
  [-] Removed foreign key on columns (reservation_id)
  [+] Added foreign key on columns (reservation_id)

[*] Changed the \`event_proposals\` table
  [-] Removed unique index on columns (request_id)

[*] Changed the \`time_waitlist_entries\` table
  [-] Removed unique index on columns (venue_id, service_date, requested_time)

[*] Changed the \`weekly_schedule_services\` table
  [*] Renamed index \`weekly_schedule_services_weekly_schedule_id_venue_service_id_we\` to \`weekly_schedule_services_weekly_schedule_id_venue_service_i_key\`
`;

describe("parseMigrateDiff", () => {
  it("parses table blocks and indented items, ignoring preamble and blank lines", () => {
    const out = [
      "Loaded Prisma config from prisma.config.ts.",
      "",
      "[+] Added tables",
      "  - audit_log",
      "",
      "[*] Changed the `users` table",
      "  [+] Added column `nickname`",
      "  [-] Removed index `users_old_idx`",
      "",
      "[-] Removed enums",
    ].join("\n");

    expect(parseMigrateDiff(out)).toEqual([
      { table: null, line: "[+] Added tables" },
      { table: "users", line: "[+] Added column `nickname`" },
      { table: "users", line: "[-] Removed index `users_old_idx`" },
      { table: null, line: "[-] Removed enums" },
    ]);
  });
});

describe("findActivePartialUniqueIndexesFromSql", () => {
  it("recognizes active partial unique indexes and ignores non-partial unique indexes", () => {
    const active = findActivePartialUniqueIndexesFromSql([
      {
        name: "001_init",
        sql: [
          "-- comment with WHERE",
          'CREATE UNIQUE INDEX "users_email_key" ON "users"("email");',
          'CREATE UNIQUE INDEX "event_proposals_one_accepted_per_request" ON "event_proposals"("request_id") WHERE "status" = \'ACCEPTED\';',
          'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "waitlist_active_idx" ON "public"."time_waitlist_entries" (\n  "venue_id",\n  "service_date",\n  "requested_time"\n) WHERE "status" = \'OFFERED\';',
        ].join("\n"),
      },
    ]);

    expect(active.has("users::email")).toBe(false);
    expect(active.has("event_proposals::request_id")).toBe(true);
    expect(active.has("time_waitlist_entries::venue_id, service_date, requested_time")).toBe(true);
  });

  it("removes a partial unique index dropped by a later migration", () => {
    const active = findActivePartialUniqueIndexesFromSql([
      {
        name: "001_create",
        sql: 'CREATE UNIQUE INDEX "event_proposals_one_accepted_per_request" ON "event_proposals"("request_id") WHERE "status" = \'ACCEPTED\';',
      },
      {
        name: "002_drop",
        sql: 'DROP INDEX IF EXISTS "event_proposals_one_accepted_per_request";',
      },
    ]);

    expect(active.has("event_proposals::request_id")).toBe(false);
  });

  it("removes a partial unique index replaced by a non-partial unique index of the same name", () => {
    const active = findActivePartialUniqueIndexesFromSql([
      {
        name: "001_create",
        sql: 'CREATE UNIQUE INDEX "idx_one" ON "items"("code") WHERE "active" = true;',
      },
      {
        name: "002_replace",
        sql: 'CREATE UNIQUE INDEX "idx_one" ON "items"("code");',
      },
    ]);

    expect(active.has("items::code")).toBe(false);
  });
});

describe("evaluateMigrateDiff", () => {
  it("passes on clean exit 0 when allowlist is empty", () => {
    const res = evaluateMigrateDiff({ status: 0, stdout: "No difference detected.\n" });
    expect(res.ok).toBe(true);
    expect(res.unexpected).toEqual([]);
    expect(res.staleAllowlist).toEqual([]);
  });

  it("fails on exit 0 when allowlist has stale entries", () => {
    const res = evaluateMigrateDiff({
      status: 0,
      stdout: "No difference detected.\n",
      allowlist: [{ table: "users", line: "[+] Added column `old`", reason: "fixed" }],
    });
    expect(res.ok).toBe(false);
    expect(res.staleAllowlist).toHaveLength(1);
  });

  it("fails closed on exit 1, null status, or spawn error", () => {
    expect(evaluateMigrateDiff({ status: 1, stderr: "boom" }).ok).toBe(false);
    expect(evaluateMigrateDiff({ status: null, stderr: "killed" }).ok).toBe(false);
    expect(evaluateMigrateDiff({ status: 0, error: new Error("ENOENT") }).ok).toBe(false);
  });

  it("fails closed on exit 2 when stdout cannot be parsed into diff items", () => {
    const res = evaluateMigrateDiff({ status: 2, stdout: "unrecognized output format\n" });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/no diff items could be parsed/i);
  });

  it("fails closed on unexpected column, table, FK, or index diffs", () => {
    const res = evaluateMigrateDiff({
      status: 2,
      stdout: [
        "[+] Added tables",
        "[*] Changed the `users` table",
        "  [+] Added column `surprise`",
        "  [-] Removed foreign key on columns (org_id)",
        "  [*] Renamed index `a` to `b`",
      ].join("\n"),
    });
    expect(res.ok).toBe(false);
    expect(res.unexpected).toEqual([
      { table: null, line: "[+] Added tables" },
      { table: "users", line: "[+] Added column `surprise`" },
      { table: "users", line: "[-] Removed foreign key on columns (org_id)" },
      { table: "users", line: "[*] Renamed index `a` to `b`" },
    ]);
  });

  it("recognizes active partial unique indexes and rejects dropped partial indexes", () => {
    const diff = [
      "[*] Changed the `event_proposals` table",
      "  [-] Removed unique index on columns (request_id)",
    ].join("\n");

    const activeRes = evaluateMigrateDiff({
      status: 2,
      stdout: diff,
      activePartialIndexes: new Set(["event_proposals::request_id"]),
    });
    expect(activeRes.ok).toBe(true);
    expect(activeRes.recognizedPartialIndexes).toHaveLength(1);

    const droppedRes = evaluateMigrateDiff({
      status: 2,
      stdout: diff,
      activePartialIndexes: new Set(),
    });
    expect(droppedRes.ok).toBe(false);
    expect(droppedRes.unexpected).toEqual([
      { table: "event_proposals", line: "[-] Removed unique index on columns (request_id)" },
    ]);
  });

  it("matches allowlisted items and fails on stale allowlist entries", () => {
    const allowlist = [
      {
        table: "deposits",
        line: "[-] Removed foreign key on columns (reservation_id)",
        reason: "known",
      },
      {
        table: "deposits",
        line: "[+] Added foreign key on columns (reservation_id)",
        reason: "stale",
      },
    ];
    const res = evaluateMigrateDiff({
      status: 2,
      stdout: [
        "[*] Changed the `deposits` table",
        "  [-] Removed foreign key on columns (reservation_id)",
      ].join("\n"),
      allowlist,
    });
    expect(res.ok).toBe(false);
    expect(res.allowlisted).toHaveLength(1);
    expect(res.unexpected).toEqual([]);
    expect(res.staleAllowlist).toEqual([allowlist[1]]);
  });
});

describe("real repository allowlist and reservations migrations", () => {
  it("evaluates the real reservations diff snapshot cleanly with zero unexpected or stale entries", () => {
    const allowlist = loadAllowlist();
    expect(allowlist.reservations).toHaveLength(5);
    const activePartialIndexes = findActivePartialUniqueIndexes(
      resolve(ROOT, "services/reservations/prisma/migrations")
    );
    expect(activePartialIndexes.has("event_proposals::request_id")).toBe(true);
    expect(
      activePartialIndexes.has("time_waitlist_entries::venue_id, service_date, requested_time")
    ).toBe(true);

    const res = evaluateMigrateDiff({
      status: 2,
      stdout: REAL_RESERVATIONS_DIFF,
      allowlist: allowlist.reservations,
      activePartialIndexes,
    });

    expect(res.ok).toBe(true);
    expect(res.recognizedPartialIndexes).toHaveLength(2);
    expect(res.allowlisted).toHaveLength(5);
    expect(res.unexpected).toEqual([]);
    expect(res.staleAllowlist).toEqual([]);
  });
});
