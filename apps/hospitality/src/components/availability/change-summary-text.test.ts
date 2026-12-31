import { afterAll, describe, expect, it } from "vitest";
import type { AvailabilityChangeEntry, AvailabilityChangeSummary } from "@mbe/types";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { formatCalendarDate } from "../../utils/format.js";
import { changeSummaryText } from "./change-summary-text.js";

// Calendar dates are never zone-shifted, so none of this depends on the machine's zone.

const BASE = {
  id: "chg-1",
  actorId: "auth0|ana",
  at: "2026-10-25T18:00:00.000Z",
  kind: "config",
};

const change = (
  summary: string,
  detail?: AvailabilityChangeSummary["detail"]
): AvailabilityChangeSummary => ({ ...BASE, summary, ...(detail === undefined ? {} : { detail }) });

async function textOf(tag: "en-US" | "es-MX" | "fr-CA", c: AvailabilityChangeSummary) {
  if (tag === "es-MX") localeRuntime.i18n.addResourceBundle(tag, "translation", esMX, true, true);
  if (tag === "fr-CA") localeRuntime.i18n.addResourceBundle(tag, "translation", frCA, true, true);
  await localeRuntime.i18n.changeLanguage(tag);
  const format = {
    locale: tag,
    formatCalendarDate: (d: string, o: Intl.DateTimeFormatOptions) => formatCalendarDate(d, o, tag),
  } as unknown as VenueFormat;
  return changeSummaryText(c, format, localeRuntime.i18n.t);
}

afterAll(async () => {
  await localeRuntime.i18n.changeLanguage("en-US");
});

const CLOSURE = {
  code: "closure_saved",
  startsOn: "2026-12-24",
  endsOn: "2026-12-26",
  cancelled: 2,
  moved: 1,
  kept: 3,
};

