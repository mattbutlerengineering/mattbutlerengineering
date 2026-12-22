/**
 * Golden-file behavioural test for the exact `pending_operations` scrubber in
 * `.github/workflows/pulumi-up.yml` ("Pulumi Cancel + Clear Pending Operations").
 *
 * Extracts the inline `python3 -c "..."` code straight from the workflow YAML
 * and executes it via real `python3` against sanitized `pulumi stack export`
 * JSON fixtures (with pending ops, empty pending ops, and omitted key).
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const WORKFLOW = readFileSync(join(ROOT, ".github/workflows/pulumi-up.yml"), "utf8");

const WITH_PENDING_JSON = readFileSync(
  join(__dirname, "fixtures", "pulumi-state-with-pending-ops.json"),
  "utf8"
);
const NO_PENDING_JSON = readFileSync(
  join(__dirname, "fixtures", "pulumi-state-no-pending-ops.json"),
  "utf8"
);

/** Extract the exact double-quoted python3 -c body from pulumi-up.yml. */
function extractPythonScrubber(source) {
  const stepStart = source.indexOf("- name: Pulumi Cancel + Clear Pending Operations");
  const stepEnd = source.indexOf("- name: Pulumi Refresh");
  if (stepStart === -1 || stepEnd === -1 || stepEnd <= stepStart) {
    throw new Error("Could not locate 'Pulumi Cancel + Clear Pending Operations' step");
  }
  const step = source.slice(stepStart, stepEnd);
  const match = step.match(/python3\s+-c\s+"([\s\S]*?)"\s*\|\s*pulumi\s+stack\s+import/);
  if (!match) {
    throw new Error("Could not extract python3 pending_operations scrubber from pulumi-up.yml");
  }
  // Dedent the YAML block scalar (10 spaces in pulumi-up.yml).
  return match[1]
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n")
    .trim();
}

const PYTHON_SCRUBBER = extractPythonScrubber(WORKFLOW);

const HAS_PYTHON3 = spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0;
// Skip only on non-Linux dev machines lacking python3; Linux CI runners must execute this (#13106).
const describeWithPython = describe.skipIf(process.platform !== "linux" && !HAS_PYTHON3);

function runScrubber(inputJson) {
  return spawnSync("python3", ["-c", PYTHON_SCRUBBER], {
    input: inputJson,
    encoding: "utf8",
  });
}

describe("pulumi-up.yml pending_operations scrubber extraction", () => {
  it("contains no shell-interpolated tokens inside the double-quoted python3 -c body", () => {
    expect(PYTHON_SCRUBBER).toContain("pending_operations");
    expect(PYTHON_SCRUBBER).not.toMatch(/[$`\\]/);
  });
});

describeWithPython("pulumi-up.yml pending_operations scrubber executed with python3", () => {
  it("clears non-empty pending_operations while preserving all other state fields", () => {
    const input = JSON.parse(WITH_PENDING_JSON);
    const result = runScrubber(WITH_PENDING_JSON);

    expect(result.status).toBe(0);
    expect(result.stderr.trim()).toBe("Clearing 2 pending operations");

    const output = JSON.parse(result.stdout);
    const expected = JSON.parse(NO_PENDING_JSON);
    expect(output).toEqual(expected);

    // Explicitly assert every sibling field matches input verbatim.
    expect(output.version).toBe(input.version);
    expect(output.deployment.manifest).toEqual(input.deployment.manifest);
    expect(output.deployment.secrets_providers).toEqual(input.deployment.secrets_providers);
    expect(output.deployment.resources).toEqual(input.deployment.resources);
    expect(output.deployment.pending_operations).toEqual([]);
  });

  it("leaves state unchanged and stderr empty when pending_operations is already empty", () => {
    const input = JSON.parse(NO_PENDING_JSON);
    const result = runScrubber(NO_PENDING_JSON);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(input);
  });

  it("leaves state unchanged and does not inject pending_operations when key is absent", () => {
    const input = JSON.parse(NO_PENDING_JSON);
    delete input.deployment.pending_operations;

    const result = runScrubber(JSON.stringify(input));

    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");

    const output = JSON.parse(result.stdout);
    expect(output).toEqual(input);
    expect("pending_operations" in output.deployment).toBe(false);
  });
});
