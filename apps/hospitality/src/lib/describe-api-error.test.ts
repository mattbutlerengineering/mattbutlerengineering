import { afterEach, describe, it, expect } from "vitest";
import { ApiClientError } from "@mbe/api-client";
import esMX from "../i18n/catalogs/es-MX.json";
import frCA from "../i18n/catalogs/fr-CA.json";
import { browserDeps, createLocaleRuntime, localeRuntime } from "../i18n/runtime.js";
import {
  describeApiError,
  describeBookingError,
  describeGuestApiError,
  ERROR_COPY,
} from "./describe-api-error.js";

const PATH = "/api/v1/reservations/walk-in";

function apiError(status: number, detail = "", title = "Error"): ApiClientError {
  return new ApiClientError({ type: "about:blank", title, status, detail }, "POST", PATH);
}

describe("describeApiError", () => {
  describe("one house sentence per ApiClientError category", () => {
    it.each([
      [500, "serverError", true, "retry"],
      [503, "serverError", true, "retry"],
      [429, "rateLimited", true, "retry"],
      [409, "conflict", false, "edit"],
      [422, "validationError", false, "edit"],
      [400, "badRequest", false, "edit"],
      [401, "unauthorized", false, "sign-in"],
      [403, "forbidden", false, "none"],
      [404, "notFound", false, "refresh"],
      [418, "unknown", true, "retry"],
    ] as const)("%i → %s", (status, category, retryable, recovery) => {
      const error = apiError(status);

      expect(describeApiError(error)).toEqual({
        category,
        detail: ERROR_COPY[category].detail,
        retryable,
        recovery,
        raw: error.message,
      });
    });

    it("recognises an ApiClientError by shape, so a mocked @mbe/api-client still categorises", () => {
      const shaped = Object.assign(new Error(`POST ${PATH} failed: 409 `), {
        name: "ApiClientError",
        category: "conflict",
        problemDetails: { type: "about:blank", title: "Conflict", status: 409, detail: "" },
      });

      expect(describeApiError(shaped).category).toBe("conflict");
      expect(describeApiError(shaped).detail).toBe(ERROR_COPY.conflict.detail);
    });
  });

  describe("a booking the venue's rules refuse (#15132)", () => {
    const refusal = (extension: object) =>
      new ApiClientError(
        {
          type: "about:blank",
          title: "Outside Availability",
          status: 422,
          detail: "Server sentence.",
          ...extension,
        } as never,
        "PATCH",
        PATH
      );
    const inSpanish = async (error: unknown) => {
      await localeRuntime.changeLocale("es-MX");
      const { detail } = describeApiError(error);
      await localeRuntime.changeLocale("en-US");
      return detail;
    };

    it("gives the reason in the staff member's language", async () => {
      const error = refusal({ code: "outside-availability", reason: "outside_service" });
      expect(await inSpanish(error)).toBe(esMX.newReservation.check.reason.outside_service);
    });

    it("keeps the venue's own note as written", async () => {
      const error = refusal({
        code: "outside-availability",
        reason: "closed",
        guestMessage: "Private party tonight.",
      });
      expect(await inSpanish(error)).toBe("Private party tonight.");
    });

    it("names every limit the booking is past", () => {
      const error = refusal({ code: "soft-limit", limits: ["pacing", "party_size"] });
      expect(describeApiError(error).detail).toBe(
        "Past a booking limit: over the pacing limit, outside the party sizes taken at this time."
      );
    });

    it("falls back to the server's sentence for a reason this version doesn't know", () => {
      const error = refusal({ code: "outside-availability", reason: "brand_new" });
      expect(describeApiError(error).detail).toBe("Server sentence.");
    });
  });

  it("tells staff what to do about a deposit that blocks a new party size (#15133)", () => {
    const held = new ApiClientError(
      {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Server sentence.",
        code: "PARTY_SIZE_DEPOSIT_HELD",
      } as never,
      "PATCH",
      PATH
    );
    expect(describeApiError(held).detail).toBe(
      "This booking's deposit is priced per person, so its party size can't be changed. Cancel the booking and make a new one for the right number of guests."
    );
  });

  it("words a coded staff refusal in the staff member's language (#15133)", async () => {
    const taken = new ApiClientError(
      {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Time slot has a conflict with an existing reservation or hold",
        code: "slot-taken",
      } as never,
      "PATCH",
      PATH
    );
    expect(describeApiError(taken).detail).toBe(
      "That table is already booked or held at that time. Pick another table or time."
    );
    await localeRuntime.changeLocale("fr-CA");
    const { detail } = describeApiError(taken);
    await localeRuntime.changeLocale("en-US");
    expect(detail).toBe(frCA.staffRefusal["slot-taken"]);
  });

  describe("problemDetails.detail precedence", () => {
    it.each([409, 422, 400])(
      "%i shows problemDetails.detail verbatim when it is non-empty",
      (status) => {
        const described = describeApiError(
          apiError(status, "Table 3 was just taken by another host.")
        );

        expect(described.detail).toBe("Table 3 was just taken by another host.");
        expect(described.retryable).toBe(false);
        expect(described.recovery).toBe("edit");
      }
    );

    it("does not let other categories borrow problemDetails.detail", () => {
      expect(describeApiError(apiError(500, "ECONNREFUSED 10.0.0.4:5432")).detail).toBe(
        ERROR_COPY.serverError.detail
      );
      expect(describeApiError(apiError(404, "Reservation res_1 not found")).detail).toBe(
        ERROR_COPY.notFound.detail
      );
    });

    it.each(["", "   ", "409", "undefined"])(
      "falls back to the house sentence when problemDetails.detail is %j",
      (detail) => {
        expect(describeApiError(apiError(409, detail)).detail).toBe(ERROR_COPY.conflict.detail);
      }
    );
  });

  describe("only booking screens talk about bookings (#15542)", () => {
    const BOOKING_WORDS = /reservation|reservaci|réservation|party size|table/i;

    it.each([404, 409, 422, 400])("the default sentence for a %i names no booking", (status) => {
      expect(describeApiError(apiError(status)).detail).not.toMatch(BOOKING_WORDS);
    });

    it.each([
      [404, "That reservation's gone — it may have been cancelled or moved. Refreshing the grid."],
      [409, "Someone got there first — that table or time was just taken. Pick another."],
      [422, "Something in the form didn't pass. Check party size, time and table."],
      [400, "Something in the form didn't pass. Check party size, time and table."],
      [500, "The reservations service hit a snag. Try again in a moment."],
    ])("a booking screen keeps its own wording for a %i", (status, sentence) => {
      expect(describeBookingError(apiError(status)).detail).toBe(sentence);
    });

    it("a booking screen still shows the server's own sentence for a refusal", () => {
      expect(describeBookingError(apiError(409, "Table 3 was just taken.")).detail).toBe(
        "Table 3 was just taken."
      );
    });
  });

  describe("the two non-HTTP cases", () => {
    it("network: a TypeError (fetch failed after the client's retries) is retryable", () => {
      expect(describeApiError(new TypeError("Failed to fetch"))).toEqual({
        category: "network",
        detail: ERROR_COPY.network.detail,
        retryable: true,
        recovery: "retry",
        raw: "Failed to fetch",
      });
    });

    it.each(["TimeoutError", "AbortError"])("timeout: a DOMException named %s", (name) => {
      const described = describeApiError(new DOMException("signal timed out", name));

      expect(described.category).toBe("timeout");
      expect(described.detail).toBe(ERROR_COPY.timeout.detail);
      expect(described.retryable).toBe(true);
      expect(described.recovery).toBe("retry");
      expect(described.raw).toBe("signal timed out");
    });
  });

  describe("everything else is unknown, and nothing throws", () => {
    it.each([
      undefined,
      null,
      "boom",
      42,
      { code: "E_WEIRD" },
      new Error("plain"),
      new RangeError("r"),
    ])("%s → unknown", (thrown) => {
      const described = describeApiError(thrown);

      expect(described.category).toBe("unknown");
      expect(described.detail).toBe(ERROR_COPY.unknown.detail);
      expect(described.retryable).toBe(true);
      expect(described.recovery).toBe("retry");
      expect(typeof described.raw).toBe("string");
    });

    it("raw is the original message for Errors, the message field of a plain object, else String(value)", () => {
      expect(describeApiError(new Error("plain")).raw).toBe("plain");
      expect(describeApiError({ message: "from a plain object" }).raw).toBe("from a plain object");
      expect(describeApiError("boom").raw).toBe("boom");
      expect(describeApiError(42).raw).toBe("42");
    });
  });

  it("raw keeps api-client's `<METHOD> <path> failed: <status>` line and detail never does — the E2E `/failed: 500/` negative oracles depend on this shape", () => {
    const failed = new ApiClientError(
      { type: "about:blank", title: "Internal Server Error", status: 500, detail: "" },
      "PATCH",
      "/api/v1/users/usr_e2e_001"
    );
    const description = describeApiError(failed);
    expect(failed.message).toMatch(/^PATCH \/api\/v1\/users\/usr_e2e_001 failed: 500\b/);
    expect(description.raw).toBe(failed.message);
    expect(description.detail).not.toMatch(/failed: 500/);
  });

  it("never puts undefined or a bare status code in detail (B1.1, B1.2)", () => {
    const thrown: unknown[] = [
      ...[400, 401, 403, 404, 409, 418, 422, 429, 500, 503].map((status) => apiError(status)),
      apiError(409, "409"),
      apiError(422, "undefined"),
      new TypeError("Failed to fetch"),
      new DOMException("t", "TimeoutError"),
      undefined,
      "boom",
    ];

    for (const value of thrown) {
      const { detail } = describeApiError(value);
      expect(detail.trim().length).toBeGreaterThan(0);
      expect(detail).not.toMatch(/undefined/);
      expect(detail).not.toMatch(/\b\d{3}\b/);
    }
  });

  it("every sentence, verbatim from ux.md § Copy (NF TONE)", () => {
    const sentences = Object.fromEntries(
      Object.entries(ERROR_COPY).map(([category, row]) => [category, row.detail])
    );

    expect(sentences).toMatchInlineSnapshot(`
      {
        "badRequest": "Something you entered didn't pass. Check it, then try again.",
        "conflict": "Someone else changed this first. Refresh, then try again.",
        "forbidden": "That's above your role. Ask a manager to make this change.",
        "network": "Can't reach the reservations service. Check the venue's connection, then try again.",
        "notFound": "That's no longer here. It may have been removed or changed. Refresh to see the latest.",
        "rateLimited": "Too many requests at once. Give it a few seconds, then try again.",
        "serverError": "The reservations service hit a snag. Try again in a moment.",
        "timeout": "That took too long. The service didn't answer in time — try again.",
        "unauthorized": "Your session ended. Sign in again to keep working.",
        "unknown": "Something went wrong. Try again — if it keeps happening, tell your manager.",
        "validationError": "Something you entered didn't pass. Check it, then try again.",
      }
    `);
  });

  describe("resolves through the catalog in the language in effect at call time (#8036)", () => {
    afterEach(async () => {
      await localeRuntime.changeLocale("en-US");
    });

    it.each([
      ["es-MX", /^No se puede conectar con el servicio de reservaciones/],
      ["fr-CA", /^Impossible de joindre le service de réservations/],
    ] as const)("%s speaks its own language and en-US does not leak", async (tag, pattern) => {
      await localeRuntime.changeLocale(tag);

      const network = describeApiError(new TypeError("Failed to fetch"));
      expect(network.detail).toMatch(pattern);

      const catalog = tag === "es-MX" ? esMX : frCA;
      for (const status of [400, 401, 403, 404, 409, 418, 422, 429, 500]) {
        const { category, detail } = describeApiError(apiError(status));
        expect(detail).toBe(catalog.apiError[category]);
        expect(detail).not.toBe(ERROR_COPY[category].detail);
      }
      expect(describeApiError(new DOMException("t", "TimeoutError")).detail).toBe(
        catalog.apiError.timeout
      );
      expect(describeApiError(undefined).detail).toBe(catalog.apiError.unknown);
    });

    it("a guest's own runtime wins over the dashboard's language when its `t` is passed", async () => {
      await localeRuntime.changeLocale("fr-CA");
      const widget = createLocaleRuntime({
        ...browserDeps,
        setDocumentLang: () => {},
        storageKey: "mbe-booking-widget-locale",
      });
      await widget.changeLocale("en-US");

      const error = new TypeError("Failed to fetch");
      expect(describeApiError(error, widget.i18n.t).detail).toBe(ERROR_COPY.network.detail);
      expect(describeApiError(error).detail).toBe(frCA.apiError.network);
    });
  });

  // Any of these can follow a write the server committed: a gateway cannot know, and neither can we.
  it.each(["network", "timeout", "serverError", "unknown"] as const)(
    "%s does not say the attempt changed nothing (#8032)",
    (category) => {
      expect(ERROR_COPY[category].detail).not.toMatch(/nothing was changed|didn't go through/i);
    }
  );
});

describe("describeGuestApiError (#14645)", () => {
  const STAFF_WORDS = /manager|venue's connection|reservations service|grid|your role/i;

  it.each([
    ["offline", new TypeError("Failed to fetch"), /check your internet connection/i],
    ["an unknown failure", new Error("boom"), /contact the venue/i],
    ["not found", apiError(404), /couldn’t find this/i],
    ["refused", apiError(403), /can’t be done online/i],
    ["a server failure", apiError(500), /on our side/i],
    ["a conflict with no reason", apiError(409), /someone got there first/i],
  ])("words %s for a guest", (_name, error, text) => {
    const { detail } = describeGuestApiError(error);
    expect(detail).toMatch(text);
    expect(detail).not.toMatch(STAFF_WORDS);
  });

  it("keeps everything else the staff description has", () => {
    const { detail: _guest, ...guest } = describeGuestApiError(apiError(429));
    const { detail: _staff, ...staff } = describeApiError(apiError(429));
    expect(guest).toEqual(staff);
  });

  it("still shows the server's own reason for a refusal the guest can act on", () => {
    expect(describeGuestApiError(apiError(409, "This time was just taken.")).detail).toBe(
      "This time was just taken."
    );
  });

  describe("in the guest's language (#14783)", () => {
    afterEach(() => localeRuntime.changeLocale("en-US"));

    const coded = (code: string, detail: string) =>
      new ApiClientError(
        { type: "about:blank", title: "Bad Request", status: 400, detail, code },
        "POST",
        PATH
      );

    it.each([
      ["es-MX", esMX.guestApiError],
      ["fr-CA", frCA.guestApiError],
    ] as const)("never shows the server's English in %s", async (locale, copy) => {
      await localeRuntime.changeLocale(locale);
      const taken = describeGuestApiError(apiError(409, "Time slot is no longer available"));
      expect(taken.detail).toBe(copy.conflict);
      expect(taken.raw).toContain("Time slot is no longer available");
      expect(
        describeGuestApiError(coded("INVALID_GUEST_PHONE", "Enter a valid phone number.")).detail
      ).toBe(copy.invalidPhone);
      expect(
        describeGuestApiError(
          coded("CONTACT_REQUIRED", "This venue requires an email address to book.")
        ).detail
      ).toBe(copy.contactRequired);
      expect(
        describeGuestApiError(
          coded("MEMBER_CAP_REACHED", "This member has reached the weekly limit for early bookings")
        ).detail
      ).toBe(copy.memberCap);
    });

    const gate = (extra: object) =>
      new ApiClientError(
        {
          type: "about:blank",
          title: "Outside Availability",
          status: 422,
          detail: "The venue is closed at this time.",
          code: "outside-availability",
          ...extra,
        },
        "POST",
        PATH
      );

    it("says the time is not available, and passes on the venue's own words", async () => {
      await localeRuntime.changeLocale("es-MX");
      expect(describeGuestApiError(gate({})).detail).toBe(esMX.guestApiError.timeUnavailable);
      const wedding = { detail: "Cerrado por una boda", guestMessage: "Cerrado por una boda" };
      expect(describeGuestApiError(gate(wedding)).detail).toBe("Cerrado por una boda");
      expect(
        describeGuestApiError(gate({ code: "soft-limit", detail: "This booking is late." })).detail
      ).toBe(esMX.guestApiError.timeUnavailable);
    });

    it("keeps the server's exact reason in British English", async () => {
      await localeRuntime.changeLocale("en-GB");
      expect(
        describeGuestApiError(
          coded("CONTACT_REQUIRED", "This venue requires an email address to book.")
        ).detail
      ).toBe("This venue requires an email address to book.");
    });
  });

  // PaymentStep.tsx is payment code: it changes in a pull request of its own.
  it("is what every guest screen uses", () => {
    const sources = import.meta.glob<string>(
      [
        "../components/booking-widget/*.{ts,tsx}",
        "../pages/PublicBookingCheckoutPage.tsx",
        "../pages/ProposalAccept.tsx",
        "!../**/*.test.*",
        "!../components/booking-widget/PaymentStep.tsx",
      ],
      { query: "?raw", import: "default", eager: true }
    );
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    const staffWorded = Object.entries(sources)
      .filter(([, source]) => source.includes("describeApiError"))
      .map(([path]) => path);
    expect(staffWorded).toEqual([]);
  });
});
