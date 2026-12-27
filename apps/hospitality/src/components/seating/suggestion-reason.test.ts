import { describe, it, expect } from "vitest";
import { suggestTables } from "@mbe/availability";
import { defaultT } from "../../i18n/default-t.js";
import { formatSuggestionReason } from "./suggestion-reason.js";

describe("formatSuggestionReason", () => {
  it("says a squeezed table is over capacity instead of showing negative spare seats", () => {
    const [suggestion] = suggestTables({
      tables: [
        {
          id: "t4",
          capacity: 4,
          minCovers: 1,
          maxCovers: 6,
          isActive: true,
          status: "AVAILABLE",
        },
      ],
      partySize: 6,
      at: new Date("2026-12-15T18:00:00Z"),
    });

    expect(formatSuggestionReason(defaultT, suggestion!)).toBe("Over capacity by 2 guests");
  });
});
