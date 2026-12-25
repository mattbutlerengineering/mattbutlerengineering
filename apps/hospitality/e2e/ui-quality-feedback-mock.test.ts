import { describe, it, expect, vi } from "vitest";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { GuestFeedbackContextSchema } from "@mbe/types";
import { mockPublicFeedback } from "./api-mocks.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// #13817: the ui-quality capture of /feedback/:token hit a 502 from the unmocked feedback API.
describe("mockPublicFeedback", () => {
  it("serves an unsubmitted feedback context for the feedback read URL only", async () => {
    let matcher: RegExp | undefined;
    let handler: ((route: unknown) => unknown) | undefined;
    const page = {
      route: vi.fn(async (m: RegExp, h: (route: unknown) => unknown) => {
        matcher = m;
        handler = h;
      }),
    } as unknown as Page;
    await mockPublicFeedback(page);
    expect(matcher?.test("http://localhost:4177/public/v1/feedback/ui-quality-feedback")).toBe(
      true
    );
    expect(matcher?.test("http://localhost:4177/public/v1/feedback/t/extra")).toBe(false);
    const fulfill = vi.fn();
    await handler?.({ fulfill });
    const arg = fulfill.mock.calls[0]?.[0] as { status: number; body: string };
    expect(arg.status).toBe(200);
    const body = GuestFeedbackContextSchema.parse(JSON.parse(arg.body).data);
    // The form, not the "already submitted" card, is what the capture should judge.
    expect(body.submitted).toBe(false);
  });

  it("is installed by the ui-quality capture spec", () => {
    const src = readFileSync(resolve(__dirname, "ui-quality.capture.ts"), "utf8");
    expect(src).toContain("mockPublicFeedback(page)");
  });

  // #13816: Apps Visual Regression failed on unmocked guest requests from these two routes.
  it("is answered by the visual harness's route table", () => {
    const src = readFileSync(resolve(__dirname, "visual.spec.ts"), "utf8");
    expect(src).toContain("public\\/v1\\/feedback\\/");
    expect(src).toContain("manage\\/group-recognition");
  });
});
