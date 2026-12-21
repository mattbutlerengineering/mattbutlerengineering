import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { vibes } from "../../providers/vibes";

/**
 * GlobalNav is the shared cross-app top bar across `/`, `/hospitality`,
 * `/rialto/`, and `/gen/` (#12884). Each app can run a different Rialto vibe
 * (`presenting`, `default`, `transacting`, `game`), so the bar must insulate
 * its layout, typography, and corner radii from vibe-overridden CSS variables
 * while still honoring theme color and reduced-motion duration tokens.
 */
describe("GlobalNav vibe insulation", () => {
  const css = readFileSync(join(__dirname, "GlobalNav.module.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  );

  const ruleBody = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
    if (!match?.[1]) throw new Error(`Rule not found: ${selector}`);
    return match[1];
  };

  it("does not consume any non-motion CSS custom property overridden by a vibe preset", () => {
    const vibeLayoutTokens = new Set<string>();
    for (const overrides of Object.values(vibes)) {
      for (const token of Object.keys(overrides)) {
        if (token.startsWith("--rialto-duration-") || token.startsWith("--rialto-ease-")) {
          continue;
        }
        vibeLayoutTokens.add(token);
      }
    }

    const usedTokens = [...css.matchAll(/var\((--rialto-[\w-]+)/g)]
      .map((m) => m[1])
      .filter((t): t is string => t !== undefined);

    const leaked = [...new Set(usedTokens.filter((token) => vibeLayoutTokens.has(token)))];
    expect(leaked).toEqual([]);
  });

  it("pins canonical header typography, weight, padding, and link gap", () => {
    expect(ruleBody(".inner")).toMatch(/padding-inline:\s*2rem/);
    expect(ruleBody(".desktopLinks")).toMatch(/gap:\s*2rem/);
    expect(ruleBody(".brand")).toMatch(/font-weight:\s*500/);
    expect(ruleBody(".link")).toMatch(/font-size:\s*0\.9375rem/);
    expect(ruleBody(".link.active")).toMatch(/font-weight:\s*500/);
  });
});
