import { describe, expect, it } from "vitest";
import { describeV2Refusal, parseV2Conflict } from "./conflict-v2.js";

describe("parseV2Conflict", () => {
  it("parses cannot_modify_closed_date issues", () => {
    const error = {
      problemDetails: {
        status: 422,
        code: "invalid-config",
        issues: [{ code: "cannot_modify_closed_date", message: "Date is already closed." }],
      },
    };
    expect(parseV2Conflict(error)).toEqual({
      kind: "cannot_modify_closed_date",
      message: "Date is already closed.",
    });
  });

  it("defaults missing message to empty string on cannot_modify_closed_date", () => {
    expect(
      parseV2Conflict({
        problemDetails: { code: "invalid-config", issues: [{ code: "cannot_modify_closed_date" }] },
      })
    ).toEqual({ kind: "cannot_modify_closed_date", message: "" });
  });

  it("returns null for malformed problemDetails shapes", () => {
    expect(parseV2Conflict(null)).toBeNull();
    expect(parseV2Conflict({})).toBeNull();
    expect(parseV2Conflict({ problemDetails: null })).toBeNull();
    expect(parseV2Conflict({ problemDetails: { code: "other-error", issues: [] } })).toBeNull();
    expect(parseV2Conflict({ problemDetails: { code: "invalid-config" } })).toBeNull();
    expect(
      parseV2Conflict({ problemDetails: { code: "invalid-config", issues: "not-an-array" } })
    ).toBeNull();
    expect(
      parseV2Conflict({
        problemDetails: {
          code: "invalid-config",
          issues: [{ code: "exception_conflict", exceptionIds: "bad" }],
        },
      })
    ).toBeNull();
    expect(
      parseV2Conflict({
        problemDetails: {
          code: "invalid-config",
          issues: [{ code: "block_conflict", blockIds: "bad" }],
        },
      })
    ).toBeNull();
  });
});

describe("describeV2Refusal", () => {
  it("prefers problemDetails.issues[0].message first", () => {
    const error = {
      problemDetails: {
        detail: "Generic detail.",
        issues: [{ message: "Specific issue message." }],
      },
    };
    expect(describeV2Refusal(error, "Fallback message")).toBe("Specific issue message.");
  });

  it("falls back to problemDetails.detail when no issue message is present", () => {
    const error = {
      problemDetails: {
        detail: "Problem detail text.",
        issues: [{}],
      },
    };
    expect(describeV2Refusal(error, "Fallback message")).toBe("Problem detail text.");
  });

  it("falls back to describeApiError detail for network errors when problemDetails is absent", () => {
    const result = describeV2Refusal(new TypeError("Failed to fetch"), "Fallback message");
    expect(result).toBeTruthy();
    expect(result).not.toBe("Failed to fetch");
    expect(result).not.toBe("Fallback message");
  });

  it("returns problemDetails.detail on ApiClientError-shaped validation error without issues", () => {
    const error = {
      category: "validationError",
      problemDetails: { detail: "Start date must be before end date." },
    };
    expect(describeV2Refusal(error, "Fallback message")).toBe(
      "Start date must be before end date."
    );
  });
});
