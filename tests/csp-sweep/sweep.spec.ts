/**
 * Main-route CSP sweep (#15758). Fails on any securitypolicyviolation or CSP
 * console error under the production policy.
 */

import { test, expect } from "@playwright/test";
import { buildCspDirectives } from "../../infrastructure/worker/csp.js";
import { applyEdgeCsp, isCspConsoleMessage } from "./apply-edge-csp";

const ROUTES = [
  { app: "marketing", url: "http://localhost:4174/" },
  { app: "marketing", url: "http://localhost:4174/status" },
  { app: "marketing", url: "http://localhost:4174/metrics" },
  { app: "marketing", url: "http://localhost:4174/shipped" },
  { app: "marketing", url: "http://localhost:4174/designs" },
  { app: "rialto", url: "http://localhost:4173/rialto/" },
  { app: "rialto", url: "http://localhost:4173/rialto/components/button" },
  { app: "rialto", url: "http://localhost:4173/rialto/demos/login" },
  { app: "hospitality", url: "http://localhost:4175/hospitality/" },
  { app: "hospitality", url: "http://localhost:4175/hospitality/book/demo-bistro" },
  { app: "hospitality", url: "http://localhost:4175/hospitality/v/demo-bistro" },
  { app: "gen", url: "http://localhost:4176/gen/" },
] as const;

for (const { app, url } of ROUTES) {
  test(`${app} ${url} runs clean under the production CSP`, async ({ context, page }) => {
    const recorder = await applyEdgeCsp(context);
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && isCspConsoleMessage(message.text())) {
        consoleErrors.push(message.text());
      }
    });

    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    const policy = response?.headers()["content-security-policy"];
    expect(policy, "navigation must carry the production CSP").toBeTruthy();
    expect(policy).not.toMatch(/style-src[^;]*'unsafe-inline'/);
    const nonce = /'nonce-([0-9a-f]{32})'/.exec(policy ?? "")?.[1];
    expect(nonce).toBeTruthy();
    expect(policy).toBe(buildCspDirectives(nonce!));

    await expect(page.locator("body")).toBeVisible();
    await page.waitForLoadState("load");

    expect(await recorder.drain(page), `${url} raised a CSP violation`).toEqual([]);
    expect(consoleErrors, `${url} logged a CSP console error`).toEqual([]);
  });
}
