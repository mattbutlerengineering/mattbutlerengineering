import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PaperNightArt } from "./PaperNightArt.js";
import { ART, GRADIENTS, PAL } from "./night-palette.js";

const DIR = dirname(fileURLToPath(import.meta.url));

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function blendOver(fgHex: string, alpha: number, bgHex: string): [number, number, number] {
  const fg = parseHex(fgHex);
  const bg = parseHex(bgHex);
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface ScrimStop {
  offset: number;
  opacity: number;
  color: string;
}

function opacityAt(stops: readonly ScrimStop[], position: number): number {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return 0;
  if (position <= first.offset) return first.opacity;
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (!prev || !next || position > next.offset) continue;
    const span = next.offset - prev.offset;
    const t = span === 0 ? 0 : (position - prev.offset) / span;
    return prev.opacity + (next.opacity - prev.opacity) * t;
  }
  return last.opacity;
}

describe("PaperNightArt caption scrim contrast (#12887)", () => {
  it("darkens the top caption band enough for >= 4.5:1 WCAG AA contrast over the pale afternoon art", () => {
    const { container } = render(<PaperNightArt />);
    const scrim = container.querySelector("linearGradient#pn-scrim");
    expect(scrim).not.toBeNull();
    expect(container.querySelector('rect[fill="url(#pn-scrim)"]')).not.toBeNull();

    const stops: ScrimStop[] = Array.from(scrim!.querySelectorAll("stop")).map((stop) => ({
      offset: Number(stop.getAttribute("offset") ?? "0"),
      opacity: Number(stop.getAttribute("stop-opacity") ?? "1"),
      color: stop.getAttribute("stop-color") ?? ART.vignette,
    }));

    expect(stops.length).toBeGreaterThanOrEqual(3);
    expect(opacityAt(stops, 0)).toBeGreaterThanOrEqual(0.75);

    const cream = parseHex(ART.cream);
    const paleAfternoonBackdrops = [
      ["skyTop", GRADIENTS.skyTop],
      ["skyBottom", GRADIENTS.skyBottom],
      ["cloud", PAL.cloud[0]],
      ["far", PAL.far[0]],
      ["facade", PAL.fac[0]],
    ] as const;

    // Top, headline (~18%), and the full subtitle band (~32%-44% on 1536x743 desktop and
    // 2-line captions) must all clear WCAG AA 4.5:1 across the entire pale facade (#12955).
    for (const position of [0, 0.18, 0.32, 0.4, 0.44]) {
      const alpha = opacityAt(stops, position);
      for (const [label, backdrop] of paleAfternoonBackdrops) {
        const composited = blendOver(ART.vignette, alpha, backdrop);
        const ratio = contrastRatio(cream, composited);
        expect(
          ratio,
          `scrim at y=${position} over ${label} (${backdrop}) contrast ${ratio.toFixed(2)}:1`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Scrim fades out before the storefront / street so the lower illustration stays clear.
    const lastStop = stops[stops.length - 1]!;
    expect(lastStop.opacity).toBe(0);
    expect(lastStop.offset).toBeLessThanOrEqual(0.75);
  });

  it("layers a wide localized soft backdrop gradient behind .copy covering the full subheading", () => {
    const css = readFileSync(join(DIR, "paper-night.module.css"), "utf8");
    const copyRule = /\.copy\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(copyRule).toMatch(/background\s*:\s*radial-gradient\(/);
    const ellipseMatch = /ellipse\s+(\d+)%\s+(\d+)%\s+at\s+50%\s+(\d+)%/.exec(copyRule);
    expect(ellipseMatch).not.toBeNull();
    expect(Number(ellipseMatch![1])).toBeGreaterThanOrEqual(90);
    expect(Number(ellipseMatch![2])).toBeGreaterThanOrEqual(58);
    expect(Number(ellipseMatch![3])).toBeGreaterThanOrEqual(22);
  });
});
