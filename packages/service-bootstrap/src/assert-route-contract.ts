/**
 * Route-contract helper (ADR-068, docs/adr/ADR-068-*.md): every route a
 * service registers declares a schema, authentication (a `require*` hook or an
 * explicit `config: { public: true }` marker) and a rate limit (the global
 * limiter inherited, or its own `config.rateLimit`; `rateLimit: false` opts
 * out and fails). Gaps that predate the contract sit in a per-service
 * allowlist that may only shrink.
 *
 * Install the collector on the app returned by `createServiceApp`, BEFORE the
 * service registers its routes: the bootstrap's own routes (docs, health) are
 * then outside the contract, and a hook installed late loses the events.
 */
import { existsSync, readFileSync } from "node:fs";
import type { FastifyInstance, RouteOptions } from "fastify";

export type ContractGap = "schema" | "auth" | "rateLimit";

export interface RouteFacts {
  /** `METHOD /url`, trailing slash stripped. */
  readonly key: string;
  readonly gaps: readonly ContractGap[];
}

export interface AllowlistEntry {
  readonly key: string;
  readonly gaps: readonly ContractGap[];
}

export interface RouteContractOptions {
  /** Extra proof a route is authenticated, e.g. reservations' `venueScoped` handler. */
  readonly isAuthenticated?: (route: RouteOptions) => boolean;
}

/** One non-2xx response the collector saw on the wire (status >= 400). */
export interface ErrorResponseFacts {
  /** `METHOD /route-pattern`, or `METHOD (unmatched)` for a request no route matched. */
  readonly key: string;
  readonly status: number;
  readonly payload: string;
  /** The response `content-type` header (empty when absent). */
  readonly contentType: string;
}

export interface RouteCollector {
  readonly routes: readonly RouteFacts[];
  readonly errorResponses: readonly ErrorResponseFacts[];
}

const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);
const SCHEMA_KEYS = ["body", "querystring", "params", "headers", "response"] as const;
const HOOK_KEYS = ["onRequest", "preValidation", "preHandler"] as const;

function hookNames(route: RouteOptions): string[] {
  return HOOK_KEYS.flatMap((key) => {
    const hook: unknown = route[key];
    const list = Array.isArray(hook) ? hook : hook ? [hook] : [];
    return list.map((fn) => (fn as { name?: string }).name ?? "");
  });
}

function hasSchema(route: RouteOptions, method: string): boolean {
  const schema = (route.schema ?? {}) as Record<string, unknown>;
  const required = [
    ...(route.url.includes(":") ? ["params"] : []),
    ...(BODY_METHODS.has(method) ? ["body"] : []),
  ];
  if (required.length > 0) return required.every((key) => key in schema);
  return SCHEMA_KEYS.some((key) => key in schema);
}

function hasAuth(route: RouteOptions, options: RouteContractOptions): boolean {
  const config = (route.config ?? {}) as Record<string, unknown>;
  return (
    config.public === true ||
    hookNames(route).some((name) => name.startsWith("require")) ||
    options.isAuthenticated?.(route) === true
  );
}

function hasRateLimit(route: RouteOptions, globalLimiter: boolean): boolean {
  const config = (route.config ?? {}) as Record<string, unknown>;
  if (config.rateLimit === false) return false;
  return config.rateLimit !== undefined || globalLimiter;
}

/** Records one `RouteFacts` per route registered on `app` from now on (HEAD skipped). */
export function installRouteCollector(
  app: FastifyInstance,
  options: RouteContractOptions = {}
): RouteCollector {
  const routes: RouteFacts[] = [];
  const errorResponses: ErrorResponseFacts[] = [];
  const globalLimiter = app.hasDecorator("rateLimit");
  app.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode >= 400) {
      errorResponses.push({
        key: `${request.method} ${request.routeOptions.url ?? "(unmatched)"}`,
        status: reply.statusCode,
        payload: typeof payload === "string" ? payload : "",
        contentType: String(reply.getHeader("content-type") ?? ""),
      });
    }
    return payload;
  });
  app.addHook("onRoute", (route) => {
    const url =
      route.url.length > 1 && route.url.endsWith("/") ? route.url.slice(0, -1) : route.url;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (method === "HEAD") continue;
      const gaps: ContractGap[] = [
        ...(hasSchema(route, method) ? [] : (["schema"] as const)),
        ...(hasAuth(route, options) ? [] : (["auth"] as const)),
        ...(hasRateLimit(route, globalLimiter) ? [] : (["rateLimit"] as const)),
      ];
      routes.push({ key: `${method} ${url}`, gaps });
    }
  });
  return { routes, errorResponses };
}

