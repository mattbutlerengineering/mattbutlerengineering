import { describe, it, expect } from "vitest";
import enUS from "./catalogs/en-US.json";
import esMX from "./catalogs/es-MX.json";
import frCA from "./catalogs/fr-CA.json";
import enGB from "./catalogs/en-GB.json";
import {
  AVAILABILITY_GLOSSARY,
  AVAILABILITY_NAMESPACES,
  LEGACY_KEYS,
  checkAvailabilityGlossary,
  type GlossaryCatalogs,
} from "./availability-glossary.js";

/**
 * Availability glossary ratchet (availability-hub PRD criterion 12). The fixture is the terms line
 * of docs/features/availability-hub/ux.md: one label per concept, and the words each one retires.
 * LEGACY_KEYS holds the en-US keys that still use a retired word; it can only shrink, and the
 * rename step (breakdown P6.1) empties it.
 */

const REAL: GlossaryCatalogs = { "en-US": enUS, "es-MX": esMX, "fr-CA": frCA, "en-GB": enGB };

/** A small catalog set that uses only glossary terms. */
function clean(): GlossaryCatalogs {
  return {
    "en-US": {
      availability: { title: "Availability", history: { undo: "Undo" } },
      availabilitySchedules: { title: "Seasonal hours" },
      availabilitySpecial: { tab: "Date exceptions" },
      reservations: { reschedule: "Schedule a new time" },
    },
    "es-MX": {
      availability: { title: "Disponibilidad", history: { undo: "Deshacer" } },
      availabilitySchedules: { title: "Horario de temporada" },
      availabilitySpecial: { tab: "Fechas especiales" },
    },
    "fr-CA": {
      availability: { title: "Disponibilité", history: { undo: "Annuler" } },
      availabilitySchedules: { title: "Heures saisonnières" },
      availabilitySpecial: { tab: "Dates spéciales" },
    },
    "en-GB": {},
  };
}

const NONE: ReadonlySet<string> = new Set();

describe("checkAvailabilityGlossary", () => {
  it("reports nothing for catalogs that use only glossary terms", () => {
    expect(checkAvailabilityGlossary(clean(), NONE)).toEqual([]);
  });

  it("reports a retired word added to an en-US value outside the allowlist", () => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": {
        ...base["en-US"],
        availabilitySchedules: { title: "Seasonal hours", fresh: "Add a schedule" },
      },
      "es-MX": {
        ...base["es-MX"],
        availabilitySchedules: { title: "Horario de temporada", fresh: "Agregar" },
      },
      "fr-CA": {
        ...base["fr-CA"],
        availabilitySchedules: { title: "Heures saisonnières", fresh: "Ajouter" },
      },
    };

    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      {
        kind: "retired-word",
        locale: "en-US",
        key: "availabilitySchedules.fresh",
        detail: "Schedule",
      },
    ]);
    expect(checkAvailabilityGlossary(catalogs, new Set(["availabilitySchedules.fresh"]))).toEqual(
      []
    );
  });

  it.each([
    ["Regular week", "Your Regular week is set"],
    ["Regular week", "the regular week has no hours"],
    ["Schedules", "Other schedules"],
    ["Schedule", "Use schedule…"],
    ["Revert", "Revert"],
    ["Reverted", "Reverted: {{summary}}"],
    ["Reverting", "Reverting this change…"],
    ["Regular weeks", "Compare regular weeks"],
    ["Regular week", "A regular-week change"],
  ])("matches %s in %j, whatever the case", (word, value) => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": { ...base["en-US"], availabilitySpecial: { tab: value } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      { kind: "retired-word", locale: "en-US", key: "availabilitySpecial.tab", detail: word },
    ]);
  });

  it.each([
    "Reschedule for {{date}}",
    "A scheduled change",
    "All dates using {{schedule}}",
    "Changes {{schedules}} · {{dates}}",
    "Regular weekday hours",
    "Close",
  ])("does not match %j", (value) => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": { ...base["en-US"], availabilitySpecial: { tab: value } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([]);
  });

  it("ignores retired words outside the availability namespaces", () => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": { ...base["en-US"], setup: { caption: "Schedule" } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([]);
  });

  it("reports a retired word under availabilityHub, where the run's new strings go", () => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": { ...base["en-US"], availabilityHub: { rows: { seasonal: "Schedules" } } },
      "es-MX": { ...base["es-MX"], availabilityHub: { rows: { seasonal: "Horarios" } } },
      "fr-CA": { ...base["fr-CA"], availabilityHub: { rows: { seasonal: "Horaires" } } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      {
        kind: "retired-word",
        locale: "en-US",
        key: "availabilityHub.rows.seasonal",
        detail: "Schedules",
      },
    ]);
  });

  it.each(["es-MX", "fr-CA"] as const)(
    "reports a key under availabilityHub that %s lacks",
    (locale) => {
      const base = clean();
      const hub = { availabilityHub: { title: "Availability" } };
      const all: GlossaryCatalogs = {
        ...base,
        "en-US": { ...base["en-US"], ...hub },
        "es-MX": { ...base["es-MX"], ...hub },
        "fr-CA": { ...base["fr-CA"], ...hub },
      };
      const catalogs: GlossaryCatalogs = { ...all, [locale]: base[locale] };
      expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
        { kind: "missing-key", locale, key: "availabilityHub.title", detail: "" },
      ]);
    }
  );

  it.each(["es-MX", "fr-CA"] as const)("reports a key that %s lacks", (locale) => {
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      [locale]: { ...base[locale], availability: { title: "x" } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      { kind: "missing-key", locale, key: "availability.history.undo", detail: "" },
    ]);
  });

  it("reports a retired word that en-GB reintroduces", () => {
    const catalogs: GlossaryCatalogs = {
      ...clean(),
      "en-GB": { availability: { title: "Schedules" } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      { kind: "retired-word", locale: "en-GB", key: "availability.title", detail: "Schedules" },
    ]);
  });

  it("reports an allowlisted key that no longer uses a retired word, so the list only shrinks", () => {
    const legacy = new Set(["availability.title", "availability.gone"]);
    expect(checkAvailabilityGlossary(clean(), legacy)).toEqual([
      { kind: "stale-legacy-key", locale: "en-US", key: "availability.title", detail: "" },
      { kind: "stale-legacy-key", locale: "en-US", key: "availability.gone", detail: "" },
    ]);
  });
});

