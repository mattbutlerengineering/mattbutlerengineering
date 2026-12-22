/**
 * Parity test keeping local Traefik routing (`infrastructure/docker-compose.yml`
 * and `infrastructure/traefik/dynamic.yml`) aligned with production DigitalOcean
 * App Platform ingress (`infrastructure/pulumi/index.ts`).
 *
 * Production preserves path prefixes (`preservePathPrefix: true`) on every rule
 * and routes `/api/v1/users` -> users-api, `/api/gen` + `/v1/{sessions,orchestrate,webhooks}`
 * -> agent-api, `/api` + `/public` -> reservations-api, and `/` -> users-api.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");

const PULUMI_INDEX = readFileSync(join(ROOT, "infrastructure/pulumi/index.ts"), "utf8");
const COMPOSE = loadYaml(readFileSync(join(ROOT, "infrastructure/docker-compose.yml"), "utf8"));
const DYNAMIC = loadYaml(readFileSync(join(ROOT, "infrastructure/traefik/dynamic.yml"), "utf8"));

const SERVICE_PORTS = {
  "users-api": 3001,
  "agent-api": 3003,
  "reservations-api": 3004,
};

/** Parse DO ingress rules from infrastructure/pulumi/index.ts. */
function parsePulumiIngressRules(source) {
  const blockMatch = source.match(/ingress:\s*\{[\s\S]*?\n {6}\},/);
  if (!blockMatch)
    throw new Error("Could not locate ingress block in infrastructure/pulumi/index.ts");
  const ruleMatches = [
    ...blockMatch[0].matchAll(
      /match:\s*\{\s*path:\s*\{\s*prefix:\s*"([^"]+)"\s*\}\s*\},\s*component:\s*\{\s*name:\s*"([^"]+)",\s*preservePathPrefix:\s*(true|false)\s*\}/g
    ),
  ];
  return ruleMatches.map(([, prefix, component, preserve]) => ({
    prefix,
    component,
    preservePathPrefix: preserve === "true",
  }));
}

/** Extract PathPrefix(`...`) literals from a Traefik v3 rule expression. */
function extractBacktickPrefixes(rule) {
  return [...rule.matchAll(/PathPrefix\(`([^`]+)`\)/g)].map((m) => m[1]);
}

/** Parse Traefik routers declared via docker-compose.yml labels. */
function parseComposeRouters(compose) {
  const routers = {};
  const services = {};
  const middlewares = [];

  for (const [svcName, svc] of Object.entries(compose.services ?? {})) {
    const labels = Array.isArray(svc.labels) ? svc.labels : [];
    for (const raw of labels) {
      const eq = raw.indexOf("=");
      if (eq === -1) continue;
      const key = raw.slice(0, eq);
      const value = raw.slice(eq + 1);

      const routerMatch = key.match(/^traefik\.http\.routers\.([^.]+)\.(.+)$/);
      if (routerMatch) {
        const [, routerName, prop] = routerMatch;
        routers[routerName] ??= { component: svcName, middlewares: [] };
        if (prop === "rule") routers[routerName].rule = value;
        if (prop === "priority") routers[routerName].priority = Number(value);
        if (prop === "middlewares") {
          routers[routerName].middlewares = value
            .split(",")
            .map((m) => m.trim())
            .filter(Boolean);
        }
        if (prop === "service") routers[routerName].service = value;
      }

      const svcPortMatch = key.match(
        /^traefik\.http\.services\.([^.]+)\.loadbalancer\.server\.port$/
      );
      if (svcPortMatch) {
        services[svcPortMatch[1]] = Number(value);
      }

      if (key.startsWith("traefik.http.middlewares.")) {
        middlewares.push(key);
      }
    }
  }

  return {
    routers: Object.entries(routers).map(([name, cfg]) => ({
      name,
      component: cfg.service ?? cfg.component,
      rule: cfg.rule ?? "",
      priority: cfg.priority ?? cfg.rule?.length ?? 0,
      middlewares: cfg.middlewares,
    })),
    services,
    middlewares,
  };
}

/** Parse Traefik routers declared in infrastructure/traefik/dynamic.yml. */
function parseDynamicRouters(dynamic) {
  const rawServices = dynamic.http?.services ?? {};
  const servicePorts = {};
  for (const [name, cfg] of Object.entries(rawServices)) {
    const url = cfg.loadBalancer?.servers?.[0]?.url ?? "";
    const portMatch = url.match(/:(\d+)$/);
    if (portMatch) servicePorts[name] = Number(portMatch[1]);
  }

  const routers = Object.entries(dynamic.http?.routers ?? {}).map(([name, cfg]) => {
    const url = rawServices[cfg.service]?.loadBalancer?.servers?.[0]?.url ?? "";
    const hostMatch = url.match(/^http:\/\/([^:/]+)/);
    return {
      name,
      component: hostMatch ? hostMatch[1] : cfg.service,
      servicePort: servicePorts[cfg.service],
      rule: cfg.rule ?? "",
      priority: typeof cfg.priority === "number" ? cfg.priority : (cfg.rule?.length ?? 0),
      middlewares: cfg.middlewares ?? [],
    };
  });

  const middlewares = Object.entries(dynamic.http?.middlewares ?? {});
  return { routers, servicePorts, middlewares };
}

/** Resolve a request path to the winning router component using Traefik priority rules. */
function resolvePath(routers, path) {
  const candidates = [];
  for (const router of routers) {
    for (const prefix of extractBacktickPrefixes(router.rule)) {
      if (path.startsWith(prefix)) {
        candidates.push({ component: router.component, priority: router.priority, prefix });
      }
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.component;
}

const PROD_RULES = parsePulumiIngressRules(PULUMI_INDEX);
const ROUTE_MATRIX = [
  ["/api/v1/users/me", "users-api"],
  ["/api/v1/users/health", "users-api"],
  ["/api/gen/health", "agent-api"],
  ["/v1/sessions/abc", "agent-api"],
  ["/v1/orchestrate", "agent-api"],
  ["/v1/webhooks/github", "agent-api"],
  ["/api/health", "reservations-api"],
  ["/api/v1/reservations", "reservations-api"],
  ["/public/v1/venues/oak", "reservations-api"],
  ["/public/v1/reservations/manage", "reservations-api"],
  ["/health", "users-api"],
  ["/unmatched", "users-api"],
];

describe("local Traefik routing parity with production DO ingress", () => {
  it("reads production DO ingress rules with preservePathPrefix: true", () => {
    expect(PROD_RULES.length).toBeGreaterThanOrEqual(8);
    expect(PROD_RULES.every((r) => r.preservePathPrefix)).toBe(true);
  });

  it("docker-compose.yml uses Traefik v3 backtick rules, zero stripPrefix, and covers every DO prefix", () => {
    const { routers, services, middlewares } = parseComposeRouters(COMPOSE);

    // No stripPrefix middleware anywhere (production uses preservePathPrefix: true).
    expect(middlewares.filter((m) => /stripprefix/i.test(m))).toEqual([]);
    expect(routers.filter((r) => r.middlewares.some((m) => /strip/i.test(m)))).toEqual([]);

    // No stale /api/reservations rule.
    expect(routers.some((r) => r.rule.includes("/api/reservations"))).toBe(false);

    // Every router uses Traefik v3 backtick PathPrefix syntax.
    for (const router of routers) {
      expect(extractBacktickPrefixes(router.rule).length, router.name).toBeGreaterThan(0);
    }

    // Service ports match canonical ports.
    for (const [svc, port] of Object.entries(SERVICE_PORTS)) {
      expect(services[svc], `port for ${svc}`).toBe(port);
    }

    // Every production DO ingress rule resolves to the exact same component.
    for (const rule of PROD_RULES) {
      const matched = routers.some(
        (r) =>
          r.component === rule.component && extractBacktickPrefixes(r.rule).includes(rule.prefix)
      );
      expect(matched, `docker-compose.yml missing ${rule.prefix} -> ${rule.component}`).toBe(true);
    }

    for (const [path, expected] of ROUTE_MATRIX) {
      expect(resolvePath(routers, path), `compose route for ${path}`).toBe(expected);
    }
  });

  it("traefik/dynamic.yml uses Traefik v3 backtick rules, zero stripPrefix, and covers every DO prefix", () => {
    const { routers, middlewares } = parseDynamicRouters(DYNAMIC);

    // No stripPrefix middleware declared or attached.
    expect(middlewares.filter(([, cfg]) => cfg && "stripPrefix" in cfg)).toEqual([]);
    expect(routers.filter((r) => r.middlewares.some((m) => /strip/i.test(m)))).toEqual([]);

    // No stale /api/reservations rule.
    expect(routers.some((r) => r.rule.includes("/api/reservations"))).toBe(false);

    // Every router uses Traefik v3 backtick PathPrefix syntax and matches canonical port.
    for (const router of routers) {
      expect(extractBacktickPrefixes(router.rule).length, router.name).toBeGreaterThan(0);
      expect(router.servicePort, `port for ${router.component}`).toBe(
        SERVICE_PORTS[router.component]
      );
    }

    // Every production DO ingress rule is declared with exact component.
    for (const rule of PROD_RULES) {
      const matched = routers.some(
        (r) =>
          r.component === rule.component && extractBacktickPrefixes(r.rule).includes(rule.prefix)
      );
      expect(matched, `traefik/dynamic.yml missing ${rule.prefix} -> ${rule.component}`).toBe(true);
    }

    for (const [path, expected] of ROUTE_MATRIX) {
      expect(resolvePath(routers, path), `dynamic.yml route for ${path}`).toBe(expected);
    }
  });

  const HAS_STANDALONE_COMPOSE =
    spawnSync("docker-compose", ["version"], { encoding: "utf8" }).status === 0;
  const HAS_COMPOSE_PLUGIN =
    spawnSync("docker", ["compose", "version"], { encoding: "utf8" }).status === 0;
  const HAS_COMPOSE = HAS_STANDALONE_COMPOSE || HAS_COMPOSE_PLUGIN;

  // Skip only on non-Linux dev machines lacking docker compose; Linux CI runners must execute this (#13106).
  it.skipIf(process.platform !== "linux" && !HAS_COMPOSE)(
    "validates infrastructure/docker-compose.yml via docker compose config",
    () => {
      const composePath = join(ROOT, "infrastructure/docker-compose.yml");
      const result = HAS_STANDALONE_COMPOSE
        ? spawnSync("docker-compose", ["-f", composePath, "config", "-q"], { encoding: "utf8" })
        : spawnSync("docker", ["compose", "-f", composePath, "config", "-q"], {
            encoding: "utf8",
          });
      expect(result.status, result.stderr).toBe(0);
    }
  );
});
