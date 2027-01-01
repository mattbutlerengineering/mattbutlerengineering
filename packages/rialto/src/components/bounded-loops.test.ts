/// <reference types="node" />
// @vitest-environment node
/**
 * WCAG 2.2.2 — auto-starting motion longer than 5s needs a pause/stop/hide
 * control, so decorative loops must end on their own within 5s total. jsdom
 * applies no stylesheet, so read the source CSS and compute iterations x
 * duration.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_TOTAL_SECONDS = 5;
const componentsDir = dirname(fileURLToPath(import.meta.url));
const read = (file: string): string => readFileSync(join(componentsDir, file), "utf-8");

const durationTokensSec: ReadonlyMap<string, number> = new Map(
  [
    ...read("../tokens/shadows.css").matchAll(/(--rialto-duration-[\w-]+):\s*([\d.]+)(ms|s)\s*;/g),
  ].map(([, token, value, unit]) => [
    token as string,
    unit === "ms" ? Number(value) / 1000 : Number(value),
  ])
);

function parseDurationSeconds(raw: string): number {
  const trimmed = raw.trim();
  const literal = /^([\d.]+)(ms|s)$/.exec(trimmed);
  if (literal) {
    return literal[2] === "ms" ? Number(literal[1]) / 1000 : Number(literal[1]);
  }
  const tokenRef = /^var\((--rialto-duration-[\w-]+)\)$/.exec(trimmed);
  if (tokenRef) {
    return durationTokensSec.get(tokenRef[1] as string) ?? Number.NaN;
  }
  const calcTokenOp = /^calc\(\s*var\((--rialto-duration-[\w-]+)\)\s*([*/])\s*([\d.]+)\s*\)$/.exec(
    trimmed
  );
  if (calcTokenOp) {
    const base = durationTokensSec.get(calcTokenOp[1] as string) ?? Number.NaN;
    const factor = Number(calcTokenOp[3]);
    return calcTokenOp[2] === "*" ? base * factor : base / factor;
  }
  const calcFactorFirst = /^calc\(\s*([\d.]+)\s*\*\s*var\((--rialto-duration-[\w-]+)\)\s*\)$/.exec(
    trimmed
  );
  if (calcFactorFirst) {
    const base = durationTokensSec.get(calcFactorFirst[2] as string) ?? Number.NaN;
    return Number(calcFactorFirst[1]) * base;
  }
  return Number.NaN;
}

function totalSeconds(css: string, name: string, durationVar: string): number {
  const line = css.split("\n").find((l) => l.includes(`animation: ${name}`));
  expect(line).toBeDefined();
  expect(line).not.toMatch(/infinite/);
  const iterations = Number(/\s(\d+)(?:\s+(?:forwards|both))?;/.exec(line ?? "")?.[1]);
  const rawDuration = new RegExp(`${durationVar}:\\s*([^;]+);`).exec(css)?.[1];
  const seconds = rawDuration ? parseDurationSeconds(rawDuration) : Number.NaN;
  return iterations * seconds;
}

describe("decorative CSS loops stop within 5s (WCAG 2.2.2)", () => {
  it.each([
    ["NeonSign/NeonSign.module.css", "rialto-neon-breathe", "--neon-warm-cycle"],
    ["Handshake/Handshake.module.css", "rialto-handshake-shuttle", "--handshake-shuttle"],
  ])("%s runs %s for at most 5s in total", (file, name, durationVar) => {
    const total = totalSeconds(read(file), name, durationVar);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_SECONDS);
  });

  // Without a fill-mode the tube snaps back to full opacity when the breathe
  // ends, instead of settling on the keyframes' dim end value.
  it("NeonSign's breathe holds its last frame after it ends", () => {
    const css = read("NeonSign/NeonSign.module.css");
    const line = css.split("\n").find((l) => l.includes("animation: rialto-neon-breathe"));
    expect(line).toMatch(/\s(forwards|both)[\s;]/);
  });
});
