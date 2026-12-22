#!/usr/bin/env node
/**
 * scripts/check-api-surface-invariants.mjs
 *
 * Post-deploy probe for guards that are only observable on the deployed
 * service. Distinct from scripts/check-endpoint.mjs, which asks "is it up"
 * and classifies any 4xx as a problem. Here a 4xx IS the expected answer:
 * the question is whether the protection *around* a working route is still
 * attached.
 *
 * Why this exists: #4492 moved `POST /api/v1/venues`'s rate limiter to
 * `hook: "preHandler"`, which (correctly) let it key on the verified `sub`
 * and (invisibly) opted the route out of the service-wide `onRequest`
 * limiter. Body validation's 400 and requireAuth's 401 both answer upstream
 * of a preHandler, so a publicly reachable POST carried no rate limit at all.
 * The route still behaved perfectly. Lint, typecheck, 1312 unit tests, CI,
 * review and a closed retro all passed over it, because an absent limiter and
 * a present one are indistinguishable to every one of them. The only signal
 * that ever existed was a response header that was not there -- `GET
 * /api/v1/venues` answered 401 carrying `x-ratelimit-limit: 100` while the
 * `POST` on the same path carried none. Fixed in #4499; this is the gate that
 * would have caught it.
 *
 * This is detection, not a merge gate: it runs after deploy, so it reports a
 * regression that is already live. That is the trade -- these invariants have
 * no meaning anywhere except against the real edge and the real config.
 *
 * Usage:
 *   node scripts/check-api-surface-invariants.mjs [--base <url>] [--timeout <ms>]
 *                                                 [--retries <n>] [--retry-delay <ms>]
 *
 * Prints one JSON line per probe, then a summary. Exits 1 if any probe failed.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TOPOLOGY = JSON.parse(
  readFileSync(new URL("../infrastructure/worker/routes-config.json", import.meta.url), "utf8")
);
const USERS_PREFIX = TOPOLOGY.serviceRoutes.find((r) => r.service === "users" && r.prefix).prefix;
const AGENT_PREFIX = TOPOLOGY.serviceRoutes.find((r) => r.service === "agent" && r.prefix).prefix;
const AGENT_HEALTH_PATH = TOPOLOGY.services.find((s) => s.name === "agent").healthPath;
const USERS_ME_PATH = `${USERS_PREFIX}/me`;
const AGENT_CHAT_PATH = `${AGENT_PREFIX}/agent`;

/** @typedef {"ok"|"unreachable"|"status-mismatch"|"wrong-service"|"guard-missing"} ProbeState */

export const PROBE_STATES = /** @type {const} */ ([
  "ok",
  "unreachable",
  "status-mismatch",
  "wrong-service",
  "guard-missing",
]);

const DEFAULT_BASE = "https://api.mattbutlerengineering.com";
const DEFAULT_TIMEOUT_MS = 15000;
// Covers a container still cycling behind a deploy that already reported success.
const DEFAULT_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 10000;

/**
 * A body that satisfies createVenueBodyJsonSchema's required fields, so the
 * request reaches requireAuth instead of stopping at validation. It is never
 * sent with credentials, so it cannot create anything.
 */
const VALID_VENUE_BODY = {
  name: "surface-probe",
  slug: "surface-probe",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
};

/**
 * Every probe is unauthenticated by construction. Nothing here may carry a
 * token or expect a 2xx: a probe that mutates production is not a probe.
 */
