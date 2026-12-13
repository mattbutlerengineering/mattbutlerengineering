import { describe, it, expect, vi } from "vitest";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mockPublicProposal } from "./api-mocks.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// #11939: the ui-quality capture of /p/:token hit a 502 from the unmocked proposal API.
describe("mockPublicProposal", () => {
  it("serves a 200 proposal body for the proposal read URL only", async () => {
    let matcher: RegExp | undefined;
    let handler: ((route: unknown) => unknown) | undefined;
    const page = {
      route: vi.fn(async (m: RegExp, h: (route: unknown) => unknown) => {
        matcher = m;
        handler = h;
      }),
    } as unknown as Page;
    await mockPublicProposal(page);
    expect(matcher?.test("http://localhost:4177/public/v1/proposals/ui-quality-proposal")).toBe(
      true
    );
    expect(matcher?.test("http://localhost:4177/public/v1/proposals/t/accept")).toBe(false);
    const fulfill = vi.fn();
    await handler?.({ fulfill });
    const arg = fulfill.mock.calls[0]?.[0] as { status: number; body: string };
    expect(arg.status).toBe(200);
    const body = JSON.parse(arg.body).data as {
      venue: { name: string; currencyCode: string };
      status: string;
      tables: unknown[];
    };
    expect(body.venue.name).toBeTruthy();
    expect(body.status).toBe("SENT");
    expect(body.tables.length).toBeGreaterThan(0);
  });

  it("is installed by the ui-quality capture spec", () => {
    const src = readFileSync(resolve(__dirname, "ui-quality.capture.ts"), "utf8");
    expect(src).toContain("mockPublicProposal(page)");
  });
});
