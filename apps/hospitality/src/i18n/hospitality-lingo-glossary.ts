/**
 * Common restaurant and hospitality industry lingo shown on the Terminology page (#13077),
 * bridging everyday floor language with the canonical terms used in the dashboard. `id` keys the
 * term and its definition under `terminology` in every catalog; `term` is the en-US spelling the
 * catalog must carry (`terminology.test.ts`).
 */

export interface HospitalityLingoEntry {
  readonly id: string;
  readonly term: string;
}

export const HOSPITALITY_LINGO_GLOSSARY: readonly HospitalityLingoEntry[] = [
  { id: "cover", term: "Cover" },
  { id: "turnTime", term: "Turn / Turn time" },
  { id: "top", term: "Top" },
  { id: "foh", term: "FOH (Front of house)" },
  { id: "boh", term: "BOH (Back of house)" },
  { id: "pacing", term: "Pacing" },
  { id: "eightySix", term: "86 / 86'd" },
  { id: "comp", term: "Comp" },
  { id: "buyout", term: "Buyout / Private dining (PDR)" },
  { id: "hostStand", term: "Host stand" },
  { id: "seatingWave", term: "Seating / Wave" },
  { id: "checkAverage", term: "Check average" },
  { id: "vipRegular", term: "VIP / Regular" },
];
