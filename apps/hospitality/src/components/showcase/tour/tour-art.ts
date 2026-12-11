/**
 * Pure geometry for the papercraft tour: a seeded random source, hand-cut
 * edge paths and the per-stage light. No React and no DOM, so the art renders
 * the same on every load. See `docs/features/papercraft-tour/art-direction.md`.
 */
import type { StageId } from "./tour-script.js";

/** Stage canvas, shared by every plane. */
export const STAGE_W = 480;
export const STAGE_H = 300;

/** A repeatable 0..1 source for one seed (FNV-1a hash into mulberry32). */
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const n1 = (value: number): string => value.toFixed(1);

/** A plane whose top edge is cut by hand: small seeded wobble, never straight. */
export function cutEdgePath(seed: string, width: number, height: number, top: number): string {
  const rand = seededRandom(seed);
  const step = 20;
  const amp = 4;
  let d = `M0 ${n1(top + (rand() - 0.5) * amp)}`;
  for (let x = step; x < width; x += step) {
    d += ` L${n1(x + (rand() - 0.5) * 3)} ${n1(top + (rand() - 0.5) * 2 * amp)}`;
  }
  d += ` L${n1(width)} ${n1(top + (rand() - 0.5) * amp)} L${n1(width)} ${n1(height)} L0 ${n1(height)} Z`;
  return d;
}

/** A plane ending in scalloped hills, waves or an awning. */
export function scallopPath(
  seed: string,
  width: number,
  height: number,
  top: number,
  bumps: number
): string {
  const rand = seededRandom(seed);
  const w = width / bumps;
  let d = `M0 ${n1(top)}`;
  for (let i = 0; i < bumps; i++) {
    const rise = 10 + rand() * 8;
    const x0 = i * w;
    d += ` Q${n1(x0 + w / 2 + (rand() - 0.5) * 4)} ${n1(top - rise)} ${n1(x0 + w)} ${n1(top + (rand() - 0.5) * 3)}`;
  }
  d += ` L${n1(width)} ${n1(height)} L0 ${n1(height)} Z`;
  return d;
}

export interface StageLight {
  /** Tint overlay colour, warm to cold across the five stages. */
  readonly tint: string;
  /** Colour of the soft shadow each plane casts on the one behind. */
  readonly shadow: string;
}

/** One light per stage, all from rialto tokens. */
export const STAGE_LIGHT: Readonly<Record<StageId, StageLight>> = {
  setup: { tint: "var(--rialto-warning-muted)", shadow: "var(--rialto-surface-deep)" },
  hours: { tint: "var(--rialto-accent-muted)", shadow: "var(--rialto-surface-deep)" },
  booking: { tint: "var(--rialto-surface-tinted)", shadow: "var(--rialto-surface-velvet)" },
  visit: { tint: "var(--rialto-success-muted)", shadow: "var(--rialto-surface-deep)" },
  receipt: { tint: "var(--rialto-surface-recessed)", shadow: "var(--rialto-surface-velvet)" },
};