describe("changeSummaryText from a code", () => {
  it("words a config save from its counts in each language", async () => {
    const c = change("Availability updated: 1 added, 0 changed, 2 removed", {
      code: "config_saved",
      added: 1,
      changed: 0,
      removed: 2,
    });
    expect(await textOf("en-US", c)).toBe("Availability updated: 1 added, 0 changed, 2 removed");
    expect(await textOf("es-MX", c)).toBe(
      "Disponibilidad actualizada · Agregados: 1 · Cambiados: 0 · Quitados: 2"
    );
    expect(await textOf("fr-CA", c)).toBe(
      "Disponibilités mises à jour : ajouts 1, modifications 0, retraits 2"
    );
  });

  it("words a closure with its dates and what became of the bookings", async () => {
    const c = change(
      "Closure saved for 2026-12-24 to 2026-12-26: 2 cancelled, 1 moved, 3 kept",
      CLOSURE
    );
    expect(await textOf("en-US", c)).toBe(
      "Closed Thu, Dec 24 to Sat, Dec 26: 2 bookings cancelled, 1 booking moved, and 3 bookings kept"
    );
    const es = await textOf("es-MX", c);
    expect(es).toMatch(/^Cerrado del jue/);
    expect(es).not.toContain("Closure");
    expect(await textOf("fr-CA", c)).toMatch(/^Fermé du jeu/);
  });

  it("words a close-early and a reopening through the history entry keys", async () => {
    const early = change("Closing early 2026-12-24: 0 cancelled, 0 moved, 0 kept", {
      ...CLOSURE,
      code: "close_early_saved",
      endsOn: "2026-12-24",
      cancelled: 0,
      moved: 0,
      kept: 0,
    });
    expect(await textOf("en-US", early)).toBe("Closed early Thu, Dec 24: no bookings affected");
    expect(await textOf("es-MX", early)).toMatch(/^Cierre anticipado jue/);
    const reopened = change("Closure reopened (2026-12-24)", {
      code: "closure_reopened",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
    });
    // A one-day rule is not open-ended, here and in a revert of it.
    expect(await textOf("en-US", reopened)).toBe("Reopened Thu, Dec 24");
    expect(await textOf("es-MX", reopened)).toMatch(/^Reabierto jue 24 de dic$/);
    expect(await textOf("fr-CA", reopened)).toMatch(/^Rouvert jeu\. 24 déc\.$/);
    expect(
      await textOf("en-US", { ...reopened, detail: { ...reopened.detail!, reverted: true } })
    ).toBe("Undone: Reopened Thu, Dec 24");
    const open = change("Closure reopened (2026-12-24)", {
      code: "closure_reopened",
      startsOn: "2026-12-24",
      endsOn: null,
    });
    expect(await textOf("en-US", open)).toBe("Reopened from Thu, Dec 24 onward");
  });

  it("words a regular-week change from its start date and weekdays, in each language", async () => {
    const friday = change(
      "Regular hours changed on Fri from 2026-11-06: 0 added, 1 changed, 0 removed",
      {
        code: "regular_week_changed",
        startsOn: "2026-11-06",
        weekdays: [5],
        added: 0,
        changed: 1,
        removed: 0,
      }
    );
    expect(await textOf("en-US", friday)).toBe("Changed regular hours from Nov 6: Fri");
    expect(await textOf("es-MX", friday)).toMatch(/^Horario habitual cambiado desde el 6 nov: vie/);
    expect(await textOf("fr-CA", friday)).toMatch(
      /^Heures habituelles modifiées dès le 6 nov\. : ven/
    );
    // Days read as runs, Monday first, so Sunday joins Saturday.
    const weekend = change("…", {
      code: "regular_week_changed",
      startsOn: "2026-11-06",
      weekdays: [0, 5, 6],
    });
    expect(await textOf("en-US", weekend)).toBe("Changed regular hours from Nov 6: Fri–Sun");
    // All seven read as the regular-week line and Schedules list say them.
    const week = change("…", {
      code: "regular_week_changed",
      startsOn: "2026-11-06",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    });
    expect(await textOf("en-US", week)).toBe("Changed regular hours from Nov 6: every day");
    expect(await textOf("fr-CA", week)).toMatch(/: tous les jours$/);
    expect(
      await textOf("en-US", { ...friday, detail: { ...friday.detail!, reverted: true } })
    ).toBe("Undone: Changed regular hours from Nov 6: Fri");
  });

  it("falls back to the English summary for a regular-week change missing its data, and for unknown codes", async () => {
    const noDays = change(
      "Regular hours changed on Fri from 2026-11-06: 0 added, 1 changed, 0 removed",
      {
        code: "regular_week_changed",
        startsOn: "2026-11-06",
      }
    );
    expect(await textOf("en-US", noDays)).toBe(noDays.summary);
    const unknown = change("Something a newer server says", {
      code: "week_rearranged",
      startsOn: "2026-11-06",
      weekdays: [5],
    });
    expect(await textOf("en-US", unknown)).toBe("Something a newer server says");
  });

  it("words each Tonight change, with plurals where it counts", async () => {
    const tonight = (detail: AvailabilityChangeSummary["detail"]) => change("Tonight: …", detail);
    expect(await textOf("es-MX", tonight({ code: "tonight_pause_online" }))).toBe(
      "Esta noche: reservas en línea en pausa"
    );
    expect(await textOf("en-US", tonight({ code: "tonight_block_tables", tables: 1 }))).toBe(
      "Tonight: 1 table blocked"
    );
    expect(await textOf("es-MX", tonight({ code: "tonight_block_tables", tables: 3 }))).toBe(
      "Esta noche: 3 mesas bloqueadas"
    );
    expect(await textOf("fr-CA", tonight({ code: "tonight_pacing", covers: 1 }))).toBe(
      "Ce soir : cadence réduite à 1 couvert"
    );
    expect(await textOf("es-MX", tonight({ code: "tonight_ended" }))).toBe(
      "Se terminó el cambio de esta noche"
    );
  });

  it("words a section delete's materialised closures in each language", async () => {
    const c = change("Section deleted: 1 closure now closes its tables", {
      code: "section_closure_materialised",
    });
    expect(await textOf("en-US", c)).toBe("Section deleted: its closures now close its tables");
    expect(await textOf("es-MX", c)).toBe("Sección eliminada: sus cierres ahora cierran sus mesas");
    expect(await textOf("fr-CA", c)).toBe(
      "Section supprimée : ses fermetures bloquent maintenant ses tables"
    );
  });

  it("marks a revert, wording the change it undid", async () => {
    const c = change("Undone: Tonight change ended", { code: "tonight_ended", reverted: true });
    expect(await textOf("en-US", c)).toBe("Undone: Tonight change ended");
    expect(await textOf("es-MX", c)).toBe("Deshecho: Se terminó el cambio de esta noche");
  });
});

describe("changeSummaryText falls back to the stored English summary", () => {
  it("for a row with no detail, or a null one", async () => {
    expect(await textOf("es-MX", change("Availability updated: 0 added"))).toBe(
      "Availability updated: 0 added"
    );
    expect(await textOf("es-MX", change("Old row", null))).toBe("Old row");
  });

  it("for a code from a newer server", async () => {
    expect(await textOf("fr-CA", change("Something new", { code: "from_the_future" }))).toBe(
      "Something new"
    );
  });

  it("for an unknown code, even one that carries closure fields", async () => {
    expect(
      await textOf("es-MX", change("Something new", { ...CLOSURE, code: "from_the_future" }))
    ).toBe("Something new");
  });

  it("for a known code missing the data its sentence needs", async () => {
    expect(await textOf("es-MX", change("Closure saved", { code: "closure_saved" }))).toBe(
      "Closure saved"
    );
    expect(await textOf("es-MX", change("Tonight: pacing", { code: "tonight_pacing" }))).toBe(
      "Tonight: pacing"
    );
  });
});

