/**
 * Cloudflare Worker edge router for mattbutlerengineering.com
 *
 * Routes requests based on path prefix:
 *   /api/*                   → DO App Platform (HTTP subrequest)
 *   /public/*                → DO App Platform (HTTP subrequest)
 *   /gen/*                   → Workers Static Assets (Service Binding, CDN-free)
 *   /hospitality/*           → Workers Static Assets (Service Binding, CDN-free)
 *   /rialto/*                → Workers Static Assets (Service Binding, CDN-free)
 *   /*                       → Workers Static Assets (Service Binding, CDN-free)
 *
 * Static site Workers are called via Service Bindings (env.BINDING.fetch()),
 * which bypass the CDN entirely — eliminating stale HTML after deploys.
 */
import { proxyToOrigin } from "./origin-proxy.js";
import { checkRateLimit, rateLimitResponse } from "./rate-limiter.js";
import { CSP_REPORT_PATH } from "./csp.js";
import { handleCspReport } from "./csp-report.js";
import { SECURITY_TXT_PATH, securityTxtResponse } from "./security-txt.js";
import topologyConfig from "./routes-config.json";
import {
  generateNonce,
  readCspPolicy,
  addHeaders,
  brandedErrorPage,
} from "./response-formatter.js";
import { isKnownMarketingPath } from "./marketing-routes.js";
import { isKnownRialtoPath } from "./rialto-routes.js";
import { isKnownGenPath } from "./gen-routes.js";
import { isKnownHospitalityPath } from "./hospitality-routes.js";
import { inviteTokenFrom, injectInviteMeta } from "./invite-og.js";
import { venueSlugFrom, injectVenueMeta } from "./venue-meta.js";
import { applyShell, shellModeFor, shellToggleResponse } from "./shell-routes.js";
import { handleHealthSystem } from "./health/system.js";
import { handleHealthUptime } from "./health/uptime.js";
import { handleHealthPerformance } from "./health/performance.js";
import { withEdgeCache } from "./health/kv-access.js";
import { handleHealthDeps } from "./health/deps.js";
import { ANALYTICS_BINDING, toDataPoint } from "./analytics-schema.js";

// The apex origin that path-routed hosts serve from and that host-routed
// apps' build-time API base URL points at (e.g. VITE_API_URL for
// hospitality). Used to extend CSP connect-src on a host-routed site — see
// isHostRouted and its use below.
const APEX_ORIGIN = "https://mattbutlerengineering.com";

// ── Audit Token Verification ─────────────────────────────────────────
// Automated audits (Lighthouse, Playwright, curl) from the CI/cloud
// environment are blocked by Cloudflare Bot Fight Mode. Requests that
// carry a valid X-Audit-Token header bypass rate limiting at this Worker
// layer. To also bypass Bot Fight Mode, a Cloudflare WAF custom rule
// must be configured separately (see infrastructure/AUDIT_BYPASS.md).

/**
 * Check whether the request carries a valid audit token.
 * Returns true only when AUDIT_TOKEN is configured and the request
 * includes a matching `X-Audit-Token` header.
 */
function isAuditRequest(request, env) {
  if (!env.AUDIT_TOKEN) return false;
  const token = request.headers.get("X-Audit-Token");
  return token !== null && token === env.AUDIT_TOKEN;
}

/**
 * Whether a path is served by the DO origin, per routes-config.json's
 * `originRoutes`.
 *
 * **Exact-or-slash, never a bare `startsWith(prefix)`**: a prefix matches the
 * whole path, or a whole path segment below it. `/api` and `/api/v1/x` proxy;
 * `/apiary` and `/publicity` do not, and both serve the marketing SPA today.
 * This is exactly what the hardcoded `/api` test did before the table moved
 * here, so for `/api` the change is a refactor — a matcher that changed what a
 * live path returns would not be.
 *
 * **Order is not significant.** This is one boolean — does ANY prefix match —
 * so `originRoutes` is a set, and no entry can shadow another. Contrast
 * `staticRoutes` below, whose order IS load-bearing (first match wins, ending
 * in a catch-all) and whose prefix is stripped before forwarding. The two
 * tables mean different things and deliberately keep different matchers: a
 * `staticRoutes` prefix is a mount point, an `originRoutes` prefix is a path
 * segment on a shared origin, forwarded verbatim for DO ingress to re-match.
 *
 * @param {string} pathname `url.pathname` only — the query is excluded, and
 *   matching is case-sensitive. Both unchanged from the hardcoded branch.
 */
function matchesPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isOriginRoute(pathname) {
  return topologyConfig.originRoutes.some((p) => matchesPrefix(pathname, p));
}

/**
 * Which static route serves `url`, the path to forward to it, and the public
 * prefix to put back on a rewritten Location header.
 *
 * A host listed in routes-config.json `hostRoutes` (e.g. eat-sheet.com, #7709)
 * is served entirely by that one static route mounted at the root: every path
 * falls through to it, and the route's own prefix (`/hospitality`) is stripped
 * when present so the app's `/hospitality/assets/*` URLs still resolve. Any
 * other host uses the path-prefix table, first match wins.
 */
function resolveStaticRoute(url, env) {
  const hostRoute = topologyConfig.hostRoutes.find((h) => h.host === url.hostname);
  if (hostRoute) {
    const route = topologyConfig.staticRoutes.find((r) => r.routeName === hostRoute.routeName);
    const p = route.prefix;
    const underPrefix = matchesPrefix(url.pathname, p);
    const strippedPath = underPrefix ? url.pathname.slice(p.length) || "/" : url.pathname;
    return { route, strippedPath, publicPrefix: "" };
  }
  // shellRoutes (ADR-084) are asset mounts for the shell and navigation remote.
  // They are kept apart so health checks do not require them before they exist.
  // Unbound shell Workers do not exist yet, so their paths stay marketing's.
  const shellRoutes = topologyConfig.shellRoutes.filter((r) => env[r.binding]);
  const route = [...shellRoutes, ...topologyConfig.staticRoutes].find((r) =>
    r.prefix ? matchesPrefix(url.pathname, r.prefix) : true
  );
  const strippedPath = route.prefix ? url.pathname.slice(route.prefix.length) || "/" : url.pathname;
  return { route, strippedPath, publicPrefix: route.prefix };
}

/** True when `url`'s host is served by a single app at the root (see resolveStaticRoute). */
function isHostRouted(url) {
  return topologyConfig.hostRoutes.some((h) => h.host === url.hostname);
}

// Column layout lives in analytics-schema.js, shared with the reader
// (scripts/edge-usage.mjs). The early return on a missing binding is kept
// deliberately — the Pulumi test and scripts/check-analytics-bindings.mjs are
// what make absence loud, not a runtime error on every request.
function writeAnalytics(env, request, route, statusCode, startTime) {
  const analytics = env[ANALYTICS_BINDING];
  if (!analytics) return;
  try {
    analytics.writeDataPoint(
      toDataPoint({
        route,
        method: request.method,
        country: request.headers.get("CF-IPCountry") || "unknown",
        pathname: new URL(request.url).pathname,
        status: statusCode,
        elapsedMs: Date.now() - startTime,
      })
    );
  } catch (error) {
    // Telemetry must never fail the request. Both call sites run AFTER the
    // upstream response was fetched successfully, and `fetch` has no top-level
    // catch — an escaping throw would replace a good response with
    // Cloudflare's 1101 page. Cloudflare documents per-data-point limits
    // (blobs, doubles, index bytes) without documenting the behaviour on
    // breach, and `pathname` is caller-supplied, so this is contained rather
    // than assumed safe. Same fail-open shape as the HEALTH_STATE reads.
    console.error("Analytics write failed:", error.message);
  }
}

// The history samples are written at most twice a day.
const HEALTH_HISTORY_TTL_SECONDS = 3600;

