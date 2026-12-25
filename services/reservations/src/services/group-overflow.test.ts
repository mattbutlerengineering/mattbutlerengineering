import { describe, expect, it, vi } from "vitest";
import {
  MAX_OVERFLOW_SIBLINGS,
  createGroupOverflowService,
  type GroupOverflowDeps,
} from "./group-overflow.js";

interface Sibling {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
}

const sibling = (id: string): Sibling => ({
  id,
  name: `Venue ${id}`,
  slug: `venue-${id}`,
  ianaTimezone: "UTC",
});

const slot = (time: string, available = true) => ({ time, available });

function build(overrides: Partial<GroupOverflowDeps> = {}) {
  const contexts: string[] = [];
  const deps: GroupOverflowDeps = {
    listGroupVenues: vi.fn().mockResolvedValue([sibling("p"), sibling("a"), sibling("b")]),
    isEmergencyClosed: vi.fn().mockResolvedValue(false),
    getDayAvailability: vi.fn().mockResolvedValue({ slots: [slot("2026-06-15T19:00:00.000Z")] }),
    runWithVenueContext: vi.fn(async (venueId: string, fn: () => Promise<unknown>) => {
      contexts.push(venueId);
      return fn();
    }) as unknown as GroupOverflowDeps["runWithVenueContext"],
    ...overrides,
  };
  return { deps, contexts, service: createGroupOverflowService(deps) };
}

const enabled = { crossVenueOverflowEnabled: true, overflowWindowMinutes: 60 };
const input = (settings: unknown, extra: Record<string, unknown> = {}) => ({
  primaryVenueId: "p",
  venueGroupId: "g1",
  groupSettings: settings,
  date: "2026-06-15",
  partySize: 2,
  ...extra,
});

describe("groupOverflowService.find (#13701)", () => {
  it("returns no siblings and never queries when the venue has no group", async () => {
    const { service, deps } = build();
    expect(await service.find({ ...input(enabled), venueGroupId: null })).toEqual([]);
    expect(deps.listGroupVenues).not.toHaveBeenCalled();
  });

  it("returns no siblings when overflow is disabled or settings are absent", async () => {
    const { service, deps } = build();
    expect(await service.find(input({ crossVenueOverflowEnabled: false }))).toEqual([]);
    expect(await service.find(input(null))).toEqual([]);
    expect(deps.getDayAvailability).not.toHaveBeenCalled();
  });

  it("excludes the primary venue and runs each sibling in its own venue context", async () => {
    const { service, contexts } = build();
    const result = await service.find(input(enabled));
    expect(result.map((s) => s.slug)).toEqual(["venue-a", "venue-b"]);
    expect(contexts).toEqual(["a", "b"]);
  });

  it("excludes emergency-closed siblings and closed or paused dates", async () => {
    const { service } = build({
      isEmergencyClosed: vi.fn(async (id: string) => id === "a"),
      getDayAvailability: vi.fn().mockResolvedValue({
        slots: [slot("2026-06-15T19:00:00.000Z")],
        closure: { message: "x" },
      }),
    });
    expect(await service.find(input(enabled))).toEqual([]);

    const paused = build({
      getDayAvailability: vi.fn().mockResolvedValue({
        slots: [slot("2026-06-15T19:00:00.000Z")],
        bookingPaused: { message: "paused" },
      }),
    });
    expect(await paused.service.find(input(enabled))).toEqual([]);
  });

  it("omits siblings with no open slots and returns only the time of each open slot", async () => {
    const { service } = build({
      getDayAvailability: vi
        .fn()
        .mockResolvedValueOnce({ slots: [slot("2026-06-15T18:00:00.000Z", false)] })
        .mockResolvedValueOnce({
          slots: [slot("2026-06-15T19:00:00.000Z"), slot("2026-06-15T20:00:00.000Z", false)],
        }),
    });
    expect(await service.find(input(enabled))).toEqual([
      { name: "Venue b", slug: "venue-b", slots: [{ time: "2026-06-15T19:00:00.000Z" }] },
    ]);
  });

  it("keeps only slots within ±overflowWindowMinutes of the preferred time", async () => {
    const { service } = build({
      listGroupVenues: vi.fn().mockResolvedValue([sibling("p"), sibling("a")]),
      getDayAvailability: vi.fn().mockResolvedValue({
        slots: [
          slot("2026-06-15T17:30:00.000Z"),
          slot("2026-06-15T18:00:00.000Z"),
          slot("2026-06-15T19:00:00.000Z"),
          slot("2026-06-15T20:00:00.000Z"),
          slot("2026-06-15T20:30:00.000Z"),
        ],
      }),
    });
    const result = await service.find(input(enabled, { preferredTime: "19:00" }));
    expect(result[0]?.slots.map((s) => s.time)).toEqual([
      "2026-06-15T18:00:00.000Z",
      "2026-06-15T19:00:00.000Z",
      "2026-06-15T20:00:00.000Z",
    ]);
  });

  it("queries at most MAX_OVERFLOW_SIBLINGS siblings", async () => {
    const many = Array.from({ length: 9 }, (_, i) => sibling(`s${i}`));
    const { service, deps } = build({
      listGroupVenues: vi.fn().mockResolvedValue([sibling("p"), ...many]),
    });
    const result = await service.find(input(enabled));
    expect(result).toHaveLength(MAX_OVERFLOW_SIBLINGS);
    expect(deps.getDayAvailability).toHaveBeenCalledTimes(MAX_OVERFLOW_SIBLINGS);
  });

  it("skips a sibling whose lookup throws instead of failing the search", async () => {
    const { service } = build({
      getDayAvailability: vi
        .fn()
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce({ slots: [slot("2026-06-15T19:00:00.000Z")] }),
    });
    expect((await service.find(input(enabled))).map((s) => s.slug)).toEqual(["venue-b"]);
  });

  it("never leaks ids or other fields into the result", async () => {
    const { service } = build();
    const [first] = await service.find(input(enabled));
    expect(Object.keys(first!).sort()).toEqual(["name", "slots", "slug"]);
    expect(Object.keys(first!.slots[0]!)).toEqual(["time"]);
  });
});