describe("Availability glossary", () => {
  it("covers the availability namespaces, the hub's included", () => {
    expect([...AVAILABILITY_NAMESPACES].sort()).toEqual([
      "availability",
      "availabilityExplain",
      "availabilityHub",
      "availabilitySchedules",
      "availabilitySpecial",
    ]);
  });

  it("gives each concept one label, and no label is also a retired word", () => {
    const terms = AVAILABILITY_GLOSSARY.map(({ term }) => term.toLowerCase());
    expect(new Set(terms).size).toBe(terms.length);
    const retired = AVAILABILITY_GLOSSARY.flatMap((entry) => entry.retired).map((word) =>
      word.toLowerCase()
    );
    expect(retired.filter((word) => terms.includes(word))).toEqual([]);
  });

  it("names closing before the day's hours end Close early, retiring Starting at (#9930)", () => {
    expect(AVAILABILITY_GLOSSARY).toContainEqual({
      concept: "Stop taking guests before the day's hours end",
      term: "Close early",
      retired: ["Starting at"],
    });
    const base = clean();
    const catalogs: GlossaryCatalogs = {
      ...base,
      "en-US": { ...base["en-US"], availability: { close: { label: "Starting at" } } },
      "es-MX": { ...base["es-MX"], availability: { close: { label: "Cuándo" } } },
      "fr-CA": { ...base["fr-CA"], availability: { close: { label: "Quand" } } },
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([
      {
        kind: "retired-word",
        locale: "en-US",
        key: "availability.close.label",
        detail: "Starting at",
      },
    ]);
  });

  it("holds in the real catalogs, with LEGACY_KEYS as the only exceptions", () => {
    expect(checkAvailabilityGlossary(REAL, LEGACY_KEYS)).toEqual([]);
  });
});

/**
 * Keys outside the availability namespaces that name the weekly pattern (#10290). Their sections
 * (onboarding, home, bookingWidget) are not governed as a whole, so these keys are pinned one by one.
 */
const OUTSIDE_KEYS = [
  "onboarding.hours.heading",
  "onboarding.hours.intro",
  "onboarding.launch.changeLater",
  "home.openSign.unset",
  "bookingWidget.timeSlot.noHoursStaffHeading",
  "bookingWidget.timeSlot.noHoursStaffDescription",
  "bookingWidget.timeSlot.setHours",
] as const;

/** The keys that tell a Manager where to change the weekly pattern later. */
const PATH_KEYS = ["onboarding.hours.intro", "onboarding.launch.changeLater"] as const;

function at(catalog: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node !== null && typeof node === "object"
          ? (node as Readonly<Record<string, unknown>>)[part]
          : undefined,
      catalog
    );
}

/** Every string in a catalog, as [dotted key, value]. */
function allLeaves(node: unknown, path: string): readonly (readonly [string, string])[] {
  if (typeof node === "string") return [[path, node]];
  if (node === null || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([k, v]) => allLeaves(v, path === "" ? k : `${path}.${k}`));
}

/** The outside keys of a catalog, placed under a governed namespace so the checker reads them. */
function lifted(catalog: unknown): Readonly<Record<string, unknown>> {
  return {
    availabilityHub: Object.fromEntries(OUTSIDE_KEYS.map((key) => [key, at(catalog, key)])),
  };
}

describe("Glossary terms outside the availability namespaces (#10290)", () => {
  it("uses no retired word in the en-US or en-GB values", () => {
    const catalogs: GlossaryCatalogs = {
      "en-US": lifted(enUS),
      "es-MX": lifted(esMX),
      "fr-CA": lifted(frCA),
      "en-GB": lifted(enGB),
    };
    expect(checkAvailabilityGlossary(catalogs, NONE)).toEqual([]);
  });

  // Nothing in either catalog needs the old name of the weekly pattern, so the whole catalog is checked.
  it.each([
    ["es-MX", esMX, /semanas? habitual(es)?/i],
    ["fr-CA", frCA, /semaines? habituelles?/i],
  ] as const)(
    "uses the retired name of Regular hours nowhere in %s",
    (_locale, catalog, retired) => {
      const stale = allLeaves(catalog, "")
        .filter(([, value]) => retired.test(value))
        .map(([key]) => key);
      expect(stale).toEqual([]);
    }
  );

  it.each([
    ["en-US", enUS],
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ] as const)("points a Manager at the Regular hours row in %s", (_locale, catalog) => {
    const row = String(at(catalog, "availabilityHub.routes.regularHours"));
    for (const key of PATH_KEYS) {
      expect(String(at(catalog, key))).toContain(`→ ${row}.`);
    }
  });
});
