/**
 * Tests for the response-formatter module.
 *
 * Covers security headers, cache-control rules, nonce generation,
 * HTML rewriting, and branded error pages — all without needing
 * a Worker runtime.
 */

import { describe, it, expect, vi } from "vitest";
import {
  buildSecurityHeaders,
  cacheControlFor,
  generateNonce,
  addHeaders,
  brandedErrorPage,
  readCspPolicy,
} from "./response-formatter.js";

// ── HTMLRewriter mock (same as edge-router.test.js) ──────────────────
class MockHTMLRewriter {
  constructor() {
    this.handlers = [];
  }

  on(selector, handler) {
    this.handlers.push({ selector, handler });
    return this;
  }

  transform(response) {
    const scriptHandler = this.handlers.find((h) => h.selector === "script");
    if (!scriptHandler) return response;

    let nonce = "";
    const mockElement = {
      setAttribute(attr, value) {
        if (attr === "nonce") nonce = value;
      },
    };
    scriptHandler.handler.element(mockElement);

    if (!nonce) return response;

    const reader = response.body?.getReader();
    if (!reader) return response;

    const stream = new ReadableStream({
      async start(controller) {
        const chunks = [];
        let done = false;
        while (!done) {
          const result = await reader.read();
          done = result.done;
          if (result.value) chunks.push(result.value);
        }
        const decoder = new TextDecoder();
        const text = chunks.map((c) => decoder.decode(c, { stream: true })).join("");
        const rewritten = text
          .replace(/<script/g, `<script nonce="${nonce}"`)
          .replace(/<style/g, `<style nonce="${nonce}"`);
        controller.enqueue(new TextEncoder().encode(rewritten));
        controller.close();
      },
    });

    return new Response(stream, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
}

globalThis.HTMLRewriter = MockHTMLRewriter;

// ── topologyConfig mock (same structure as routes-config.json) ───────
// response-formatter.js needs cacheClasses and the securityCsp KV key.
// We mock the module so tests don't depend on the actual JSON file.
vi.mock("./routes-config.json", () => ({
  default: {
    kvKeys: {
      securityCsp: "security/csp",
    },
    cacheClasses: {
      "static-site": {
        hashedAssets: "public, max-age=31536000, immutable",
        html: "public, max-age=0, must-revalidate",
      },
    },
  },
}));

describe("response-formatter", () => {
  describe("generateNonce", () => {
    it("returns a 32-char hex string", () => {
      const nonce = generateNonce();
      expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    });

    it("returns a unique value each call", () => {
      const n1 = generateNonce();
      const n2 = generateNonce();
      expect(n1).not.toBe(n2);
    });
  });

  describe("buildSecurityHeaders", () => {
    it("returns HSTS header", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
    });

    it("returns X-Frame-Options DENY", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["X-Frame-Options"]).toBe("DENY");
    });

    it("returns X-Content-Type-Options nosniff", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    });

    it("returns X-XSS-Protection 0", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["X-XSS-Protection"]).toBe("0");
    });

    it("returns Referrer-Policy", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    });

    it("returns Permissions-Policy with camera, microphone, geolocation, payment", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["Permissions-Policy"]).toContain("camera=()");
      expect(headers["Permissions-Policy"]).toContain("microphone=(self)");
      expect(headers["Permissions-Policy"]).toContain("geolocation=()");
      expect(headers["Permissions-Policy"]).toContain("payment=()");
    });

    it("returns Content-Security-Policy with nonce in script-src", () => {
      const nonce = "deadbeef1234567890abcdef01234567";
      const headers = buildSecurityHeaders(nonce, null);
      expect(headers["Content-Security-Policy"]).toContain(`'nonce-${nonce}'`);
    });

    it("CSP includes default-src self", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["Content-Security-Policy"]).toContain("default-src 'self'");
    });

    it("CSP connect-src includes extraConnectSrc origins when passed", () => {
      const headers = buildSecurityHeaders("abc123", null, ["https://mattbutlerengineering.com"]);
      expect(headers["Content-Security-Policy"]).toContain("https://mattbutlerengineering.com");
    });

    it("declares the csp-endpoint reporting group the CSP report-to names (#8895)", () => {
      const headers = buildSecurityHeaders("abc123", null);
      expect(headers["Reporting-Endpoints"]).toBe('csp-endpoint="/csp-report"');
    });
  });

  describe("cacheControlFor", () => {
    it("returns immutable cache for /assets/ paths", () => {
      expect(cacheControlFor("/assets/main.abc123.css")).toBe(
        "public, max-age=31536000, immutable"
      );
    });

    it("returns null for non-asset paths (handled by addHeaders based on content-type)", () => {
      expect(cacheControlFor("/")).toBeNull();
      expect(cacheControlFor("/about")).toBeNull();
    });

    it("returns immutable for nested /assets/ paths", () => {
      expect(cacheControlFor("/hospitality/assets/chunk.abc.js")).toBe(
        "public, max-age=31536000, immutable"
      );
    });
  });

  describe("addHeaders", () => {
    it("adds security headers to a response", async () => {
      const nonce = generateNonce();
      const response = new Response("hello", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
      const result = addHeaders(response, "/", nonce, null);
      expect(result.headers.get("X-Frame-Options")).toBe("DENY");
      expect(result.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
    });

    it("sets immutable cache for /assets/ path", async () => {
      const response = new Response("body { }", {
        status: 200,
        headers: { "Content-Type": "text/css" },
      });
      const result = addHeaders(response, "/assets/main.abc.css", generateNonce(), null);
      expect(result.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    });

    it("drops validators from HTML so a 304 never pairs a fresh nonce with a cached body", () => {
      const response = new Response("<html></html>", {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          ETag: '"abc"',
          "Last-Modified": "Mon, 16 Nov 2026 00:00:00 GMT",
        },
      });
      const result = addHeaders(response, "/", generateNonce(), null);
      expect(result.headers.get("ETag")).toBeNull();
      expect(result.headers.get("Last-Modified")).toBeNull();
    });

    it("keeps validators on hashed assets", () => {
      const response = new Response("x", {
        status: 200,
        headers: { "Content-Type": "text/css", ETag: '"abc"' },
      });
      const result = addHeaders(response, "/assets/main.abc.css", generateNonce(), null);
      expect(result.headers.get("ETag")).toBe('"abc"');
    });

    it("sets must-revalidate cache for HTML responses", async () => {
      const response = new Response("<html></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
      const result = addHeaders(response, "/", generateNonce(), null);
      expect(result.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    });

    it("injects nonce into <script> tags for HTML responses", async () => {
      const nonce = "deadbeef1234567890abcdef01234567";
      const response = new Response('<html><script type="module">;</script></html>', {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
      const result = addHeaders(response, "/", nonce, null);
      const body = await result.text();
      expect(body).toContain(`nonce="${nonce}"`);
    });

    it("does not inject nonce for non-HTML responses", async () => {
      const nonce = "deadbeef1234567890abcdef01234567";
      const response = new Response("body { color: red; }", {
        status: 200,
        headers: { "Content-Type": "text/css" },
      });
      const result = addHeaders(response, "/style.css", nonce, null);
      const body = await result.text();
      expect(body).not.toContain("nonce");
    });

    it("preserves response status code", async () => {
      const response = new Response("not found", { status: 404 });
      const result = addHeaders(response, "/missing", generateNonce(), null);
      expect(result.status).toBe(404);
    });
  });

  describe("brandedErrorPage", () => {
    it("returns a Response with the given status code", () => {
      const response = brandedErrorPage(503, "Service unavailable", "req-123");
      expect(response.status).toBe(503);
    });

    it("returns HTML content type", () => {
      const response = brandedErrorPage(502, "Bad gateway", "req-456");
      expect(response.headers.get("Content-Type")).toContain("text/html");
    });

    it("returns no-store cache control", () => {
      const response = brandedErrorPage(503, "Error", "req-789");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    });

    it("includes request ID in HTML body", async () => {
      const response = brandedErrorPage(503, "Error", "my-request-id-xyz");
      const body = await response.text();
      expect(body).toContain("my-request-id-xyz");
    });

    it("adds security headers when nonce is provided", () => {
      const nonce = "deadbeef1234567890abcdef01234567";
      const response = brandedErrorPage(503, "Error", "req-id", nonce, null);
      expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    });

    it("nonces the error page <style> so style-src can allow it (#15758)", async () => {
      const nonce = "deadbeef1234567890abcdef01234567";
      const body = await brandedErrorPage(503, "Error", "req-id", nonce, null).text();
      expect(body).toContain(`<style nonce="${nonce}">`);
    });

    it("does not add security headers when nonce is empty string", () => {
      const response = brandedErrorPage(503, "Error", "req-id", "");
      // When nonce is empty/falsy, security headers are NOT added
      expect(response.headers.get("X-Frame-Options")).toBeNull();
    });
  });

  describe("brandedErrorPage accessibility and recovery (#12469)", () => {
    const render = (status = 503, requestId = "req-1") =>
      brandedErrorPage(status, "Error", requestId, "abc", null).text();

    it("has a main landmark and one focused heading", async () => {
      const body = await render();
      expect(body).toContain("<main");
      expect(body.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(body).toMatch(/<h1 tabindex="-1" autofocus>/);
    });

    it("follows the visitor's light or dark preference", async () => {
      const body = await render();
      expect(body).toContain("color-scheme: light dark");
      expect(body).toContain("prefers-color-scheme: dark");
    });

    it("offers retry, home and status links that work without scripts", async () => {
      const body = await render();
      expect(body).toContain('<a href="">Try again</a>');
      expect(body).toContain('<a href="/">Go to the homepage</a>');
      expect(body).toContain('href="https://mattbutlerengineering.com/status"');
    });

    it("never reloads the page on its own", async () => {
      const body = await render();
      expect(body).not.toContain("<script");
      expect(body).not.toContain("location.reload");
    });

    it("says a timeout is slow and other failures are ours", async () => {
      expect(await render(504)).toContain("The kitchen is running behind.");
      expect(await render(500)).toContain("The kitchen dropped a plate.");
    });

    it("escapes the caller-supplied request ID", async () => {
      const body = await render(503, `"><img src=x onerror=alert(1)>&`);
      expect(body).not.toContain("<img");
      expect(body).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&amp;");
    });
  });

  describe("brandedErrorPage language (#12469)", () => {
    const render = (acceptLanguage, status = 503) =>
      brandedErrorPage(status, "Error", "req-1", "abc", null, acceptLanguage).text();

    it.each([
      [undefined, "en-US", "The kitchen dropped a plate."],
      ["de-DE,de;q=0.9", "en-US", "The kitchen dropped a plate."],
      ["en-GB,en;q=0.9", "en-GB", "The kitchen dropped a plate."],
      ["es-ES,es;q=0.9,en;q=0.8", "es-MX", "A la cocina se le cayó un plato."],
      ["fr-CA", "fr-CA", "La cuisine a échappé une assiette."],
      ["de, en;q=0.3, FR;q=0.8", "fr-CA", "La cuisine a échappé une assiette."],
      ["fr;q=0, es;q=0.5", "es-MX", "A la cocina se le cayó un plato."],
    ])("serves %j as %s", async (header, lang, title) => {
      const body = await render(header);
      expect(body).toContain(`<html lang="${lang}">`);
      expect(body).toContain(`>${title}</h1>`);
    });

    it("translates the links and the timeout copy", async () => {
      const body = await render("es-MX", 504);
      expect(body).toContain("La cocina va atrasada.");
      expect(body).toContain('<a href="">Reintentar</a>');
      expect(body).not.toContain("Go to the homepage");
    });

    it("escapes translated copy", async () => {
      expect(await render("fr-CA")).toContain("Aller à la page d&#39;accueil");
    });
  });

  describe("readCspPolicy", () => {
    it("returns parsed JSON from KV", async () => {
      const kv = {
        get: async (key, format) => {
          if (key === "security/csp" && format === "json") {
            return { "img-src": "'self' https://cdn.example.com" };
          }
          return null;
        },
      };
      const result = await readCspPolicy(kv);
      expect(result).toEqual({ "img-src": "'self' https://cdn.example.com" });
    });

    it("returns null when KV key is missing", async () => {
      const kv = { get: async () => null };
      const result = await readCspPolicy(kv);
      expect(result).toBeNull();
    });

    it("returns null when KV throws", async () => {
      const kv = {
        get: async () => {
          throw new Error("KV unavailable");
        },
      };
      const result = await readCspPolicy(kv);
      expect(result).toBeNull();
    });
  });
});
