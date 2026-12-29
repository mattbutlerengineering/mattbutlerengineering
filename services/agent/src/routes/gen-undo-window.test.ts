import { describe, expect, it, vi } from "vitest";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import {
  GUESTS_TOLD_REASON,
  UNDO_WINDOW_MS,
  UNDOABLE_WRITE_TOOLS,
  undoWindowOpen,
  withUndoReport,
  withUndoSnapshot,
} from "./gen-undo-window.js";
import { createMemoryUndoTokenStore } from "../lib/gen-undo-store.js";

const UNDOABLE_TOOLS = [
  "change_tonight_availability",
  "end_tonight_change",
  "close_dates",
  "set_special_hours",
  "reopen_closure",
  "close_repeating_days",
  "set_regular_hours",
  "pause_online_booking",
  "resume_online_booking",
  "pause_tables",
  "resume_tables",
  "update_table_status",
  "modify_reservation",
];

const NOW = Date.parse("2026-12-14T20:00:00.000Z");

function source(items: object[] | Error) {
  const listChanges = vi.fn(async () => {
    if (items instanceof Error) throw items;
    return { total: items.length, offset: 0, items };
  });
  return {
    api: { availability: { listChanges } } as never,
    venueId: "v1",
    userId: "user-1",
    listChanges,
  };
}

const saved = { applied: true, outcome: "saved" as const };
const change = (over: object = {}) => ({
  id: "chg_1",
  actorId: "user-1",
  at: new Date(NOW).toISOString(),
  notifiedGuests: false,
  ...over,
});

describe("undo classification", () => {
  it("covers the availability writes plus update_table_status and modify_reservation", () => {
    expect([...UNDOABLE_WRITE_TOOLS].sort()).toEqual([...UNDOABLE_TOOLS].sort());
  });

  it("every undoable tool is a declared write tool", () => {
    for (const name of UNDOABLE_WRITE_TOOLS) {
      expect(GEN_WRITE_TOOL_NAMES as readonly string[]).toContain(name);
    }
  });

  it("every other declared write tool's saved result says it is not undoable, with a reason", async () => {
    const others = GEN_WRITE_TOOL_NAMES.filter((name) => !UNDOABLE_WRITE_TOOLS.has(name));
    expect(others.length).toBeGreaterThan(0);
    for (const name of others) {
      const result = await withUndoReport(name, saved, source([]), NOW);
      expect(result).toMatchObject({
        undo: { undoable: false, reason: expect.stringMatching(/\S/) },
      });
    }
  });

  it("an unclassified tool name fails closed to not undoable", async () => {
    const result = await withUndoReport("brand_new_write_tool", saved, source([change()]), NOW);
    expect(result).toMatchObject({ undo: { undoable: false } });
  });

  it("send_win_back says guests were contacted", async () => {
    const result = (await withUndoReport("send_win_back", saved, source([]), NOW)) as {
      undo: { reason: string };
    };
    expect(result.undo.reason).toBe(GUESTS_TOLD_REASON);
  });
});

