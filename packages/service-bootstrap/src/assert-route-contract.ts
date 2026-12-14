/**
 * Route-contract helper (ADR-067, docs/adr/ADR-067-*.md): every route a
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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

export interface RouteCollector {
  readonly routes: readonly RouteFacts[];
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
  const globalLimiter = app.hasDecorator("rateLimit");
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
  return { routes };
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

function currentAllowlist(routes: readonly RouteFacts[]): AllowlistEntry[] {
  return routes
    .filter((route) => route.gaps.length > 0)
    .map(({ key, gaps }) => ({ key, gaps }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Throws when the collected routes break the contract against the allowlist
 * JSON at `allowlistPath` (a missing file is an empty allowlist). Set
 * `UPDATE_ROUTE_CONTRACT_ALLOWLIST=1` to rewrite the file from the current
 * routes; do that only to shrink it, never to admit a new gap.
 */
export function assertRouteContract(collector: RouteCollector, allowlistPath: URL): void {
  if (process.env.UPDATE_ROUTE_CONTRACT_ALLOWLIST === "1") {
    const body = `${JSON.stringify(currentAllowlist(collector.routes), null, 2)}\n`;
    writeFileSync(allowlistPath, body);
    return;
  }
  const allowlist: AllowlistEntry[] = existsSync(allowlistPath)
    ? (JSON.parse(readFileSync(allowlistPath, "utf8")) as AllowlistEntry[])
    : [];
  const problems = evaluateRouteContract(collector.routes, allowlist);
  if (problems.length > 0) {
    throw new Error(`Route contract violated (${problems.length}):\n${problems.join("\n")}`);
  }
}