export default {
  async fetch(request, env) {
    const startTime = Date.now();
    const url = new URL(request.url);

    // Generate or preserve request ID
    const clientRequestId = request.headers.get("x-request-id");
    const requestId = clientRequestId || crypto.randomUUID();

    // Generate a per-request nonce for CSP script-src
    const nonce = generateNonce();

    // ── CSP policy from KV (security/csp) — null = use hardcoded fallback ─
    // Rollback: `wrangler kv key delete --binding HEALTH_STATE "security/csp"`
    // (cached in memory; see CSP_CACHE_TTL_MS in response-formatter.js)
    const kvPolicy = await readCspPolicy(env.HEALTH_STATE);

    // A host-routed site (e.g. eat-sheet.com, #7709) serves an app whose
    // VITE_API_URL is baked to the apex origin at build time — a
    // cross-origin fetch from that host's perspective, so CSP's connect-src
    // needs the apex origin added. Same-origin on mattbutlerengineering.com
    // itself, so nothing is added there.
    const extraConnectSrc = isHostRouted(url) ? [APEX_ORIGIN] : [];

    // ── Audit token verification ──────────────────────────────────────
    const auditVerified = isAuditRequest(request, env);

    // ── Rate limiting (bypassed for verified audit requests) ─────────
    if (!auditVerified) {
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const rateCheck = await checkRateLimit(env, url.pathname, clientIp);
      if (!rateCheck.allowed) {
        return rateLimitResponse();
      }
    }

    if (url.pathname === SECURITY_TXT_PATH) {
      return securityTxtResponse();
    }

    // ── Health aggregation endpoints ──────────────────────────────────
    if (url.pathname === "/health/system") {
      return handleHealthSystem(request, env, requestId);
    }

    if (url.pathname === "/health/uptime") {
      return withEdgeCache(url, HEALTH_HISTORY_TTL_SECONDS, env.HEALTH_STATE, (HEALTH_STATE) =>
        handleHealthUptime({ ...env, HEALTH_STATE })
      );
    }

    if (url.pathname === "/health/performance") {
      return withEdgeCache(url, HEALTH_HISTORY_TTL_SECONDS, env.HEALTH_STATE, (HEALTH_STATE) =>
        handleHealthPerformance({ ...env, HEALTH_STATE })
      );
    }

    if (url.pathname === "/health/deps") {
      return handleHealthDeps(request);
    }

    // ── CSP violation reports (#8895) — after the rate limit, never proxied ─
    if (url.pathname === CSP_REPORT_PATH) {
      return handleCspReport(request, env);
    }

    // Redirect www → non-www
    if (url.hostname.startsWith("www.")) {
      const bare = url.hostname.slice(4);
      return addHeaders(
        Response.redirect(`https://${bare}${url.pathname}${url.search}`, 301),
        url.pathname,
        nonce,
        kvPolicy,
        extraConnectSrc
      );
    }

    // Redirect legacy /dashboard → /hospitality (path-routed hosts only)
    if (matchesPrefix(url.pathname, "/dashboard") && !isHostRouted(url)) {
      const rest = url.pathname.slice("/dashboard".length);
      return addHeaders(
        Response.redirect(`https://${url.hostname}/hospitality${rest}${url.search}`, 301),
        url.pathname,
        nonce,
        kvPolicy,
        extraConnectSrc
      );
    }

    // Redirect legacy /menu/:venueSlug/:menuSlug (QR codes printed before
    // #14294) → /hospitality/menu/... (path-routed hosts only; eat-sheet.com
    // already serves hospitality at the root, so /menu resolves there as-is).
    if (matchesPrefix(url.pathname, "/menu") && !isHostRouted(url)) {
      const rest = url.pathname.slice("/menu".length);
      return addHeaders(
        Response.redirect(`https://${url.hostname}/hospitality/menu${rest}${url.search}`, 301),
        url.pathname,
        nonce,
        kvPolicy,
        extraConnectSrc
      );
    }

    // ── Origin routes → HTTP subrequest to DO App Platform ───────────
    // Prefixes come from routes-config.json's originRoutes (ADR-011: no
    // topology is hardcoded here). /public joins /api on this branch, so it
    // inherits the circuit breaker, the forwarded header set, X-Feature-Flags
    // stripping and verbatim path preservation unchanged.
    //
    // NOT the rate limiter: that runs above, before this branch, keyed by
    // rate-limiter.js's own RATE_LIMITS table — a prefix listed in
    // originRoutes is not bounded by being proxied. /public/ has its own entry
    // there, and rate-limiter.test.js asserts every originRoutes prefix does.
    if (isOriginRoute(url.pathname)) {
      return proxyToOrigin(request, url, env, {
        requestId,
        nonce,
        kvPolicy,
        onResponse: (status) => writeAnalytics(env, request, "api", status, startTime),
      });
    }

    // ── Block source maps (defense-in-depth) ─────────────────────────
    // Source maps are uploaded to Sentry during build and deleted from
    // dist/, but block at the edge in case any slip through.
    // ── Microfrontend shell switch (ADR-084). Never on a single-app host. ──
    const shellAllowed = !isHostRouted(url) && env.SHELL_MODE !== "off";
    const toggled = shellAllowed ? shellToggleResponse(url) : null;
    if (toggled) return toggled;

    if (url.pathname.endsWith(".map")) {
      return new Response("Not Found", { status: 404 });
    }

    // ── Static sites → Service Binding (CDN-free) ───────────────────
    // Bare SPA prefixes (e.g. "/rialto", no trailing slash) are served
    // directly rather than redirected: the prefix strip below already
    // normalizes both "/rialto" and "/rialto/" to the same strippedPath
    // ("/"), so a 301 hop here would only cost an extra round-trip
    // (measured 499ms in Lighthouse, #4836) without changing what's
    // served. Historically (#99) a redirect was added here to work
    // around SPA basename-matching bugs; React Router's basename
    // stripping now treats an exact-basename pathname and a
    // basename+"/" pathname identically, so that workaround is no
    // longer needed.
    // Route table comes from routes-config.json staticRoutes (and hostRoutes).
    // Entries are ordered: specific prefixes first, catch-all (empty prefix) last.
    // The path prefix is stripped before forwarding to the app Worker.
    const {
      route: matchedRoute,
      strippedPath,
      publicPrefix: prefix,
    } = resolveStaticRoute(url, env);
    const bindingOrigin = matchedRoute.bindingOrigin;
    const routeName = matchedRoute.routeName;
    const binding = env[matchedRoute.binding];

    const appUrl = new URL(strippedPath + url.search, bindingOrigin);
    const appHeaders = new Headers(request.headers);
    appHeaders.set("X-Request-ID", requestId);
    // Browsers that cached HTML with an ETag would get a 304 whose fresh CSP
    // nonce no longer matches the cached body. Force a full 200 for pages.
    if ((request.headers.get("Accept") ?? "").includes("text/html")) {
      appHeaders.delete("If-None-Match");
      appHeaders.delete("If-Modified-Since");
    }
    const appRequest = new Request(appUrl, {
      method: request.method,
      headers: appHeaders,
      body: request.body,
      redirect: request.redirect,
    });

    let response;
    try {
      response = await binding.fetch(appRequest);
    } catch (error) {
      console.error(`Static site error (${routeName}):`, error.message);
      writeAnalytics(env, request, routeName, 503, startTime);
      return brandedErrorPage(
        503,
        "Service temporarily unavailable",
        requestId,
        nonce,
        kvPolicy,
        request.headers.get("Accept-Language")
      );
    }

    // If static site returns 5xx, show branded error
    if (response.status >= 500) {
      writeAnalytics(env, request, routeName, response.status, startTime);
      return brandedErrorPage(
        response.status,
        "Service error",
        requestId,
        nonce,
        kvPolicy,
        request.headers.get("Accept-Language")
      );
    }

    // Rewrite Location headers so redirects use the public domain with prefix.
    const location = response.headers.get("Location");
    if (location) {
      try {
        const loc = new URL(location, url.origin);
        if (loc.origin === url.origin && loc.pathname !== url.pathname) {
          const rewritten = new Headers(response.headers);
          rewritten.set("Location", `https://${url.host}${prefix}${loc.pathname}${loc.search}`);
          return addHeaders(
            new Response(response.body, {
              status: response.status,
              statusText: response.statusText,
              headers: rewritten,
            }),
            url.pathname,
            nonce,
            kvPolicy,
            extraConnectSrc
          );
        }
      } catch {
        // Relative or malformed Location header — pass through as-is
      }
    }

    // Soft-404 fix (#9977): the marketing Worker answers unknown paths with the
    // SPA shell and 200. Keep the body (the not-found page renders) but tell
    // crawlers the truth. Only HTML pages; assets keep their own status.
    // Same for /rialto/* (#10000), against the generated rialto route list,
    // for /gen/* against the routes in gen-routes.js, and for /hospitality/*
    // (and eat-sheet.com, which serves that app at the host root) against
    // hospitality-routes.js.
    const isUnknownPage =
      (routeName === "marketing" && !isKnownMarketingPath(url.pathname)) ||
      (routeName === "rialto" && !isKnownRialtoPath(url.pathname)) ||
      (routeName === "gen" && !isKnownGenPath(url.pathname)) ||
      (routeName === "hospitality" && !isKnownHospitalityPath(url.pathname));
    if (
      isUnknownPage &&
      response.status === 200 &&
      (response.headers.get("Content-Type") ?? "").includes("text/html")
    ) {
      response = new Response(response.body, {
        status: 404,
        statusText: "Not Found",
        headers: response.headers,
      });
    }

    // A missing asset also comes back as the SPA shell and 200 (#11512). Passing
    // it on caches HTML under a chunk URL as immutable, so the lazy route stays
    // broken in that browser for a year. No asset is ever HTML: answer 404.
    if (
      url.pathname.includes("/assets/") &&
      // 404 too: the soft-404 rule above has already relabelled marketing, rialto, gen, and hospitality.
      (response.status === 200 || response.status === 404) &&
      (response.headers.get("Content-Type") ?? "").includes("text/html")
    ) {
      response = new Response("Not Found", {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "text/plain; charset=UTF-8" },
      });
    }

    writeAnalytics(env, request, routeName, response.status, startTime);

    // Every HTML answer below goes through here, so shell mode wraps all of them.
    const finish = async (page) =>
      addHeaders(
        shellAllowed && shellModeFor(request, env) ? await applyShell(page, env) : page,
        url.pathname,
        nonce,
        kvPolicy,
        extraConnectSrc
      );

    // ── Invite link preview (#8666): /i/:token on the hospitality app ─
    // Crawlers read og: tags from the served HTML, so inject them here. Fails
    // open to generic tags; the page is always served.
    const inviteToken =
      routeName === "hospitality" && request.method === "GET" && response.status === 200
        ? inviteTokenFrom(strippedPath)
        : null;
    if (inviteToken && (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const withMeta = await injectInviteMeta(response, {
        token: inviteToken,
        env,
        staticBinding: binding,
        bindingOrigin,
        url,
        publicPrefix: prefix,
      });
      return finish(withMeta);
    }

    // ── Venue page meta (#12539): /v/:slug and /book/:slug on hospitality ─
    // Crawlers read title/description/JSON-LD from the served HTML, so
    // inject them here. Fails open to the unmodified shell; the page is
    // always served.
    const venueSlug =
      routeName === "hospitality" && request.method === "GET" && response.status === 200
        ? venueSlugFrom(strippedPath)
        : null;
    if (venueSlug && (response.headers.get("Content-Type") ?? "").includes("text/html")) {
      const withVenueMeta = await injectVenueMeta(response, { slug: venueSlug, env, url });
      return finish(withVenueMeta);
    }
    return finish(response);
  },
};