describe("withUndoReport for an undoable tool", () => {
  it("adds changeId and an expiresAt one window after the change", async () => {
    const result = await withUndoReport("close_dates", saved, source([change()]), NOW);
    expect(result).toEqual({
      ...saved,
      undo: { changeId: "chg_1", expiresAt: new Date(NOW + UNDO_WINDOW_MS).toISOString() },
    });
  });

  it("the window is ten minutes", () => {
    expect(UNDO_WINDOW_MS).toBe(10 * 60 * 1000);
  });

  it("is not undoable when the change told guests", async () => {
    const result = await withUndoReport(
      "close_dates",
      saved,
      source([change({ notifiedGuests: true })]),
      NOW
    );
    expect(result).toMatchObject({ undo: { undoable: false, reason: GUESTS_TOLD_REASON } });
  });

  it("is not undoable when the server marks the row revertible: false (e.g. pre-fold version 1)", async () => {
    const result = await withUndoReport(
      "close_dates",
      saved,
      source([change({ revertible: false })]),
      NOW
    );
    expect(result).toMatchObject({ undo: { undoable: false } });
  });

  it("is not undoable when the newest change predates this write (nothing was recorded)", async () => {
    const old = change({ at: new Date(NOW - 60 * 60 * 1000).toISOString() });
    const result = await withUndoReport("pause_tables", saved, source([old]), NOW);
    expect(result).toMatchObject({ undo: { undoable: false } });
  });

  it("is not undoable when a colleague's newer change sits inside the skew window", async () => {
    const theirs = change({ id: "chg_theirs", actorId: "user-2" });
    const result = await withUndoReport("pause_tables", saved, source([theirs]), NOW, NOW - 2000);
    expect(result).toMatchObject({ undo: { undoable: false, reason: expect.any(String) } });
    expect(JSON.stringify(result)).not.toContain("chg_theirs");
  });

  it("still offers the caller's own newest change", async () => {
    const mine = change({ id: "chg_mine", actorId: "user-1" });
    const result = await withUndoReport("pause_tables", saved, source([mine]), NOW, NOW - 2000);
    expect(result).toMatchObject({ undo: { changeId: "chg_mine" } });
  });

  it("fails closed when the change carries no actorId or the caller is unknown", async () => {
    const noActor = change({ actorId: undefined });
    expect(await withUndoReport("pause_tables", saved, source([noActor]), NOW)).toMatchObject({
      undo: { undoable: false },
    });
    const src = { ...source([change()]), userId: undefined };
    expect(await withUndoReport("pause_tables", saved, src, NOW)).toMatchObject({
      undo: { undoable: false },
    });
  });

  it("is not undoable when the history lookup fails, and the save result stands", async () => {
    const result = await withUndoReport("close_dates", saved, source(new Error("boom")), NOW);
    expect(result).toMatchObject({ ...saved, undo: { undoable: false } });
  });

  it("leaves a result that did not save untouched, and does not look anything up", async () => {
    const src = source([change()]);
    for (const result of [
      { error: "no", outcome: "refused" },
      { pendingConfirmation: true },
      { outcome: "not-executed" },
      { applied: true, outcome: "saved", unchanged: true },
    ]) {
      expect(await withUndoReport("close_dates", result, src, NOW)).toBe(result);
    }
    expect(src.listChanges).not.toHaveBeenCalled();
  });

  it("accepts a change at the exact clock-skew boundary and rejects one 1ms earlier", async () => {
    const atBoundary = change({ at: new Date(NOW - 5000).toISOString() });
    const tooEarly = change({ at: new Date(NOW - 5001).toISOString() });

    expect(
      await withUndoReport("close_dates", saved, source([atBoundary]), NOW, NOW)
    ).toMatchObject({ undo: { changeId: "chg_1" } });
    expect(await withUndoReport("close_dates", saved, source([tooEarly]), NOW, NOW)).toMatchObject({
      undo: { undoable: false },
    });
  });
});

describe("undoWindowOpen", () => {
  it("is open before and closed at or after expiry", () => {
    const at = new Date(NOW).toISOString();
    expect(undoWindowOpen(at, NOW + UNDO_WINDOW_MS - 1)).toBe(true);
    expect(undoWindowOpen(at, NOW + UNDO_WINDOW_MS)).toBe(false);
  });

  it("an unreadable timestamp is closed", () => {
    expect(undoWindowOpen("nope", NOW)).toBe(false);
  });
});

describe("snapshot-backed undo tokens (#12940)", () => {
  it("stores a token for update_table_status and strips the internal snapshot symbol", async () => {
    const undoStore = createMemoryUndoTokenStore();
    const withSnap = withUndoSnapshot(saved, {
      kind: "table_status",
      tableId: "t1",
      previousStatus: "OCCUPIED",
      newStatus: "DIRTY",
    });
    const result = await withUndoReport(
      "update_table_status",
      withSnap,
      { ...source([]), undoStore },
      NOW
    );

    expect(result).toEqual({
      ...saved,
      undo: {
        changeId: expect.stringMatching(/^undo_/),
        expiresAt: new Date(NOW + UNDO_WINDOW_MS).toISOString(),
      },
    });
    expect(Object.getOwnPropertySymbols(result)).toEqual([]);
    const token = (result as { undo: { changeId: string } }).undo.changeId;
    expect(undoStore.get(token)?.snapshot).toEqual({
      kind: "table_status",
      tableId: "t1",
      previousStatus: "OCCUPIED",
      newStatus: "DIRTY",
    });
  });

  it("fails closed when userId or snapshot is missing for modify_reservation", async () => {
    const undoStore = createMemoryUndoTokenStore();
    const noSnap = await withUndoReport(
      "modify_reservation",
      saved,
      { ...source([]), undoStore },
      NOW
    );
    expect(noSnap).toMatchObject({ undo: { undoable: false } });

    const withSnap = withUndoSnapshot(saved, {
      kind: "modify_reservation",
      reservationId: "r1",
      previous: { partySize: 2 },
      written: { partySize: 4 },
    });
    const noUser = await withUndoReport(
      "modify_reservation",
      withSnap,
      { ...source([]), userId: undefined, undoStore },
      NOW
    );
    expect(noUser).toMatchObject({ undo: { undoable: false } });
  });
});
