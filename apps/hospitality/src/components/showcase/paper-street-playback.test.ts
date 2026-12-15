import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "paper-street.module.css"),
  "utf-8"
);

/** Every rule block as [selector, body], keyframe steps excluded. */
function rules(source: string): [string, string][] {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@keyframes[^{]+\{[\s\S]*?\n\}/g, "");
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [
    (m[1] ?? "").trim(),
    m[2] ?? "",
  ]);
}

describe("paper street playback", () => {
  it("starts every animation only under [data-playing], so none runs off screen", () => {
    const animated = rules(css).filter(([, body]) => /(^|\s)animation:/.test(body));
    expect(animated.length).toBeGreaterThan(0);
    expect(animated.filter(([selector]) => !selector.includes("[data-playing]"))).toEqual([]);
  });

  it("applies the per-shape --phase delay after the animation shorthands, so it is not reset", () => {
    const all = rules(css);
    const lastShorthand = Math.max(
      ...all.map(([selector, body], i) =>
        /data-motion=/.test(selector) && /(^|\s)animation:/.test(body) ? i : -1
      )
    );
    const phaseDelay = all.findIndex(
      ([selector, body]) =>
        selector.includes("[data-playing]") &&
        /\[data-motion\]/.test(selector) &&
        /animation-delay:[^;]*--phase/.test(body)
    );
    expect(lastShorthand).toBeGreaterThan(-1);
    expect(phaseDelay).toBeGreaterThan(lastShorthand);
  });
});

describe("paper street hero perf (#12185)", () => {
  it("keeps the .layer edge highlight but drops the blurred drop-shadow, which repaints every animated frame across the whole layer", () => {
    const layerBody = rules(css).find(([selector]) => selector === ".layer")?.[1] ?? "";
    const dropShadowBlurRadii = [
      ...layerBody.matchAll(/drop-shadow\(\s*\S+\s+\S+\s+(\S+?)[\s)]/g),
    ].map((m) => m[1]);
    expect(dropShadowBlurRadii.length).toBeGreaterThan(0);
    for (const radius of dropShadowBlurRadii) {
      expect(["0", "0px"]).toContain(radius);
    }
  });
});
