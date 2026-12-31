import { describe, it, expect, vi } from "vitest";
import type { Guest, Table } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import { createGuestDrawerChatAdapter } from "../crm/guest-drawer-chat-adapter.js";
import { createEditReservationChatAdapter } from "../timeline/edit-reservation-chat-adapter.js";
import { createWalkInChatAdapter } from "../timeline/walk-in-chat-adapter.js";
import { FIXTURE_PASS_THRESHOLD } from "../reservations/new-reservation-chat.fixture.js";
import type { FormChatAdapter } from "./form-chat-adapter.js";
import {
  EDIT_DRAFT,
  EDIT_FIXTURES,
  EDIT_REJECTED,
  GUEST_DRAFT,
  GUEST_FIXTURES,
  GUEST_REJECTED,
  WALK_IN_DRAFT,
  WALK_IN_FIXTURES,
  WALK_IN_REJECTED,
  scoreFixtures,
  type ChatFixture,
  type RejectedFixture,
} from "./other-forms-chat.fixture.js";

const table = (id: string, capacity: number) =>
  ({
    id,
    name: id,
    capacity,
    minCovers: 1,
    maxCovers: capacity,
    isActive: true,
    status: "AVAILABLE",
  }) as unknown as Table;

const TABLES = [table("t2", 2), table("t4", 4), table("t6", 6), table("t8", 8)];

function walkIn() {
  const setters = {
    setGuestName: vi.fn(),
    handlePartySizeChange: vi.fn(),
    setTableId: vi.fn(),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
    handlePick: vi.fn(),
  };
  const adapter = createWalkInChatAdapter({
    combinations: [],
    tables: TABLES,
    draft: WALK_IN_DRAFT,
    api: { guests: { get: vi.fn(async (id: string) => ({ id }) as Guest) } } as never,
    guestCache: new Map(),
    t: defaultT,
    ...setters,
  });
  return { adapter, setters };
}

function edit() {
  const setters = {
    setFormValue: vi.fn(),
    setTableId: vi.fn(),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
  };
  const adapter = createEditReservationChatAdapter({
    tables: TABLES,
    draft: EDIT_DRAFT,
    t: defaultT,
    formatLocalTime: (hhmm) => hhmm,
    isEndNextDay: () => false,
    endFor: () => undefined,
    ...setters,
  });
  return { adapter, setters };
}

function guest() {
  const setters = { setField: vi.fn(), setExtras: vi.fn() };
  const adapter = createGuestDrawerChatAdapter({ draft: GUEST_DRAFT, t: defaultT, ...setters });
  return { adapter, setters };
}

const FORMS = [
  ["walk-in", walkIn, WALK_IN_DRAFT, WALK_IN_FIXTURES, WALK_IN_REJECTED, "walkIn"],
  ["edit-reservation", edit, EDIT_DRAFT, EDIT_FIXTURES, EDIT_REJECTED, "editReservation"],
  ["guest", guest, GUEST_DRAFT, GUEST_FIXTURES, GUEST_REJECTED, "guest"],
] as const satisfies ReadonlyArray<
  readonly [
    string,
    () => { adapter: FormChatAdapter; setters: Record<string, ReturnType<typeof vi.fn>> },
    Record<string, string>,
    readonly ChatFixture[],
    RejectedFixture,
    "walkIn" | "editReservation" | "guest",
  ]
>;

describe.each(FORMS)("%s fixtures", (_name, make, draft, fixtures, rejected, form) => {
  it("has ten phrasings, each stating at least one field", () => {
    expect(fixtures).toHaveLength(10);
    for (const { phrasing, expected } of fixtures) {
      expect(phrasing.length).toBeGreaterThan(3);
      expect(Object.keys(expected).length).toBeGreaterThan(0);
    }
  });

  it.each(fixtures.map((f) => [f.phrasing, f.expected] as const))(
    "the expected patch for %s passes the adapter",
    async (_phrasing, expected) => {
      const { adapter } = make();
      const out = await adapter.validate({ form, data: { ...expected } }, { draft });
      expect(out).toEqual({ kind: "applied", data: expected });
    }
  );

  it("shows the reason for a rejected patch and applies nothing", async () => {
    const { adapter, setters } = make();
    const out = await adapter.validate({ form, data: { ...rejected.patch } }, { draft });
    expect(out.kind).toBe("rejected");
    const errors = out.kind === "rejected" ? out.errors : {};
    expect(Object.keys(errors)).toContain(rejected.field);
    expect(errors[rejected.field]).toContain(rejected.reason);
    for (const setter of Object.values(setters)) expect(setter).not.toHaveBeenCalled();
  });

  it("scores 10 of 10 on exact patches and 8 of 10 at the line, not 7", () => {
    const exact = fixtures.map((f) => ({ ...f.expected }));
    expect(scoreFixtures(fixtures, exact)).toEqual({ matched: 10, total: 10, pass: true });
    const eight = [...exact.slice(0, FIXTURE_PASS_THRESHOLD), null, null];
    expect(scoreFixtures(fixtures, eight).pass).toBe(true);
    const seven = [...exact.slice(0, 7), null, null, null];
    expect(scoreFixtures(fixtures, seven).pass).toBe(false);
    const extra = exact.map((p, i) => (i === 0 ? { ...p, notes: "x" } : p));
    expect(scoreFixtures(fixtures, extra).matched).toBe(9);
  });
});
