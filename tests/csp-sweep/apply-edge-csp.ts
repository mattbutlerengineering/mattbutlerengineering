/**
 * Shared Playwright fixture: serve documents under the production CSP (#15758).
 * Policy and nonce injection come from infrastructure/worker/csp.js.
 */

import type { BrowserContext, Page } from "@playwright/test";
import { buildCspDirectives, injectNonceIntoHtml } from "../../infrastructure/worker/csp.js";

export type CspViolation = {
  effectiveDirective: string;
  blockedURI: string;
  sample: string;
  documentURI: string;
};

const STORE_KEY = "__edgeCspViolations__";

type ViolationStore = { [STORE_KEY]?: CspViolation[] };

export async function applyEdgeCsp(context: BrowserContext): Promise<{
  drain(page: Page): Promise<CspViolation[]>;
}> {
  await context.addInitScript((key: string) => {
    const store: unknown[] = [];
    (window as unknown as Record<string, unknown>)[key] = store;
    document.addEventListener("securitypolicyviolation", (event) => {
      store.push({
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sample: event.sample,
        documentURI: event.documentURI,
      });
    });
  }, STORE_KEY);

  await context.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      await route.continue();
      return;
    }

    const response = await route.fetch();
    const nonce = crypto.randomUUID().replace(/-/g, "");
    const original = await response.text();
    const body = injectNonceIntoHtml(original, nonce);

    const headers: Record<string, string> = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    headers["content-security-policy"] = buildCspDirectives(nonce);

    await route.fulfill({ status: response.status(), headers, body });
  });

  return {
    async drain(page: Page): Promise<CspViolation[]> {
      return page.evaluate((key: string) => {
        const store = (window as unknown as ViolationStore)[key as typeof STORE_KEY];
        if (!Array.isArray(store)) {
          throw new Error(`applyEdgeCsp: no violation store on ${document.documentURI}`);
        }
        return store.splice(0, store.length);
      }, STORE_KEY);
    },
  };
}

export function isCspConsoleMessage(text: string): boolean {
  return /content security policy|refused to (apply|execute|load|connect|frame)/i.test(text);
}