const PROBLEM_MEMBERS = ["type", "title", "status"] as const;

// Body shape plus the `application/problem+json` media type (ADR-068, RFC 9457).
function problemsFor(response: ErrorResponseFacts): string[] {
  const label = `${response.key} -> ${response.status}`;
  const found: string[] = [];
  const mediaType = response.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== "application/problem+json") {
    found.push(
      `${label}: content-type is ${mediaType || "missing"}; expected application/problem+json`
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(response.payload);
  } catch {
    body = undefined;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return [...found, `${label}: body is not a JSON object`];
  }
  const record = body as Record<string, unknown>;
  for (const member of PROBLEM_MEMBERS.filter((m) => !(m in record))) {
    found.push(`${label}: body is missing ${member}`);
  }
  if ("status" in record && record.status !== response.status) {
    found.push(`${label}: body status ${String(record.status)} does not match the HTTP status`);
  }
  return found;
}

/** Pure check: every non-2xx response is an RFC 7807/9457 problem body (empty when it holds). */
export function evaluateProblemResponses(responses: readonly ErrorResponseFacts[]): string[] {
  return responses.flatMap(problemsFor);
}

/**
 * Throws when any non-2xx response the collector saw is not a problem-details
 * response, or when none were seen (the test sent no failing probe). The
 * service's contract test must provoke a 404, a 401 and a validation 400.
 *
 * `allowlist` holds response keys (`METHOD /route`, `METHOD (unmatched)`)
 * whose bodies predate the contract. It only shrinks: an entry whose observed
 * responses all conform, or that was never observed, fails.
 */
export function assertProblemResponses(
  collector: RouteCollector,
  allowlist: readonly string[] = []
): void {
  if (collector.errorResponses.length === 0) {
    throw new Error("no error responses were observed: send probes that provoke 4xx responses");
  }
  const tolerated = new Set(allowlist);
  const observed = new Set(collector.errorResponses.map((r) => r.key));
  const problems = collector.errorResponses
    .filter((r) => !tolerated.has(r.key))
    .flatMap(problemsFor);
  for (const key of allowlist) {
    if (!observed.has(key)) {
      problems.push(`${key}: allowlisted but no such response was observed; remove it`);
    } else if (
      evaluateProblemResponses(collector.errorResponses.filter((r) => r.key === key)).length === 0
    ) {
      problems.push(`${key}: allowlisted but every observed response conforms; remove it`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `Problem-details contract violated (${problems.length}):\n${problems.join("\n")}`
    );
  }
}

/** Pure check: the problems (empty when the contract holds) for these routes and allowlist. */
export function evaluateRouteContract(
  routes: readonly RouteFacts[],
  allowlist: readonly AllowlistEntry[]
): string[] {
  if (routes.length === 0) {
    return ["no routes were enumerated: the collector was installed too late or the app has none"];
  }
  const allowed = new Map(allowlist.map((entry) => [entry.key, entry.gaps]));
  const registered = new Set(routes.map((route) => route.key));
  const problems: string[] = [];
  for (const route of routes) {
    const permitted = allowed.get(route.key) ?? [];
    for (const gap of route.gaps.filter((g) => !permitted.includes(g))) {
      problems.push(`${route.key}: missing ${gap} (add it, or allowlist it)`);
    }
    const closed = permitted.filter((g) => !route.gaps.includes(g));
    if (closed.length > 0) {
      problems.push(
        `${route.key}: allowlisted for ${permitted.join(", ")} but now satisfies it; remove it from the allowlist`
      );
    }
  }
  for (const entry of allowlist) {
    if (!registered.has(entry.key)) {
      problems.push(
        `${entry.key}: allowlisted but no such route is registered; remove it from the allowlist`
      );
    }
  }
  return problems;
}

/**
 * Throws when the collected routes break the contract against the allowlist
 * JSON at `allowlistPath` (a missing file is an empty allowlist). The file is
 * edited by hand and only ever shrinks: the failure message names each entry
 * to remove.
 */
export function assertRouteContract(collector: RouteCollector, allowlistPath: URL): void {
  const allowlist: AllowlistEntry[] = existsSync(allowlistPath)
    ? (JSON.parse(readFileSync(allowlistPath, "utf8")) as AllowlistEntry[])
    : [];
  const problems = evaluateRouteContract(collector.routes, allowlist);
  if (problems.length > 0) {
    throw new Error(`Route contract violated (${problems.length}):\n${problems.join("\n")}`);
  }
}
