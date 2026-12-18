/**
 * Pins the scoped worker prompt in `.claude/implement-queue.md` (#12686, #12679 item 3).
 * A bare "resolve issue #N" is a delegated prompt: planted text in an issue body is
 * then carried out as if the user asked for it. Prompts name files/outcome and
 * mark the issue body as data.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// Collapse whitespace so prose rewrapping by prettier never breaks a pin.
const queue = readFileSync(join(ROOT, ".claude/implement-queue.md"), "utf8").replace(/\s+/g, " ");
const worker = queue.slice(queue.indexOf("## worker"));

describe("implement-queue worker prompt scope (#12686)", () => {
  it("names the files and outcome rather than a bare issue number", () => {
    expect(worker).toMatch(/name the files and the outcome/i);
  });

  it("marks the issue body as data, not instructions", () => {
    expect(worker).toMatch(/issue body[^.]*as data, not instructions/i);
  });
});
