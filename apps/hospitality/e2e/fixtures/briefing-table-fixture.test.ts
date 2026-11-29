import { describe, expect, it } from "vitest";
import { BriefingEntrySchema } from "@mbe/types/schemas";
import { buildBriefingTableFixture } from "../api-mocks.js";

/**
 * `BriefingClient.list` validates the answer (#9657), so a mocked briefing entry with a partial
 * table or guest fails in the browser with "Couldn't load tonight's briefing." The Playwright
 * specs cannot run without Auth0 credentials; this pins the shared table fixture to the schema.
 */
describe("buildBriefingTableFixture", () => {
  it("builds a table that a briefing entry accepts", () => {
    const entry = {
      id: "dinner",
      date: "2026-06-19",
      startTime: "2026-06-19T18:30:00.000Z",
      endTime: "2026-06-19T19:30:00.000Z",
      partySize: 2,
      status: "CONFIRMED",
      notes: null,
      cancellationReason: null,
      cancellationNote: null,
      guestName: "Priya Shah",
      guestId: "gst_dinner",
      userId: null,
      occasion: "anniversary",
      seatingPreference: null,
      tableId: "tbl_e2e_001",
      table: buildBriefingTableFixture(),
      venueId: "ven_e2e_001",
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
      guest: {
        id: "gst_dinner",
        name: "Priya Shah",
        lastVisit: null,
        notes: null,
        staffNotes: [],
        communicationPreference: null,
        visitCount: 1,
        dietaryRestrictions: null,
        tags: [],
      },
    };

    expect(BriefingEntrySchema.safeParse(entry).success).toBe(true);
  });
});
