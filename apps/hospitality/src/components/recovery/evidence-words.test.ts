import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import { eventWord, waitlistWord } from "./evidence-words.js";

const t = ((key: string) => key) as unknown as TFunction;

/** The kinds the API records, read from its source: an app may not import a service. */
const kindsSource = readFileSync(
  new URL(
    "../../../../../services/reservations/src/services/reservation-events.ts",
    import.meta.url
  ),
  "utf-8"
);
const [, kindList = ""] = /RESERVATION_EVENT_KINDS = \[([^\]]*)\]/.exec(kindsSource) ?? [];
const kinds = [...kindList.matchAll(/"(\w+)"/g)].map(([, kind]) => kind!);

describe("evidence words", () => {
  it("has a word for every event kind the API records", () => {
    expect(kinds).toContain("no_show");
    expect(kinds.filter((kind) => !eventWord(kind, t).startsWith("recovery."))).toEqual([]);
  });

  it("keeps an unknown value readable, including one that names an object method", () => {
    expect(eventWord("table_swapped", t)).toBe("table swapped");
    expect(waitlistWord("constructor", t)).toBe("constructor");
  });
});
