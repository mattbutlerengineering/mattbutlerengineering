import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SKILL_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../.claude/skills/ideate/SKILL.md"
);
const skill = readFileSync(SKILL_PATH, "utf8");

/** The text from `heading` to the next heading of any level, on one line. */
function section(heading) {
  const start = skill.indexOf(`${heading}\n`);
  expect(start, `missing heading: ${heading}`).toBeGreaterThan(-1);
  const body = skill.slice(start + heading.length);
  return body.split(/\n#{2,3} /)[0].replace(/\s+/g, " ");
}

// #11463: a run that crashed left a 2-proposal batch, which nothing noticed.
describe("/ideate partial batch", () => {
  it("detects a short task-list before the batch can be processed or closed", () => {
    const find = section("### 1. Find the current batch");

    expect(find).toContain("**Partial batch**");
    expect(find).toContain("fewer than 4 task-list lines");
    expect(find).toContain("never close a partial batch");
  });

  // #11483
  it("reports the added proposals and their veto window in the top-up comment", () => {
    const find = section("### 1. Find the current batch");

    expect(find).toContain("the URL of each proposal added to the list");
    expect(find).toContain("veto window");
    expect(find).toContain("`createdAt` + 66h");
  });

  it("lets the batch timeout close a partial batch", () => {
    const find = section("### 1. Find the current batch");
    const sweep = section("### 4. Completion sweep");

    expect(find).toContain("Past the 28/31-day batch timeout (step 4)");
    expect(find).toContain("skip the top-up");
    expect(sweep).toContain("partial or not");
  });

  // #11490: a flip past the timeout would restart the 28-day clock.
  it("flips nothing past the batch timeout", () => {
    const flip = section(
      "### 3. Flip proposals past the veto window (max 2 per run, minus open feature runs)"
    );

    expect(flip).toContain("Past the 28/31-day batch timeout (step 4), flip nothing");
  });

  // #11490
  it("defers and closes undecomposed proposals when the batch times out", () => {
    const sweep = section("### 4. Completion sweep");

    expect(sweep).toContain("label every open undecomposed proposal `deferred` and close it");
  });

  // #11490: an old orphan's `createdAt` + 66h is already past.
  it("says an orphan older than the veto window can be decomposed now", () => {
    const find = section("### 1. Find the current batch");

    expect(find).toContain("already older than 66h");
    expect(find).toContain("can be decomposed now");
  });

  it("recovers proposals left open with no batch issue instead of aborting", () => {
    const gate = section("### 1. WIP gate (defense in depth)");

    expect(gate).toContain("no open `ideation-batch` but open `feature-proposal`");
    expect(gate).toContain("Partial batch");
  });
});
