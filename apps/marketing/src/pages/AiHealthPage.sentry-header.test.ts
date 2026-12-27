import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

const read = (file: string) => readFileSync(resolve(__dirname, file), "utf8");

// Rialto's plum header band reads as pink on this page (#14079).
describe("Sentry table header colour", () => {
  it("replaces the plum band with a warm surface token", () => {
    const rule = /\.sentryTable thead \{([^}]*)\}/.exec(read("AiHealthPage.module.css"))?.[1];
    expect(rule).toContain("background: var(--rialto-surface-recessed)");
  });

  it("applies the class to the Sentry table group", () => {
    expect(read("AiHealthPage.tsx")).toContain("className={styles.sentryTable}");
  });
});
