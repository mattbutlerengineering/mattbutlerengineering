import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * #12710 added a role="status" live-region echo of the cancellation message
 * (ManageReservationPage.tsx) beside the pre-existing persistent caption that
 * carries the identical text, so a bare `getByText` for that string strict-
 * mode-collides once both are mounted (seen in CI run 50293580817,
 * booking-confirmation-back.spec.ts:191). `cancelledMessage()` in
 * manage-reservation-messages.ts excludes the live region; every e2e spec
 * must go through it instead of querying the literal string directly.
 */
const CANCELLED_TEXT = "This reservation has been cancelled.";
const BARE_LOCATOR = `getByText("${CANCELLED_TEXT}")`;

function listSpecFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSpecFiles(path);
    return entry.name.endsWith(".spec.ts") ? [path] : [];
  });
}

describe("e2e specs use the disambiguated cancelled-reservation locator", () => {
  const specFiles = listSpecFiles(__dirname);
  expect(specFiles.length).toBeGreaterThan(0);

  it.each(specFiles)("%s does not query the bare cancelled-reservation text", (file) => {
    const source = readFileSync(resolve(__dirname, file), "utf8");
    expect(source).not.toContain(BARE_LOCATOR);
  });
});
