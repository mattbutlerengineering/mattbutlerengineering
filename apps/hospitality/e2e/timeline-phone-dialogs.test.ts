import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { enableReducedMotion } from "./helpers/timeline-motion.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SPEC_PATH = resolve(__dirname, "timeline-phone-dialogs.spec.ts");

function extractDescribeBlock(source: string, title: string): string {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `test\\.describe\\(["'\`]${escaped}["'\`]\\s*,\\s*\\(\\)\\s*=>\\s*\\{`
  ).exec(source);
  if (!match) throw new Error(`Could not find test.describe("${title}")`);
  const start = match.index;
  let depth = 0;
  let started = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") {
      depth += 1;
      started = true;
    } else if (ch === "}") {
      depth -= 1;
      if (started && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated test.describe("${title}")`);
}

describe("enableReducedMotion (#12749)", () => {
  it("emulates prefers-reduced-motion: reduce on the page", async () => {
    const emulateMedia = vi.fn(async () => undefined);
    await enableReducedMotion({ emulateMedia });
    expect(emulateMedia).toHaveBeenCalledTimes(1);
    expect(emulateMedia).toHaveBeenCalledWith({ reducedMotion: "reduce" });
  });
});

describe("timeline-phone-dialogs.spec.ts motion scoping (#12749)", () => {
  const source = readFileSync(SPEC_PATH, "utf8");

  it("keeps full motion as the file-level default", () => {
    const firstSuite = source.indexOf("test.describe(");
    expect(firstSuite).toBeGreaterThan(0);
    const preamble = source.slice(0, firstSuite);
    expect(preamble).not.toContain("emulateMedia");
    expect(preamble).not.toContain("reducedMotion");
    expect(preamble).not.toContain("enableReducedMotion(");
  });

  it("scopes reduced motion to the 8 save-failure Escape tests and 8 Enter-retry tests", () => {
    const escapeDuringSave = extractDescribeBlock(
      source,
      "Escape while a save is in flight (#8029)"
    );
    expect(escapeDuringSave).toContain('reducedMotion: "reduce"');
    expect(escapeDuringSave).not.toContain("enableReducedMotion");

    const failedSaveUnderDialog = extractDescribeBlock(
      source,
      "A failed save with the details surface under its dialog (#8031)"
    );
    const paletteOverIt = extractDescribeBlock(
      failedSaveUnderDialog,
      "with the command palette over it"
    );
    const phoneAndTabletRetryBlock = failedSaveUnderDialog.replace(paletteOverIt, "");

    expect(phoneAndTabletRetryBlock).toContain("enableReducedMotion");
    expect(paletteOverIt).not.toContain("enableReducedMotion");
    expect(paletteOverIt).not.toContain("reducedMotion");
  });

  it("scopes reduced motion to the two party-switch late-response matrices (#12750)", () => {
    const confirmationPartySwitch = extractDescribeBlock(
      source,
      "A confirmation stays with its party (#8031)"
    );
    expect(confirmationPartySwitch).toContain('reducedMotion: "reduce"');
    expect(confirmationPartySwitch).not.toContain("enableReducedMotion");
    expect(confirmationPartySwitch).toContain('holdRequests(directEntryPage, url, "PATCH")');

    const failureAfterDialogGone = extractDescribeBlock(
      source,
      "A failure after its dialog has gone, with the party open again (#8031)"
    );
    expect(failureAfterDialogGone).toContain("enableReducedMotion");
    expect(failureAfterDialogGone).toContain('holdRequests(directEntryPage, url, "PATCH")');
  });

  it("keeps full motion and waits for settled overlay frames in late-response dialog tests (#12751)", () => {
    const lateUnderWalkIn = extractDescribeBlock(
      source,
      "A late response under the walk-in dialog (#8031)"
    );
    expect(lateUnderWalkIn).not.toContain("enableReducedMotion");
    expect(lateUnderWalkIn).not.toContain("reducedMotion");
    expect(lateUnderWalkIn).toContain("clickWhenSettled(");
    expect(lateUnderWalkIn).toContain("waitForPageIdle(");
    expect(lateUnderWalkIn).toContain("expectFocusInside(walkIn)");
    expect(lateUnderWalkIn).toContain("expect(save.held.length).toBe(1)");
  });

  const FULL_MOTION_SUITES = [
    "Timeline phone drawer dialogs (#8004)",
    "Walk-in dialog over the details drawer (#8010)",
    "Resizing with a dialog open (#8029)",
    "Edit across a tablet-to-desktop resize (#8029)",
    "Seat now over an open sheet (#8029)",
    "A Seat Guest response that arrives late (#8029)",
    "A table status result under an overlay (#8029)",
    "A resize during a seat (#8031)",
    "A late response under the walk-in dialog (#8031)",
    "A table status change (#8031)",
  ] as const;

  it.each(FULL_MOTION_SUITES)("keeps full motion intact for %s", (suiteTitle) => {
    const block = extractDescribeBlock(source, suiteTitle);
    expect(block).not.toContain("enableReducedMotion");
    expect(block).not.toContain("emulateMedia");
    expect(block).not.toContain("reducedMotion");
  });
});
