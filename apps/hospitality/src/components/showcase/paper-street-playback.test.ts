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

  it("scopes the blurred drop-shadow to the settled/not-playing state, never unconditionally (#12185)", () => {
    const all = rules(css);
    const unconditionalLayer = all.find(
      ([selector]) => selector.trim() === ".layer" || selector.trim().endsWith(", .layer")
    );
    expect(unconditionalLayer).toBeDefined();
    // The 7px-blur pass is the expensive one (measured in isolation against the
    // zero-blur highlight pass): it must never sit on the bare, always-applied
    // `.layer` rule, only on a rule gated by [data-settled] or :not([data-playing]).
    expect(unconditionalLayer?.[1] ?? "").not.toMatch(/7px/);
    const blurredRule = all.find(([, body]) => /7px/.test(body));
    expect(blurredRule).toBeDefined();
    expect(blurredRule?.[0]).toMatch(/\[data-settled\]|:not\(\[data-playing\]\)/);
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
