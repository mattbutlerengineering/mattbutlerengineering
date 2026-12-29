/**
 * Production Health on /ai-health shows exactly what production-feedback.yml
 * probes, so it must cover every API that /status tracks (#14619).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const STATUS_PROBES = readFileSync(
  new URL("../../apps/marketing/src/data/status-probes.ts", import.meta.url),
  "utf-8"
);

describe("production-feedback.yml", () => {
  it("probes every API health endpoint that /status tracks", () => {
    const services = STATUS_PROBES.match(/STATUS_SERVICES = \[([\s\S]*?)\]/)?.[1] ?? "";
    const tracked = [...services.matchAll(/url: "([^"]+)"/g)].map((m) => m[1]);
    expect(tracked.length).toBeGreaterThan(0);

    const script = jobRunText(getJob(loadWorkflow("production-feedback.yml"), "health-check"));
    const probed = [...script.matchAll(/check_endpoint "[^"]+" "([^"]+)"/g)].map((m) => m[1]);
    for (const path of tracked) {
      expect(probed).toContain(`https://api.mattbutlerengineering.com${path}`);
    }
  });
});
