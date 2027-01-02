/**
 * CSP policy pure functions — testable outside the Worker runtime.
 *
 * buildCspDirectives: assembles the Content-Security-Policy header value
 *   from a per-request nonce and an optional KV policy override.
 *
 * injectNonceIntoHtml: adds nonce="..." to every <script> and <style> tag
 *   in an HTML string. Mirrors what NonceInjector does via HTMLRewriter,
 *   but as a plain string transform so it can be unit-tested in Node.
 *
 * Rollback path:
 *   The edge router reads the CSP policy from KV key "security/csp"
 *   (parsed as JSON: { "directive-name": "value" }).  If the key is
 *   absent or the KV read fails, it falls back to the hardcoded defaults
 *   in buildCspDirectives.  To roll back a bad KV policy, delete the key:
 *
 *     wrangler kv key delete --binding HEALTH_STATE "security/csp"
 *
 *   No worker redeploy required. Each isolate caches the policy in memory
 *   (CSP_CACHE_TTL_MS in response-formatter.js, 60s), so the hardcoded
 *   fallback applies once that expires, on top of KV's own propagation delay.
 */

// Single source of truth for the Auth0 tenant origin used in the CSP
// connect-src directive. Must match AUTH_AUTHORITY in Pulumi and docker-compose.
// Re-exported from edge-router.js for backward compatibility.
// To override for a prod tenant: pass auth0Origin in buildCspDirectives options,
// sourced from the Cloudflare Worker env binding AUTH0_ORIGIN.
// This constant is the dev-tenant fallback; CSP behavior is unchanged when no
// override is provided.
export const AUTH0_ORIGIN = "https://dev-ytbgmz5ls3wh4xdx.us.auth0.com";

// Sentry ingest origin for the browser SDK's envelope POST. Every app
// (hospitality, gen, marketing, rialto-web) calls Sentry.init with
// VITE_SENTRY_DSN, and the SDK POSTs to <org>.ingest.<region>.sentry.io —
// which connect-src must allow or the browser refuses the request and all
// frontend error telemetry is lost with no server-side signal that it
// happened. #3547's daily journey log recorded exactly that violation, every
// run from 2026-07-31 onward, because this origin was missing.
//
// Not a secret: the ingest host and the DSN public key are both designed to
// ship in client bundles. This constant is the origin only — no key.
// To override for a different org or region, pass sentryIngestOrigin in
// buildCspDirectives options.
export const SENTRY_INGEST_ORIGIN = "https://o4510650299842560.ingest.us.sentry.io";

// Where browsers send CSP violation reports (#8895). A refusal is otherwise
// visible only in devtools — the zero-web-fonts outage (#4330) ran nine weeks
// that way. Same-origin path handled by edge-router.js (csp-report.js), so it
// works on every host the worker serves. CSP_REPORT_GROUP is the
// Reporting-Endpoints group name `report-to` refers to; response-formatter.js
// declares it. `report-uri` stays alongside for browsers without report-to.
export const CSP_REPORT_PATH = "/csp-report";
export const CSP_REPORT_GROUP = "csp-endpoint";

// The assembly-line page the marketing /shipped page frames (#11471), served by
// this repo's GitHub Pages. Path-scoped so frame-src admits that one page and
// nothing else on github.io. Must match ASSEMBLY_LINE_URL in
// apps/marketing/src/components/factory/FactoryFloor.tsx.
const ASSEMBLY_LINE_URL =
  "https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/";

/**
 * Default CSP directive map — matches current production policy exactly.
 * Values that contain the nonce are intentionally left as functions of
 * the nonce parameter rather than stored in this map.
 */
function defaultDirectives(nonce, auth0Origin, sentryIngestOrigin, extraConnectSrc) {
  const connectSrc = [
    "'self'",
    auth0Origin,
    "https://api.mattbutlerengineering.com",
    sentryIngestOrigin,
    ...extraConnectSrc,
  ].join(" ");
  return {
    "default-src": "'self'",
    "script-src": `'nonce-${nonce}' 'self' https://js.stripe.com`,
    "style-src": `'nonce-${nonce}' 'self' https://fonts.googleapis.com`,
    "img-src": "'self' data: https:",
    "font-src": "'self' https://fonts.gstatic.com",
    "connect-src": connectSrc,
    "frame-src": `https://js.stripe.com https://hooks.stripe.com ${ASSEMBLY_LINE_URL}`,
    "frame-ancestors": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    "report-uri": CSP_REPORT_PATH,
    "report-to": CSP_REPORT_GROUP,
  };
}

/**
 * Build the Content-Security-Policy header value.
 *
 * @param {string} nonce - Per-request cryptographic nonce (hex string).
 * @param {object} [options]
 * @param {string} [options.auth0Origin] - Auth0 tenant origin for connect-src.
 *   Defaults to AUTH0_ORIGIN from edge-router.js.
 * @param {string} [options.sentryIngestOrigin] - Sentry ingest origin for
 *   connect-src. Defaults to SENTRY_INGEST_ORIGIN.
 * @param {Record<string, string>} [options.kvPolicy] - Directive overrides from
 *   KV ("security/csp"). Each key is a directive name; each value is the
 *   directive value (without the directive name prefix). Nonce-carrying
 *   directives in kvPolicy should already include the nonce token.
 * @param {string[]} [options.extraConnectSrc] - Extra origins appended to
 *   connect-src, e.g. the apex origin when a host-routed site's API base
 *   URL is cross-origin from the serving host (#7709).
 * @returns {string} The assembled CSP header value.
 */
export function buildCspDirectives(nonce, options = {}) {
  const auth0Origin = options.auth0Origin ?? AUTH0_ORIGIN;
  const sentryIngestOrigin = options.sentryIngestOrigin ?? SENTRY_INGEST_ORIGIN;
  const kvPolicy = options.kvPolicy ?? {};
  const extraConnectSrc = options.extraConnectSrc ?? [];

  const defaults = defaultDirectives(nonce, auth0Origin, sentryIngestOrigin, extraConnectSrc);

  // Merge: KV overrides win over defaults, but ordering follows defaults.
  const merged = { ...defaults, ...kvPolicy };

  // Emit in insertion order of defaults (stable, predictable output).
  return Object.entries(merged)
    .map(([directive, value]) => `${directive} ${value}`)
    .join("; ");
}

/**
 * Inject nonce="<nonce>" into every <script ...> and <style ...> opening tag
 * in an HTML string.
 *
 * This mirrors what NonceInjector does inside HTMLRewriter, but as a pure
 * string transform that works in plain Node — enabling unit tests without the
 * Worker runtime.
 *
 * The regex matches the literal opening `<script` / `<style` token and inserts
 * the nonce attribute immediately after. It intentionally does NOT match HTML
 * comments (<!-- ... -->) because comments are not parsed as elements.
 *
 * Style *attributes* are not nonced: CSP nonces apply to elements only.
 * React `style={}` props are applied through CSSOM, which CSP allows.
 *
 * @param {string} html - HTML source string.
 * @param {string} nonce - The CSP nonce value (no quotes).
 * @returns {string} HTML with nonce attributes added to all <script> and <style> tags.
 */
export function injectNonceIntoHtml(html, nonce) {
  if (!html) return html;
  return html
    .replace(/<script(?=[ >])/g, `<script nonce="${nonce}"`)
    .replace(/<style(?=[ >])/g, `<style nonce="${nonce}"`);
}
