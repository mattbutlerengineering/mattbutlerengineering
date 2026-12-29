import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, path), "utf8");

/** Every component the Settings page mounts, by its source path relative to `src`. */
const cards = [
  ...read("pages/SettingsPage.tsx").matchAll(/from "\.\.\/(components\/[^"]+?)(?:\.js)?"/g),
].map((match) => `${match[1]}.tsx`);

// Saving a venue is Manager-only in the API, so a card that saves one without
// reading the viewer's role shows a Host a form whose Save is always refused.
describe("Settings cards that save the venue", () => {
  const saving = cards.filter((path) => {
    try {
      return /\buseUpdateVenue\b/.test(read(path));
    } catch {
      return false; // not a .tsx component
    }
  });

  it("finds the cards", () => {
    expect(saving.length).toBeGreaterThan(5);
  });

  it.each(saving)("%s reads the viewer's role", (path) => {
    expect(read(path)).toMatch(/useIsManager|viewerRole|viewerCanChangeOwners/);
  });
});
