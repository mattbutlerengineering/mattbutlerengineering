import { describe, it, expect } from "vitest";
import enUS from "../../../i18n/catalogs/en-US.json";
import esMX from "../../../i18n/catalogs/es-MX.json";
import frCA from "../../../i18n/catalogs/fr-CA.json";
import {
  STAGES,
  TOUR_MAX_MS,
  TOUR_START,
  advance,
  replay,
  togglePause,
  type Playback,
} from "./tour-script.js";

const CATALOGS = { "en-US": enUS, "es-MX": esMX, "fr-CA": frCA } as const;

function lookup(catalog: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => {
    return node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
  }, catalog);
}

describe("tour script", () => {
  it("has five stages in order with unique ids", () => {
    expect(STAGES.map((s) => s.id)).toEqual(["setup", "hours", "booking", "visit", "receipt"]);
  });

  it("runs 30 seconds or less in total", () => {
    const total = STAGES.reduce((sum, s) => sum + s.durationMs, 0);
    expect(total).toBeLessThanOrEqual(30_000);
    expect(TOUR_MAX_MS).toBe(30_000);
    expect(STAGES.every((s) => s.durationMs > 0)).toBe(true);
  });

  it("has every caption and control key in all three catalogs", () => {
    const keys = [
      ...STAGES.map((s) => s.captionKey),
      "showcase.tour.pause",
      "showcase.tour.play",
      "showcase.tour.replay",
      "showcase.tour.position",
    ];
    for (const [tag, catalog] of Object.entries(CATALOGS)) {
      for (const key of keys) {
        const value = lookup(catalog, key);
        expect(typeof value === "string" && value.length > 0, `${tag} ${key}`).toBe(true);
      }
    }
  });

  it("matches the approved en-US captions", () => {
    expect(STAGES.map((s) => lookup(enUS, s.captionKey))).toEqual([
      "Set up your venue and your deposit",
      "Open your hours",
      "A guest books, and their card holds your deposit",
      "They're seated",
      "They showed up, so the hold isn't charged",
    ]);
  });

  it("shows no flow Hospitality does not ship", () => {
    const banned = /\b(bill|payment|credited|credit|pay)\b/i;
    for (const catalog of Object.values(CATALOGS)) {
      for (const stage of STAGES) {
        expect(String(lookup(catalog, stage.captionKey))).not.toMatch(banned);
      }
    }
  });
});

describe("playback transitions", () => {
  it("starts on stage 1, running, not done", () => {
    expect(TOUR_START).toEqual({ stage: 0, run: 0, userPaused: false, done: false });
  });

  it("advance moves to the next stage", () => {
    expect(advance({ ...TOUR_START, stage: 1 })).toEqual({ ...TOUR_START, stage: 2 });
  });

  it("advance on stage 5 sets done and stays on stage 5", () => {
    expect(advance({ ...TOUR_START, stage: 4 })).toEqual({ ...TOUR_START, stage: 4, done: true });
  });

  it("advance when done changes nothing", () => {
    const resting: Playback = { ...TOUR_START, stage: 4, done: true };
    expect(advance(resting)).toEqual(resting);
  });

  it("togglePause flips userPaused and back", () => {
    const paused = togglePause(TOUR_START);
    expect(paused.userPaused).toBe(true);
    expect(togglePause(paused).userPaused).toBe(false);
  });

  it("togglePause when done changes nothing", () => {
    const resting: Playback = { ...TOUR_START, stage: 4, done: true };
    expect(togglePause(resting)).toEqual(resting);
  });

  it("replay returns stage 1, clears userPaused and done, and adds 1 to run", () => {
    const state: Playback = { stage: 4, run: 2, userPaused: true, done: true };
    expect(replay(state)).toEqual({ stage: 0, run: 3, userPaused: false, done: false });
  });

  it("replay during stage 1 restarts stage 1", () => {
    expect(replay(TOUR_START)).toEqual({ ...TOUR_START, run: 1 });
  });

  it("never mutates its input", () => {
    const state: Playback = Object.freeze({ stage: 4, run: 0, userPaused: false, done: false });
    expect(() => {
      advance(state);
      togglePause(state);
      replay(state);
    }).not.toThrow();
    expect(state).toEqual({ stage: 4, run: 0, userPaused: false, done: false });
  });
});
