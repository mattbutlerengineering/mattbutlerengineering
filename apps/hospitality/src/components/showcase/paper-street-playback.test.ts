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
});
