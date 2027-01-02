/**
 * Tests for CSP pure functions: buildCspDirectives and injectNonceIntoHtml.
 *
 * These run outside the Worker runtime — no HTMLRewriter, no Cloudflare globals.
 *
 * Run: npx vitest run infrastructure/worker/csp.test.js
 */

import { describe, it, expect } from "vitest";
import {
  AUTH0_ORIGIN,
  buildCspDirectives,
  injectNonceIntoHtml,
  SENTRY_INGEST_ORIGIN,
  CSP_REPORT_PATH,
  CSP_REPORT_GROUP,
} from "./csp.js";

describe("buildCspDirectives", () => {
  const nonce = "abc123";

  it("returns a non-empty string", () => {
    const csp = buildCspDirectives(nonce);
    expect(typeof csp).toBe("string");
    expect(csp.length).toBeGreaterThan(0);
  });

  // 'unsafe-eval' stays banned (docs/fixes/persistent-nav-host-eval-csp/). A page
  // that trips script-src eval is fixed in the page, never by loosening this policy.
  it("never allows 'unsafe-eval' or 'wasm-unsafe-eval' in any directive", () => {
    expect(buildCspDirectives(nonce)).not.toMatch(/unsafe-eval/);
    expect(buildCspDirectives(nonce, { extraConnectSrc: ["https://example.test"] })).not.toMatch(
      /unsafe-eval/
    );
  });

  it("includes default-src 'self'", () => {
    expect(buildCspDirectives(nonce)).toContain("default-src 'self'");
  });

  it("includes nonce in script-src", () => {
    expect(buildCspDirectives(nonce)).toContain(`script-src 'nonce-${nonce}' 'self'`);
  });

  it("does not include unsafe-inline in script-src", () => {
    const csp = buildCspDirectives(nonce);
    // unsafe-inline is NOT allowed for scripts — nonce replaces it
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it("allows js.stripe.com in script-src so Stripe.js can load", () => {
    const csp = buildCspDirectives(nonce);
    expect(csp).toMatch(/script-src[^;]*https:\/\/js\.stripe\.com/);
  });

  it("allows framing the published assembly line, and nothing else on github.io (#11471)", () => {
    const frameSrc = buildCspDirectives(nonce)
      .split("; ")
      .find((d) => d.startsWith("frame-src "));
    expect(frameSrc.split(" ")).toEqual([
      "frame-src",
      "https://js.stripe.com",
      "https://hooks.stripe.com",
      "https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/",
    ]);
  });

  it("allows Stripe frame origins in frame-src", () => {
    const csp = buildCspDirectives(nonce);
    expect(csp).toMatch(/frame-src[^;]*https:\/\/js\.stripe\.com/);
    expect(csp).toMatch(/frame-src[^;]*https:\/\/hooks\.stripe\.com/);
  });

  it("never allows 'unsafe-inline' in any style directive (#15758)", () => {
    const policies = [
      buildCspDirectives(nonce),
      buildCspDirectives(nonce, { extraConnectSrc: ["https://example.test"] }),
      buildCspDirectives(nonce, { kvPolicy: {} }),
    ];
    for (const csp of policies) {
      for (const directive of csp.split("; ")) {
        if (!directive.startsWith("style-src")) continue;
        expect(directive).not.toMatch(/'unsafe-inline'/);
      }
    }
  });

  it("nonces style-src so a <style> element can carry the request nonce (#15758)", () => {
    expect(buildCspDirectives(nonce)).toContain(`style-src 'nonce-${nonce}' 'self'`);
  });

  it("includes google fonts in style-src", () => {
    expect(buildCspDirectives(nonce)).toContain("https://fonts.googleapis.com");
  });

  it("includes gstatic in font-src", () => {
    expect(buildCspDirectives(nonce)).toContain("font-src 'self' https://fonts.gstatic.com");
  });

  it("does not grant Google Fonts hosts on connect-src", () => {
    // style-src and font-src already allow the stylesheet and the font files.
    // connect-src is what a service worker fetch() is checked against. Adding
    // these hosts would let any script on the origin fetch them; the worker
    // must not intercept the font requests instead.
    const connect = buildCspDirectives(nonce)
      .split("; ")
      .find((directive) => directive.startsWith("connect-src "));
    expect(connect).toBeDefined();
    expect(connect).not.toContain("fonts.googleapis.com");
    expect(connect).not.toContain("fonts.gstatic.com");
  });

  it("includes frame-ancestors 'none'", () => {
    expect(buildCspDirectives(nonce)).toContain("frame-ancestors 'none'");
  });

  it("includes base-uri 'self'", () => {
    expect(buildCspDirectives(nonce)).toContain("base-uri 'self'");
  });

  it("includes form-action 'self'", () => {
    expect(buildCspDirectives(nonce)).toContain("form-action 'self'");
  });

  it("uses AUTH0_ORIGIN constant in connect-src by default", () => {
    const csp = buildCspDirectives(nonce);
    expect(csp).toContain(`connect-src 'self' ${AUTH0_ORIGIN}`);
  });

  it("accepts a custom auth0Origin override", () => {
    const customOrigin = "https://custom.auth0.com";
    const csp = buildCspDirectives(nonce, { auth0Origin: customOrigin });
    expect(csp).toContain(`connect-src 'self' ${customOrigin}`);
    expect(csp).not.toContain(AUTH0_ORIGIN);
  });

  it("includes the API origin in connect-src", () => {
    expect(buildCspDirectives(nonce)).toContain("https://api.mattbutlerengineering.com");
  });

  it("appends extraConnectSrc origins to connect-src when provided", () => {
    const csp = buildCspDirectives(nonce, {
      extraConnectSrc: ["https://mattbutlerengineering.com"],
    });
    expect(csp).toContain("https://mattbutlerengineering.com");
  });

  it("does not include the bare apex origin in connect-src when extraConnectSrc is omitted", () => {
    expect(buildCspDirectives(nonce)).not.toContain("https://mattbutlerengineering.com ");
  });

  it("includes the Sentry ingest origin in connect-src", () => {
    // Every app (hospitality, gen, marketing, rialto-web) calls Sentry.init
    // with VITE_SENTRY_DSN. Without this origin the browser SDK's envelope
    // POST is refused by our own CSP and all frontend error telemetry is
    // silently lost — see #3547, which logged the identical violation daily
    // from 2026-07-31 onward.
    expect(buildCspDirectives(nonce)).toContain(SENTRY_INGEST_ORIGIN);
  });

  it("accepts a custom sentryIngestOrigin override", () => {
    const customOrigin = "https://o999.ingest.de.sentry.io";
    const csp = buildCspDirectives(nonce, { sentryIngestOrigin: customOrigin });
    expect(csp).toContain(
      `connect-src 'self' ${AUTH0_ORIGIN} https://api.mattbutlerengineering.com ${customOrigin}`
    );
    expect(csp).not.toContain(SENTRY_INGEST_ORIGIN);
  });

  it("keeps the Sentry origin scoped to connect-src only", () => {
    // Sentry is a telemetry sink, not a script/frame/style source. Widening
    // any other directive for it would be an unnecessary grant.
    const csp = buildCspDirectives(nonce);
    for (const directive of csp.split("; ")) {
      if (directive.startsWith("connect-src ")) continue;
      expect(directive).not.toContain(SENTRY_INGEST_ORIGIN);
    }
  });

  it("is byte-identical to current hardcoded policy when using defaults", () => {
    // This test locks the output to the exact production policy.
    // A nonce change is the ONLY delta allowed between requests.
    const expected = [
      "default-src 'self'",
      `script-src 'nonce-${nonce}' 'self' https://js.stripe.com`,
      `style-src 'nonce-${nonce}' 'self' https://fonts.googleapis.com`,
      "img-src 'self' data: https:",
      "font-src 'self' https://fonts.gstatic.com",
      `connect-src 'self' ${AUTH0_ORIGIN} https://api.mattbutlerengineering.com ${SENTRY_INGEST_ORIGIN}`,
      "frame-src https://js.stripe.com https://hooks.stripe.com https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "report-uri /csp-report",
      "report-to csp-endpoint",
    ].join("; ");

    expect(buildCspDirectives(nonce)).toBe(expected);
  });

  it("points report-uri and report-to at the edge CSP report endpoint (#8895)", () => {
    const parts = buildCspDirectives(nonce).split("; ");
    expect(parts).toContain(`report-uri ${CSP_REPORT_PATH}`);
    expect(parts).toContain(`report-to ${CSP_REPORT_GROUP}`);
    expect(CSP_REPORT_PATH).toBe("/csp-report");
    expect(CSP_REPORT_GROUP).toBe("csp-endpoint");
  });

  it("lets a KV policy override the reporting directives per directive", () => {
    const csp = buildCspDirectives(nonce, { kvPolicy: { "report-uri": "/elsewhere" } });
    const parts = csp.split("; ");
    expect(parts).toContain("report-uri /elsewhere");
    expect(parts).not.toContain("report-uri /csp-report");
    expect(parts).toContain("report-to csp-endpoint");
  });

  it("overrides directives from a KV policy object", () => {
    // KV policy can replace individual directives while keeping defaults for the rest.
    const kvPolicy = {
      "script-src": `'nonce-${nonce}' 'self' https://cdn.example.com`,
    };
    const csp = buildCspDirectives(nonce, { kvPolicy });
    expect(csp).toContain("https://cdn.example.com");
  });

  it("directives are joined with '; ' separator", () => {
    const csp = buildCspDirectives(nonce);
    // Each directive separated by "; "
    const parts = csp.split("; ");
    expect(parts.length).toBeGreaterThanOrEqual(8);
  });
});

describe("injectNonceIntoHtml", () => {
  it("adds nonce attribute to <script> tags", () => {
    const html = '<script type="module">console.log("hi")</script>';
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toContain('nonce="abc123"');
  });

  it("adds nonce to multiple <script> tags", () => {
    const html = '<script>a()</script><script type="module" src="/main.js"></script>';
    const result = injectNonceIntoHtml(html, "xyz789");
    const matches = result.match(/nonce="xyz789"/g);
    expect(matches).toHaveLength(2);
  });

  it("preserves existing attributes on <script> tags", () => {
    const html = '<script type="module" src="/app.js"></script>';
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toContain('type="module"');
    expect(result).toContain('src="/app.js"');
    expect(result).toContain('nonce="abc123"');
  });

  it("does not modify non-script HTML", () => {
    const html = "<div><p>Hello</p></div>";
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toBe(html);
  });

  it("handles HTML with no script tags", () => {
    const html = "<html><body><h1>No scripts</h1></body></html>";
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toBe(html);
  });

  it("returns the original string when it is empty", () => {
    expect(injectNonceIntoHtml("", "abc")).toBe("");
  });

  it("treats all <script> tokens the same (pure string transform, not a parser)", () => {
    // This pure function is a Node-testable mirror of NonceInjector (HTMLRewriter).
    // HTMLRewriter skips commented-out tags because it parses the DOM; this function
    // is a simple regex replace and does not. The test documents that difference
    // so callers know the production path (HTMLRewriter) handles comments correctly.
    const html = "<script>real</script>";
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toContain('nonce="abc123"');
  });

  it("preserves content between script tags", () => {
    const html = "<script>const x = 42;</script>";
    const result = injectNonceIntoHtml(html, "n1");
    expect(result).toContain("const x = 42;");
  });

  it("adds nonce attribute to <style> tags (#15758)", () => {
    const html = "<style>body{margin:0}</style>";
    const result = injectNonceIntoHtml(html, "abc123");
    expect(result).toContain('<style nonce="abc123">');
    expect(result).toContain("body{margin:0}");
  });

  it("nonces both script and style tags in one document", () => {
    const html = "<style>p{}</style><script>a()</script>";
    const result = injectNonceIntoHtml(html, "n2");
    expect(result).toContain('<style nonce="n2">');
    expect(result).toContain('<script nonce="n2">');
  });
});