describe("a row saved before codes, from its kind, dates and counts", () => {
  const entry = (over: Partial<AvailabilityChangeEntry>): AvailabilityChangeEntry => ({
    ...BASE,
    summary: "Availability updated: 1 added, 0 changed, 0 removed",
    affectedFrom: "2026-11-06",
    affectedTo: "2026-11-06",
    notifiedGuests: false,
    revertedById: null,
    revertible: false,
    ...over,
  });
  const closure = (over: Partial<AvailabilityChangeEntry>) =>
    entry({
      kind: "closure",
      summary: "Closure saved for 2026-12-24: 14 cancelled, 0 moved, 0 kept",
      affectedFrom: "2026-12-24",
      affectedTo: "2026-12-24",
      outcome: { cancelled: 14, moved: 0, kept: 0, closeEarly: false },
      ...over,
    });

  it("words a closure with a full date and the cancelled count, never the stored English", async () => {
    const text = await textOf("en-US", closure({}));
    expect(text).toBe("Closed Thu, Dec 24: 14 bookings cancelled");
    expect(text).not.toContain("2026-12-24");
    expect(text).not.toContain("Closure saved for");
  });

  it("names a date range, joins the outcomes and singularises one booking", async () => {
    const text = await textOf(
      "en-US",
      closure({
        affectedTo: "2026-12-26",
        outcome: { cancelled: 1, moved: 2, kept: 1, closeEarly: false },
      })
    );
    expect(text).toBe(
      "Closed Thu, Dec 24 to Sat, Dec 26: 1 booking cancelled, 2 bookings moved, and 1 booking kept"
    );
  });

  it("words the edited rule's own dates, not the wider range a series edit touched", async () => {
    const text = await textOf(
      "en-US",
      closure({
        affectedFrom: "2026-09-07",
        affectedTo: null,
        outcome: {
          cancelled: 0,
          moved: 0,
          kept: 0,
          closeEarly: false,
          startsOn: "2026-11-02",
          endsOn: "2026-11-02",
        },
      })
    );
    expect(text).toBe("Closed Mon, Nov 2: no bookings affected");
  });

  it("says onward when the closure has no end", async () => {
    const text = await textOf(
      "en-US",
      closure({
        outcome: {
          cancelled: 2,
          moved: 0,
          kept: 0,
          closeEarly: false,
          startsOn: "2026-11-02",
          endsOn: null,
        },
      })
    );
    expect(text).toBe("Closed from Mon, Nov 2 onward: 2 bookings cancelled");
  });

  it("says onward for an open-ended row saved before the rule's dates were recorded", async () => {
    const text = await textOf("en-US", closure({ affectedTo: null }));
    expect(text).toBe("Closed from Thu, Dec 24 onward: 14 bookings cancelled");
  });

  it("uses singular forms for a single moved and a single kept booking", async () => {
    const text = await textOf(
      "en-US",
      closure({ outcome: { cancelled: 0, moved: 1, kept: 1, closeEarly: false } })
    );
    expect(text).toBe("Closed Thu, Dec 24: 1 booking moved and 1 booking kept");
  });

  it("says when no booking was affected", async () => {
    const text = await textOf(
      "en-US",
      closure({ outcome: { cancelled: 0, moved: 0, kept: 0, closeEarly: false } })
    );
    expect(text).toBe("Closed Thu, Dec 24: no bookings affected");
  });

  it("words a reopening from its kind and date", async () => {
    const text = await textOf(
      "en-US",
      entry({
        kind: "reopen",
        summary: "Closure reopened (2026-12-24)",
        affectedFrom: "2026-12-24",
        affectedTo: "2026-12-24",
      })
    );
    expect(text).toBe("Reopened Thu, Dec 24");
    expect(text).not.toContain("Closure reopened");
  });

  it("words a close-early as closing early", async () => {
    const text = await textOf(
      "en-US",
      closure({
        summary: "Closing early 2026-10-26: 1 cancelled, 0 moved, 0 kept",
        affectedFrom: "2026-10-26",
        affectedTo: "2026-10-26",
        outcome: { cancelled: 1, moved: 0, kept: 0, closeEarly: true },
      })
    );
    expect(text).toBe("Closed early Mon, Oct 26: 1 booking cancelled");
  });

  it("falls back to the stored summary for a closure row saved without counts", async () => {
    const text = await textOf("en-US", closure({ outcome: undefined }));
    expect(text).toBe("Closure saved for 2026-12-24: 14 cancelled, 0 moved, 0 kept");
  });

  it("falls back to the stored summary for kinds it does not word", async () => {
    const text = await textOf("en-US", entry({}));
    expect(text).toBe("Availability updated: 1 added, 0 changed, 0 removed");
  });
});
