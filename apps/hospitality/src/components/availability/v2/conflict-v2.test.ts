import { ApiClientError } from "@mbe/api-client";
import type { ProblemDetails } from "@mbe/types";
import esMX from "../../../i18n/catalogs/es-MX.json";
import { localeRuntime } from "../../../i18n/runtime.js";
import { ERROR_COPY } from "../../../lib/describe-api-error.js";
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

describe("describeV2Refusal (#15123)", () => {
  const t = localeRuntime.i18n.t;
  const refusal = (status: number, extension: object) =>
    new ApiClientError({
      type: "about:blank",
      title: "x",
      status,
      detail: "The server's words.",
      ...extension,
    } as ProblemDetails);
  const invalid = (code: string, message = "Raw rule.") =>
    refusal(422, { code: "invalid-config", issues: [{ path: "a", code, message }] });

  it("explains a refused rule in the manager's language", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    const text = describeV2Refusal(invalid("overlap", "Overlaps (17:00 – 23:00)."), t);
    await localeRuntime.i18n.changeLanguage("en-US");
    expect(text).toBe("Este servicio se traslapa con otro. Cambia las horas de uno de ellos.");
  });

  it("names the venue's largest party (#15182)", () => {
    const issue = {
      path: "a",
      code: "party_range_exceeds_venue_max",
      message: "Party size maximum cannot exceed the venue maximum (8).",
    };
    const say = (extra: object) =>
      describeV2Refusal(
        refusal(422, { code: "invalid-config", issues: [{ ...issue, ...extra }] }),
        t
      );
    expect(say({ limit: 8 })).toBe("The largest party can't be more than the venue's maximum (8).");
    // A server from before the limit was sent apart still names it in its own sentence.
    expect(say({})).toBe(issue.message);
  });

  it("shows the server's sentence for a rule this version doesn't know", () => {
    expect(describeV2Refusal(invalid("brand_new_rule", "A new rule."), t)).toBe("A new rule.");
  });

  it("says a colleague saved first", () => {
    expect(describeV2Refusal(refusal(409, { code: "version-conflict" }), t)).toBe(
      "Availability changed since you opened this. We're loading the latest, so check your choices and save again."
    );
  });

  it("tells someone editing a rule how to get past a colleague's change to it", () => {
    expect(
      describeV2Refusal(refusal(409, { code: "version-conflict" }), t, { editing: true })
    ).toBe(
      "Availability changed since you opened this. Try saving again. If that's refused too, close this and open it again to see the change."
    );
  });

  it.each([
    [refusal(409, { code: "stranded-bookings" }), /bookings/],
    [invalid("strands_booking"), /bookings/],
    [invalid("cannot_cancel"), /couldn't be cancelled/],
  ])("explains a refusal over existing bookings in its own words", (error, words) => {
    const text = describeV2Refusal(error, t);
    expect(text).toMatch(words);
    expect(text).not.toMatch(/server's words|Raw rule/);
  });

  it("says what every other page says about a server error, not its raw text", () => {
    expect(describeV2Refusal(refusal(500, {}), t)).toBe(ERROR_COPY.serverError.detail);
    expect(describeV2Refusal(new TypeError("Failed to fetch"), t)).toBe(ERROR_COPY.network.detail);
  });

  it("keeps the server's sentence for a refusal without rules", () => {
    expect(describeV2Refusal(refusal(400, {}), t)).toBe("The server's words.");
  });
});
