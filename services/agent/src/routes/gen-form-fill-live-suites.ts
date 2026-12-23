import { fileURLToPath } from "node:url";
import type { FormFillFixture } from "./gen-form-fill-live-score.js";
import type { FormName } from "./gen-form-fill-tools.js";

/**
 * The live score's inputs (#11644, #11667): each form's draft and ten phrasings. The fixtures live
 * in apps/hospitality, loaded by absolute path: a computed path keeps them out of this package's
 * rootDir, and a relative one is resolved against the package root by vitest, so it finds nothing.
 */

export interface FormFillSuite {
  readonly form: FormName;
  readonly draft: Readonly<Record<string, string>>;
  readonly fixtures: readonly FormFillFixture[];
}

type Draft = Readonly<Record<string, string>>;
type Fixtures = readonly FormFillFixture[];

/** form, fixture module, and the prefix of its `_DRAFT` and `_FIXTURES` exports. */
const SOURCES = [
  ["walkIn", "form-chat/other-forms-chat", "WALK_IN"],
  ["editReservation", "form-chat/other-forms-chat", "EDIT"],
  ["guest", "form-chat/other-forms-chat", "GUEST"],
  ["bookingRules", "availability/availability-chat", "BOOKING_RULES"],
  ["specialDates", "availability/availability-chat", "SPECIAL_DATES"],
  ["closeVenue", "availability/availability-chat", "CLOSE"],
  ["regularHours", "availability/availability-chat", "REGULAR_HOURS"],
  ["seasonalHours", "availability/availability-chat", "SEASONAL_HOURS"],
] as const;

async function load(name: string): Promise<Record<string, unknown>> {
  const url =
    name === "availability/availability-chat"
      ? new URL("./availability-chat.fixture.ts", import.meta.url)
      : new URL(`../../../../apps/hospitality/src/components/${name}.fixture.ts`, import.meta.url);
  return (await import(/* @vite-ignore */ fileURLToPath(url))) as Record<string, unknown>;
}

export async function loadFormFillSuites(): Promise<{
  readonly today: string;
  readonly suites: readonly FormFillSuite[];
}> {
  const reservation = await load("reservations/new-reservation-chat");
  const suites = await Promise.all(
    SOURCES.map(async ([form, module, prefix]): Promise<FormFillSuite> => {
      const exported = await load(module);
      return {
        form,
        draft: exported[`${prefix}_DRAFT`] as Draft,
        fixtures: exported[`${prefix}_FIXTURES`] as Fixtures,
      };
    })
  );
  return {
    today: reservation.FIXTURE_TODAY as string,
    suites: [
      {
        form: "newReservation",
        draft: {},
        fixtures: reservation.NEW_RESERVATION_FIXTURES as Fixtures,
      },
      ...suites,
    ],
  };
}
