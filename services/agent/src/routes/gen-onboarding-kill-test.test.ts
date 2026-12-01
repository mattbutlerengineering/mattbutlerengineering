import { describe, it, expect } from "vitest";
import {
  formatKillTestTable,
  killTestDecision,
  sameZoneRules,
  scoreKillTestTurn,
} from "./gen-onboarding-kill-test.js";
import { KILL_TEST_PHRASINGS } from "./gen-onboarding-kill-test.fixture.js";

const LISBON = { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" };

function patchLine(data: Record<string, string>): unknown {
  return { type: "onboarding_patch", patch: { step: "locationTime", data } };
}

const TOOL_DONE = { type: "tool_status", tool: "propose_onboarding_patch", status: "complete" };

describe("scoreKillTestTurn", () => {
  it("scores a patch with the expected zone as correct", () => {
    expect(scoreKillTestTurn([patchLine(LISBON), TOOL_DONE], LISBON, false)).toEqual({
      outcome: "correct",
      proposed: LISBON,
      note: "",
    });
  });

  it("scores a patch with a different zone as wrong", () => {
    const turn = scoreKillTestTurn([patchLine({ ianaTimezone: "Europe/Paris" })], LISBON, false);
    expect(turn.outcome).toBe("wrong");
    expect(turn.proposed).toEqual({ ianaTimezone: "Europe/Paris" });
  });

  it("accepts a zone with identical rules", () => {
    const expected = { ianaTimezone: "America/Toronto" };
    const turn = scoreKillTestTurn(
      [patchLine({ ianaTimezone: "America/New_York" })],
      expected,
      false
    );
    expect(turn.outcome).toBe("correct");
  });

  it("scores a patch without a zone as wrong", () => {
    expect(scoreKillTestTurn([patchLine({ currencyCode: "EUR" })], LISBON, false).outcome).toBe(
      "wrong"
    );
  });

  it("scores a tool call the validator refused as rejected", () => {
    expect(scoreKillTestTurn([TOOL_DONE, { type: "text", content: "Hmm" }], LISBON, false)).toEqual(
      { outcome: "rejected", proposed: null, note: "tool call refused by validation" }
    );
  });

  it("scores a failed generation as rejected", () => {
    expect(scoreKillTestTurn([{ $genError: "boom" }], LISBON, false).outcome).toBe("rejected");
  });

  it("scores a follow-up question as correct only for an ambiguous phrasing", () => {
    const asked = [{ type: "text", content: "Which city?" }];
    expect(scoreKillTestTurn(asked, LISBON, true)).toEqual({
      outcome: "correct",
      proposed: null,
      note: "asked a follow-up",
    });
    expect(scoreKillTestTurn(asked, LISBON, false).outcome).toBe("wrong");
  });

  it("uses the last patch when the turn proposes more than one", () => {
    const turn = scoreKillTestTurn(
      [patchLine({ ianaTimezone: "Europe/Paris" }), patchLine(LISBON)],
      LISBON,
      false
    );
    expect(turn.outcome).toBe("correct");
  });
});

describe("sameZoneRules", () => {
  it("matches identical zones and rule-equivalent aliases, not different offsets", () => {
    expect(sameZoneRules("Europe/Paris", "Europe/Paris")).toBe(true);
    expect(sameZoneRules("America/Toronto", "America/New_York")).toBe(true);
    expect(sameZoneRules("America/Chicago", "America/Los_Angeles")).toBe(false);
    expect(sameZoneRules("Pacific/Honolulu", "America/Los_Angeles")).toBe(false);
  });

  it("is false for a zone Intl does not know", () => {
    expect(sameZoneRules("Mars/Olympus", "Europe/Paris")).toBe(false);
  });
});

describe("killTestDecision", () => {
  it("passes at two failures and kills at three", () => {
    const two = [...Array<string>(8).fill("correct"), "wrong", "rejected"] as const;
    expect(killTestDecision(two as never)).toEqual({ failures: 2, total: 10, decision: "pass" });
    const three = [...Array<string>(7).fill("correct"), "wrong", "wrong", "rejected"] as const;
    expect(killTestDecision(three as never)).toEqual({ failures: 3, total: 10, decision: "kill" });
  });

  it("refuses to decide on anything but ten turns", () => {
    expect(() => killTestDecision(["correct"])).toThrow(/10/);
  });
});

describe("kill-test fixture ambiguity", () => {
  it("marks only the city-less phrasing as ambiguous", () => {
    const ambiguous = KILL_TEST_PHRASINGS.filter((p) => p.ambiguous).map((p) => p.phrasing);
    expect(ambiguous).toEqual(["Central time please"]);
  });
});

describe("formatKillTestTable", () => {
  it("renders one markdown row per phrasing with the proposed patch and outcome", () => {
    const table = formatKillTestTable([
      {
        phrasing: "We're in Lisbon",
        expected: LISBON,
        turn: { outcome: "correct", proposed: LISBON, note: "" },
      },
      {
        phrasing: "Central time please",
        expected: { ianaTimezone: "America/Chicago" },
        turn: { outcome: "correct", proposed: null, note: "asked a follow-up" },
      },
    ]);
    expect(table.split("\n")).toEqual([
      "| # | Phrasing | Expected | Proposed patch | Outcome |",
      "| --- | --- | --- | --- | --- |",
      "| 1 | We're in Lisbon | Europe/Lisbon, EUR | Europe/Lisbon, EUR | correct |",
      "| 2 | Central time please | America/Chicago | (none) | correct (asked a follow-up) |",
    ]);
  });
});
