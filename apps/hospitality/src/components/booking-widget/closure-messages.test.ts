import { describe, expect, it } from "vitest";
import esMX from "../../i18n/catalogs/es-MX.json";
import { localeRuntime } from "../../i18n/runtime.js";
import { closureMessages } from "./closure-messages.js";

describe("closureMessages (#14787)", () => {
  it("words a closure with no message in the guest's language, and leaves the venue's own", () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX);
    const t = localeRuntime.i18n.getFixedT("es-MX");
    expect(closureMessages({ "2026-12-24": "Private event", "2026-12-25": null }, t)).toEqual({
      "2026-12-24": "Private event",
      "2026-12-25": esMX.bookingWidget.timeSlot.closedDefault,
    });
  });
});