export const API_SURFACE_PROBES = [
  {
    name: "venue-create:validation-stage",
    method: "POST",
    path: "/api/v1/venues",
    body: { nope: true },
    // requireAuth now runs in preValidation (before Ajv schema validation,
    // #13093), so an invalid body answers 401 without leaking schema errors
    // and remains the cheapest unauthenticated probe on the rate limiter.
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "venue-create:auth-stage",
    method: "POST",
    path: "/api/v1/venues",
    body: VALID_VENUE_BODY,
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "venue-list:auth-stage",
    method: "GET",
    path: "/api/v1/venues",
    // The sibling that stayed correct throughout the regression, and the
    // control that made the POST's missing header legible as a defect.
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "tables-list:auth-stage",
    method: "GET",
    path: "/api/v1/tables",
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  // The two reachability probes. Every probe above asks "is the guard around a
  // working route still attached"; these two ask the prior question -- is the
  // route reachable at all. They are the only checks here that can tell
  // "configured" from "reachable", and they exist because
  // infrastructure/pulumi/ingress-coverage.test.ts passed for three months
  // over a /public/v1/** surface that was 404ing in production.
  //
  // 404 is the expected status on BOTH sides of the fix, so the status alone
  // proves nothing: users-api's catch-all and reservations-api's own handler
  // both answer 404. The discriminator is the body -- `No venue found with
  // slug` comes from public-venues.ts's handler, which only runs if the
  // request actually reached the service that owns the path. The catch-all's
  // route-miss body cannot produce that string. (Was `Venue not found` —
  // that never matched what the handler actually sends, so this probe
  // reported wrong-service on every deploy regardless of whether routing was
  // correct; see #5168 and its ~10 duplicates.)
  {
    name: "public-venue-lookup:reachable-at-origin",
    method: "GET",
    origin: "https://api.mattbutlerengineering.com",
    // A slug no venue can hold, so the probe reads config and never data.
    path: "/public/v1/venues/surface-probe-absent-venue",
    expectStatus: 404,
    expectBodyIncludes: "No venue found with slug",
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    // The host that matters to a guest: the shipped hospitality bundle is
    // built with VITE_API_URL = the apex, so every real call crosses the
    // Cloudflare edge worker first. A correct DO ingress rule behind an edge
    // that does not forward /public is still a dead surface -- two gates in
    // series, and this probe is the only thing that can see the outer one.
    name: "public-venue-lookup:reachable-through-edge",
    method: "GET",
    origin: "https://mattbutlerengineering.com",
    path: "/public/v1/venues/surface-probe-absent-venue",
    expectStatus: 404,
    expectBodyIncludes: "No venue found with slug",
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    // The one link a guest can receive that is an API endpoint rather than a
    // web page. It is built from PUBLIC_API_BASE_URL (#4517), so the API origin
    // is the host whose behaviour has to be gated.
    //
    // No `expectBodyIncludes` needed, unlike the venue-lookup pair above: there
    // the expected status was 404 on BOTH sides of the fix, so only the body
    // could say which service answered. Here 400 is itself the discriminator —
    // it can only come from this route's own INVALID_TOKEN handler, and
    // users-api's catch-all (which would answer if the /public ingress rule
    // were lost) has no such route and can only 404.
    //
    // A token no signature can validate, so the probe reads config, never data:
    // verifyUnsubscribeToken rejects it before any guest row is touched.
    name: "public-guest-unsubscribe:reachable-at-origin",
    method: "GET",
    origin: "https://api.mattbutlerengineering.com",
    path: "/public/v1/guests/unsubscribe?token=surface-probe-invalid-token",
    expectStatus: 400,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "guests-list:validation-stage",
    method: "GET",
    path: "/api/v1/guests",
    // 401, not 400: requireAuth now runs in preValidation before schema
    // validation (#13085), so anonymous callers without `venueId` stop at auth
    // without leaking schema errors while staying bounded by the rate limiter.
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "users-me:auth-stage",
    method: "GET",
    path: USERS_ME_PATH,
    // services/users/src/routes/users.ts registers requireAuth in preValidation
    // under the service-wide onRequest rate limiter.
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
  {
    name: "agent-generate:auth-stage",
    method: "POST",
    path: AGENT_CHAT_PATH,
    body: {},
    // createGenRoute registers requireAuth in preValidation before Zod parsing
    // and enforces per-identity limits + spend ceiling in preHandler, while
    // the global onRequest rate limiter still bounds unauthenticated callers.
    expectStatus: 401,
    requireHeaders: ["x-ratelimit-limit"],
  },
];

const VENUES_PATH = API_SURFACE_PROBES.find((p) => p.name === "venue-list:auth-stage").path;

/**
 * Additional read-only, unauthenticated probes for agent-api health,
 * eat-sheet.com host routing / www redirect / CSP connect-src, and live
 * OPTIONS CORS preflights (#13108). Kept separate from API_SURFACE_PROBES so
 * that manifest preserves its strict >=400 + x-ratelimit-limit contract.
 */
export const SURFACE_ROUTING_AND_CORS_PROBES = [
  {
    name: "agent-health:reachable-at-origin",
    method: "GET",
    origin: "https://api.mattbutlerengineering.com",
    path: AGENT_HEALTH_PATH,
    expectStatus: 200,
    expectBodyIncludes: "status",
    requireHeaders: [],
  },
  {
    name: "eat-sheet:host-route-html",
    method: "GET",
    origin: "https://eat-sheet.com",
    path: "/",
    expectStatus: 200,
    expectBodyIncludes: "<html",
    requireHeaders: ["content-security-policy"],
    // Hospitality's build-time VITE_API_URL points at the apex origin, which is
    // cross-origin from eat-sheet.com; CSP must permit both the API origin and
    // the apex origin (infrastructure/worker/edge-router.js + csp.js).
    expectCspConnectSrc: [
      "https://api.mattbutlerengineering.com",
      "https://mattbutlerengineering.com",
    ],
  },
  {
    name: "eat-sheet:www-redirect",
    method: "GET",
    origin: "https://www.eat-sheet.com",
    path: "/",
    redirect: "manual",
    expectStatus: 301,
    requireHeaders: ["location"],
    expectHeaderValues: { location: "https://eat-sheet.com/" },
  },
  {
    name: "cors-preflight:apex-origin",
    method: "OPTIONS",
    origin: "https://api.mattbutlerengineering.com",
    path: VENUES_PATH,
    headers: {
      Origin: "https://mattbutlerengineering.com",
      "Access-Control-Request-Method": "GET",
    },
    expectStatus: 204,
    requireHeaders: ["access-control-allow-origin"],
    expectHeaderValues: { "access-control-allow-origin": "https://mattbutlerengineering.com" },
  },
  {
    name: "cors-preflight:hospitality-origin",
    method: "OPTIONS",
    origin: "https://api.mattbutlerengineering.com",
    path: VENUES_PATH,
    headers: {
      Origin: "https://hospitality.mattbutlerengineering.com",
      "Access-Control-Request-Method": "GET",
    },
    expectStatus: 204,
    requireHeaders: ["access-control-allow-origin"],
    expectHeaderValues: {
      "access-control-allow-origin": "https://hospitality.mattbutlerengineering.com",
    },
  },
  {
    name: "cors-preflight:eat-sheet-origin",
    method: "OPTIONS",
    origin: "https://api.mattbutlerengineering.com",
    path: VENUES_PATH,
    headers: {
      Origin: "https://eat-sheet.com",
      "Access-Control-Request-Method": "GET",
    },
    expectStatus: 204,
    requireHeaders: ["access-control-allow-origin"],
    expectHeaderValues: { "access-control-allow-origin": "https://eat-sheet.com" },
  },
  {
    name: "cors-preflight:agent-apex-origin",
    method: "OPTIONS",
    origin: "https://api.mattbutlerengineering.com",
    path: AGENT_CHAT_PATH,
    headers: {
      Origin: "https://mattbutlerengineering.com",
      "Access-Control-Request-Method": "POST",
    },
    expectStatus: 204,
    requireHeaders: ["access-control-allow-origin"],
    expectHeaderValues: { "access-control-allow-origin": "https://mattbutlerengineering.com" },
  },
];

export const ALL_PROBES = [...API_SURFACE_PROBES, ...SURFACE_ROUTING_AND_CORS_PROBES];

/**
 * Extract the whitespace-delimited source tokens for a single CSP directive.
 *
 * @param {string | undefined} cspHeader
 * @param {string} directiveName
 * @returns {string[]}
 */
function parseCspDirective(cspHeader, directiveName) {
  if (!cspHeader) return [];
  const target = directiveName.toLowerCase();
  for (const part of cspHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    if (tokens[0]?.toLowerCase() === target) {
      return tokens.slice(1);
    }
  }
  return [];
}

/**
 * Pure classification of one probe outcome.
 *
 * Order matters: an unreachable host must never be reported as a missing
 * guard. "The service is down" and "the service dropped its rate limit" call
 * for opposite responses, and conflating them would make an outage look like
 * a security regression.
 *
 * An empty header value counts as absent. A header that exists but says
 * nothing bounds nothing, and treating it as present is the same trap as
 * `gh secret set` silently storing "".
 *
 * `wrong-service` sits between the status check and the header check, and the
 * position on each side is deliberate. After the status, because a status that
 * never matched says nothing about a body. Before the headers, because if the
 * wrong service answered, its headers say nothing about the guard on the right
 * one -- calling that `guard-missing` would report a rate-limit regression
 * that does not exist and send the reader to the wrong file.
 *
 * @param {{ expectStatus: number, expectBodyIncludes?: string, requireHeaders: string[], expectHeaderValues?: Record<string, string>, expectCspConnectSrc?: string[] }} probe
 * @param {{ httpCode: number, headers: Record<string, string>, body?: string }} observed
 * @returns {ProbeState}
 */
export function classifyProbe(probe, observed) {
  if (observed.httpCode === 0) return "unreachable";
  if (observed.httpCode !== probe.expectStatus) return "status-mismatch";
  if (probe.expectBodyIncludes && !(observed.body ?? "").includes(probe.expectBodyIncludes)) {
    return "wrong-service";
  }

  const present = new Map(
    Object.entries(observed.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  for (const required of probe.requireHeaders ?? []) {
    const value = present.get(required.toLowerCase());
    if (value === undefined || String(value).trim() === "") return "guard-missing";
  }
  for (const [header, expected] of Object.entries(probe.expectHeaderValues ?? {})) {
    const value = present.get(header.toLowerCase());
    if (value === undefined || String(value).trim() !== expected) return "guard-missing";
  }
  if (probe.expectCspConnectSrc?.length) {
    const sources = parseCspDirective(present.get("content-security-policy"), "connect-src");
    for (const origin of probe.expectCspConnectSrc) {
      if (!sources.includes(origin)) return "guard-missing";
    }
  }
  return "ok";
}

/**
 * Whether a probe outcome is worth retrying.
 *
 * Only `unreachable`. This job runs 30s after a deploy reports success, and DO
 * App Platform can still be cycling a container at that point -- a gate that
 * files a spurious issue on every slow deploy gets muted, which is the same
 * end state as having no gate.
 *
 * `guard-missing`, `status-mismatch` and `wrong-service` are deterministic
 * properties of the running config -- which service owns a path is decided by
 * ingress and edge routing, not by how warm a container is -- so retrying them
 * could only mask a real regression. That asymmetry is the whole point: retry
 * the flaky state, never the meaningful ones.
 *
 * @param {ProbeState} state
 * @returns {boolean}
 */
export function isRetryable(state) {
  return state === "unreachable";
}

/**
 * Which host a probe is sent to.
 *
 * Probes span two hosts: the DO origin, and the apex the shipped browser
 * bundle actually calls (`VITE_API_URL` is the apex, so the Cloudflare edge is
 * in the path for every real guest request). A probe therefore may pin its own
 * origin. An explicit `--base` still wins over all of it, so a caller can
 * point the whole manifest at one host -- which is also what keeps the unit
 * tests firing at their local fixture instead of production.
 *
 * @param {{ origin?: string }} probe
 * @param {string | null} baseOverride
 * @returns {string}
 */
export function resolveBase(probe, baseOverride) {
  return baseOverride ?? probe.origin ?? DEFAULT_BASE;
}

/**
 * @param {{ base: string, timeoutMs: number, probe: (typeof ALL_PROBES)[number] }} args
 * @returns {Promise<{ httpCode: number, headers: Record<string, string>, body: string }>}
 */
async function runProbe({ base, timeoutMs, probe }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers =
      probe.headers || probe.body
        ? {
            ...(probe.body ? { "Content-Type": "application/json" } : {}),
            ...(probe.headers ?? {}),
          }
        : undefined;
    const response = await fetch(`${base}${probe.path}`, {
      method: probe.method,
      headers,
      body: probe.body ? JSON.stringify(probe.body) : undefined,
      ...(probe.redirect ? { redirect: probe.redirect } : {}),
      signal: controller.signal,
    });
    // Read the body unconditionally: a status code alone cannot say which
    // service answered, because two services emit byte-identical 404s.
    const body = await response.text().catch(() => "");
    return { httpCode: response.status, headers: Object.fromEntries(response.headers), body };
  } catch {
    // Any failure to complete the request -- DNS, refused, timeout, abort.
    return { httpCode: 0, headers: {}, body: "" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The observed value of each header a probe requires, for the log line.
 *
 * @param {{ requireHeaders: string[] }} probe
 * @param {{ headers: Record<string, string> }} observed
 * @returns {Record<string, string | null>}
 */
function guardValues(probe, observed) {
  const present = new Map(
    Object.entries(observed.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  return Object.fromEntries(
    probe.requireHeaders.map((h) => [h, present.get(h.toLowerCase()) ?? null])
  );
}

/**
 * Remediation hint appended to `guard-missing` failures. Only rate-limit
 * probes point at the Fastify rate-limiting gotcha; routing/CSP/CORS probes
 * point at edge, CSP, and CORS configuration instead (#13137).
 *
 * @param {{ requireHeaders?: string[] }} probe
 * @returns {string}
 */
export function formatGuardMissingHint(probe) {
  return (probe.requireHeaders ?? []).includes("x-ratelimit-limit")
    ? "See .claude/rules/gotchas.md § Fastify / rate limiting."
    : "Check edge routing, CSP policy, and CORS configuration.";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function numericFlag(argv, flag, fallback) {
  const raw = argv.includes(flag) ? Number(argv[argv.indexOf(flag) + 1]) : NaN;
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

function parseArgs(argv) {
  // null, not DEFAULT_BASE: a probe's own `origin` must be distinguishable
  // from "the caller pinned every probe to one host".
  const raw = argv.includes("--base") ? argv[argv.indexOf("--base") + 1] : undefined;
  return {
    baseOverride: raw ? raw.replace(/\/$/, "") : null,
    timeoutMs: numericFlag(argv, "--timeout", DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    retries: numericFlag(argv, "--retries", DEFAULT_RETRIES),
    retryDelayMs: numericFlag(argv, "--retry-delay", DEFAULT_RETRY_DELAY_MS),
  };
}

async function main() {
  const { baseOverride, timeoutMs, retries, retryDelayMs } = parseArgs(process.argv.slice(2));
  const failures = [];

  for (const probe of ALL_PROBES) {
    const base = resolveBase(probe, baseOverride);
    let observed = await runProbe({ base, timeoutMs, probe });
    let state = classifyProbe(probe, observed);

    for (let attempt = 1; attempt <= retries && isRetryable(state); attempt += 1) {
      await sleep(retryDelayMs);
      observed = await runProbe({ base, timeoutMs, probe });
      state = classifyProbe(probe, observed);
    }
    console.log(
      JSON.stringify({
        name: probe.name,
        request: `${probe.method} ${base}${probe.path}`,
        expectStatus: probe.expectStatus,
        httpCode: observed.httpCode,
        // Report whatever this probe actually requires, matched the same
        // case-insensitive way classifyProbe matches it. Naming one header
        // here would quietly log `null` for a probe that required a different
        // one, while classifyProbe called it `ok`.
        guards: guardValues(probe, observed),
        state,
      })
    );
    if (state !== "ok") failures.push({ probe, base, observed, state });
  }

  if (failures.length === 0) {
    console.log(`\nAll ${ALL_PROBES.length} API surface invariants hold.`);
    return;
  }

  console.error(`\n${failures.length} of ${ALL_PROBES.length} probes failed:`);
  for (const { probe, base, observed, state } of failures) {
    console.error(`  ${state}\t${probe.name}\t${probe.method} ${base}${probe.path}`);
    if (state === "status-mismatch") {
      console.error(`          expected HTTP ${probe.expectStatus}, got ${observed.httpCode}`);
    } else if (state === "unreachable") {
      console.error(`          the request did not complete — the service may be down`);
    } else if (state === "wrong-service") {
      // The status was right and the body came from somewhere else: a routing
      // fault, not a service fault. Say which layer, because the fix is in
      // ingress or edge config and never in the service that answered.
      console.error(
        `          answered ${observed.httpCode} as expected, but the body does not ` +
          `contain ${JSON.stringify(probe.expectBodyIncludes)} — a different service is ` +
          `serving this path. Check the DO ingress rules and the edge worker's ` +
          `originRoutes, not the service.\n` +
          `          body: ${observed.body.slice(0, 200)}`
      );
    } else {
      // guard-missing: the status was right, so this is not an outage. Say so,
      // because the two call for opposite responses.
      const details = [
        ...(probe.requireHeaders ?? []),
        ...Object.entries(probe.expectHeaderValues ?? {}).map(([k, v]) => `${k}=${v}`),
        ...(probe.expectCspConnectSrc ?? []).map((o) => `connect-src:${o}`),
      ];
      console.error(
        `          answered ${observed.httpCode} as expected, but missing/mismatched ` +
          `${details.join(", ")} — the route works and its guard is gone. ` +
          formatGuardMissingHint(probe)
      );
    }
  }
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
