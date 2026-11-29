import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the phone targets are pinned on the source (#10379).
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf-8");
const TSX = read("src/pages/AvailabilitySpecialDatesPage.tsx");

/** The CSS module the page imports as `styles`. */
function pageCss(): string {
  const path = TSX.match(/import styles from "\.\/([\w.-]+\.module\.css)"/)?.[1];
  const file = `src/pages/${path ?? ""}`;
  return path && existsSync(resolve(process.cwd(), file)) ? read(file) : "";
}

describe("AvailabilitySpecialDatesPage phone targets", () => {
  it("roots the page in a class that composes phoneTargets", () => {
    expect(TSX).toMatch(/<div className=\{styles\.page\}>/);
    const page = pageCss().match(/\n?\.page \{([^}]*)\}/)?.[1] ?? "";
    expect(page).toMatch(
      /composes:\s*phoneTargets from "\.\.\/components\/availability\/phone-targets\.module\.css"/
    );
  });

  it("keeps Closures' layout for the page, so the desktop is unchanged", () => {
    const page = pageCss().match(/\n?\.page \{([^}]*)\}/)?.[1] ?? "";
    expect(page).toMatch(/composes:\s*page from "\.\/AvailabilityClosuresPage\.module\.css"/);
  });
});
