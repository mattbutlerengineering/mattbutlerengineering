/**
 * Response formatting utilities for the edge router.
 *
 * Owns:
 *  - Security headers (HSTS, CSP with per-request nonce, frame options, etc.)
 *  - Cache-control rules (hashed assets → immutable; HTML → must-revalidate)
 *  - HTML nonce injection via HTMLRewriter
 *  - Branded error page generation
 *  - KV CSP policy reader
 */

import { buildCspDirectives, CSP_REPORT_GROUP, CSP_REPORT_PATH } from "./csp.js";
import topologyConfig from "./routes-config.json";
import { createKvMemoryCache } from "./kv-memory-cache.js";
import { renderErrorPage } from "./error-page.js";

/**
 * Build security headers with a per-request nonce for CSP script-src.
 *
 * @param {string[]} [extraConnectSrc] - Extra origins appended to CSP's
 *   connect-src, e.g. the apex origin on a host-routed site whose API base
 *   URL is cross-origin from the serving host (#7709).
 */
function buildSecurityHeaders(nonce, kvPolicy, extraConnectSrc) {
  return {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "X-XSS-Protection": "0",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    // Chat dictation asks for the microphone (#15462); the browser still prompts.
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=(), payment=()",
    "Content-Security-Policy": buildCspDirectives(nonce, { kvPolicy, extraConnectSrc }),
    "Reporting-Endpoints": `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`,
  };
}

// A CSP change or rollback in KV takes up to this long to apply (#14055).
const CSP_CACHE_TTL_MS = 60_000;
const cspCache = createKvMemoryCache(CSP_CACHE_TTL_MS);

/**
 * Read the CSP policy override from KV, cached in memory for
 * CSP_CACHE_TTL_MS. An absent key is cached too; a failed read is not.
 *
 * The KV key lives in routes-config.json (kvKeys.securityCsp) alongside every
 * other registered key. Callers treat null as "use the hardcoded fallback".
 */
async function readCspPolicy(kv) {
  const key = topologyConfig.kvKeys.securityCsp;
  try {
    return await cspCache.read(kv, key, () => kv.get(key, "json"));
  } catch {
    return null;
  }
}

/**
 * Determine the correct Cache-Control header based on the request path.
 * Returns null for non-asset paths (caller uses content-type to decide).
 */
function cacheControlFor(pathname) {
  const cls = topologyConfig.cacheClasses["static-site"];
  if (pathname.includes("/assets/")) {
    return cls.hashedAssets;
  }
  return null;
}

/**
 * Generate a cryptographically random nonce for CSP.
 */
function generateNonce() {
  return crypto.randomUUID().replace(/-/g, "");
}

/**
 * HTMLRewriter element handler that adds a nonce attribute to <script> and
 * <style> tags. Style attributes cannot carry a nonce; those are refactored
 * to classes or CSSOM (#15758).
 */
class NonceInjector {
  constructor(nonce) {
    this.nonce = nonce;
  }

  element(el) {
    el.setAttribute("nonce", this.nonce);
  }
}

/**
 * Clone a response, append security headers, set cache headers,
 * and inject nonce into <script> tags for HTML responses.
 * Used for static site responses only (not API proxy).
 */
function addHeaders(response, pathname, nonce, kvPolicy, extraConnectSrc) {
  const securityHeaders = buildSecurityHeaders(nonce, kvPolicy, extraConnectSrc);
  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(securityHeaders)) {
    headers.set(key, value);
  }

  const cacheOverride = cacheControlFor(pathname);
  if (cacheOverride && response.status >= 400) {
    headers.set("Cache-Control", "no-store");
  } else if (cacheOverride) {
    headers.set("Cache-Control", cacheOverride);
  } else {
    const contentType = headers.get("Content-Type") || "";
    if (contentType.includes("text/html")) {
      headers.set("Cache-Control", topologyConfig.cacheClasses["static-site"].html);
    }
  }

  const contentType = headers.get("Content-Type") || "";
  if (contentType.includes("text/html")) {
    // The body carries a per-request nonce, so an origin validator is wrong:
    // a 304 would pair a fresh CSP header with the cached body's old nonce.
    headers.delete("ETag");
    headers.delete("Last-Modified");
    return new HTMLRewriter()
      .on("script", new NonceInjector(nonce))
      .on("style", new NonceInjector(nonce))
      .transform(
        new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        })
      );
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Return a branded error page for service failures.
 */
function brandedErrorPage(statusCode, message, requestId, nonce = "", kvPolicy, acceptLanguage) {
  const html = renderErrorPage(statusCode, requestId, acceptLanguage, nonce);

  const securityHeaders = nonce ? buildSecurityHeaders(nonce, kvPolicy) : {};
  return new Response(html, {
    status: statusCode,
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "no-store",
      ...securityHeaders,
    },
  });
}

export {
  buildSecurityHeaders,
  readCspPolicy,
  cacheControlFor,
  generateNonce,
  addHeaders,
  brandedErrorPage,
};
