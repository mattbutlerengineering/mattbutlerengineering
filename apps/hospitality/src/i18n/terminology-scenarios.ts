/**
 * Venue stories told over the Terminology diagram (#10765). Each scenario is an ordered path of
 * relations from `TERM_RELATIONS`; `terminology-scenarios.test.ts` fails on a step that is not a
 * real relation. Copy lives under `terminology.diagram.scenarios.<id>` (`title`, `step1`...).
 */
export interface ScenarioStep {
  readonly from: string;
  readonly label: string;
  readonly to: string;
}

export interface TermScenario {
  readonly id: string;
  readonly steps: readonly ScenarioStep[];
}

export const TERM_SCENARIOS: readonly TermScenario[] = [
  {
    id: "booksOnline",
    steps: [
      { from: "guest", label: "booksThrough", to: "bookingWidget" },
      { from: "bookingWidget", label: "creates", to: "reservation" },
      { from: "reservation", label: "isFor", to: "service" },
      { from: "reservation", label: "seatedAt", to: "table" },
    ],
  },
  {
    id: "fullHouse",
    steps: [
      { from: "guest", label: "arrivesAs", to: "walkIn" },
      { from: "walkIn", label: "joins", to: "waitlist" },
      { from: "waitlist", label: "seatedAt", to: "table" },
    ],
  },
  {
    id: "holiday",
    steps: [
      { from: "dateException", label: "differsFrom", to: "regularHours" },
      { from: "dateException", label: "runs", to: "specialHours" },
      { from: "closure", label: "closes", to: "section" },
      { from: "pause", label: "stops", to: "bookingWidget" },
    ],
  },
  {
    id: "noShow",
    steps: [
      { from: "reservation", label: "mayRequire", to: "deposit" },
      { from: "reservation", label: "canEndAs", to: "noShow" },
    ],
  },
];
