import { describe, it, expect } from "vitest";
import { projectMcpResult } from "./mcp-project.js";

const row = (i: number) => ({
  id: `res-${i}`,
  date: "2026-12-12",
  startTime: "2026-12-13T01:30:00.000Z",
  endTime: "2026-12-13T03:00:00.000Z",
  localTime: "8:30 PM",
  localDateTime: "Sat, Dec 12, 8:30 PM",
  partySize: 4,
  status: "CONFIRMED",
  notes: "n".repeat(500),
  guestName: "Guest",
  guestEmail: "g@example.com",
  guestPhone: "+12065550100",
  guestId: "guest-1",
  userId: "user-1",
  occasion: "ANNIVERSARY",
  seatingPreference: "WINDOW",
  tableId: "t1",
  table: { id: "t1", name: "Table 1", capacity: 4 },
  guest: { visitCount: 3 },
  createdAt: "2026-12-01T18:00:00.000Z",
  updatedAt: "2026-12-10T18:00:00.000Z",
});

describe("projectMcpResult", () => {
  it("drops contact and bookkeeping fields from a reservation result", () => {
    const out = projectMcpResult("lookup_reservation", { reservations: [row(1)] }) as {
      reservations: Record<string, unknown>[];
    };
    const [r] = out.reservations;
    for (const key of ["guestEmail", "guestPhone", "userId", "createdAt", "updatedAt"]) {
      expect(r).not.toHaveProperty(key);
    }
    expect(r).toMatchObject({ id: "res-1", guestName: "Guest", table: { name: "Table 1" } });
    // Without these an MCP client only has UTC times and can quote the wrong dinner time.
    expect(r).toMatchObject({ localTime: "8:30 PM", localDateTime: "Sat, Dec 12, 8:30 PM" });
    expect((r?.notes as string).length).toBe(200);
  });

  it("sets truncated and the count when a list hits its page cap", () => {
    const rows = Array.from({ length: 50 }, (_, i) => row(i));
    const out = projectMcpResult("list_today_reservations", { reservations: rows }) as Record<
      string,
      unknown
    >;
    expect(out.truncated).toBe(true);
    expect(out.count).toBe(50);
  });

  it("shows at most 50 rows of a longer list and says it was cut", () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(i));
    const out = projectMcpResult("lookup_reservation", { reservations: rows }) as {
      reservations: unknown[];
      truncated?: boolean;
      count: number;
    };
    expect(out.reservations).toHaveLength(50);
    expect(out.count).toBe(50);
    expect(out.truncated).toBe(true);
  });

  it("does not set truncated under the cap", () => {
    const out = projectMcpResult("list_today_reservations", {
      reservations: [row(1)],
    }) as Record<string, unknown>;
    expect(out.truncated).toBeUndefined();
    expect(out.count).toBe(1);
  });

  it("passes other tools and error results through unchanged", () => {
    const err = { error: "nope" };
    expect(projectMcpResult("lookup_reservation", err)).toBe(err);
    const other = { guests: [{ email: "x" }] };
    expect(projectMcpResult("search_guests", other)).toBe(other);
  });
});
