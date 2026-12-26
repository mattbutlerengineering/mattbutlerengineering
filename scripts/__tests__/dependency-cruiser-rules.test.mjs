/**
 * Pins the layer rules in .dependency-cruiser.cjs. Each case feeds a known-bad
 * and a known-good (from, to) path pair through a rule's `from`/`to` patterns,
 * so a loosened regex fails here before it weakens `pnpm check:boundaries`.
 */

import { describe, it, expect } from "vitest";

// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import depCruiserConfig from "../../.dependency-cruiser.cjs";

const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function rule(name) {
  const found = depCruiserConfig.forbidden.find((r) => r.name === name);
  if (!found) throw new Error(`rule ${name} not found`);
  return found;
}

/** True when `path` matches `side.path` and no `side.pathNot` pattern. `$1` is filled from `captures`. */
function sideMatches(side, path, captures = []) {
  const fill = (p) => captures.reduce((acc, c, i) => acc.replace(`$${i + 1}`, c), p);
  const hit = asList(side.path).some((p) => new RegExp(fill(p)).test(path));
  const excluded = asList(side.pathNot).some((p) => new RegExp(fill(p)).test(path));
  return hit && !excluded;
}

/** Whether `from -> to` violates the rule (path-based sides only). */
function violates(name, from, to) {
  const r = rule(name);
  const fromPattern = asList(r.from.path)[0];
  const captures = fromPattern ? (new RegExp(fromPattern).exec(from)?.slice(1) ?? []) : [];
  return sideMatches(r.from, from, captures) && sideMatches(r.to, to, captures);
}

describe("no-cross-app", () => {
  it("flags one app's source importing another app", () => {
    expect(violates("no-cross-app", "apps/shell/src/x.ts", "apps/hospitality/src/y.ts")).toBe(true);
  });
  it("allows an app importing itself", () => {
    expect(violates("no-cross-app", "apps/shell/src/x.ts", "apps/shell/src/y.ts")).toBe(false);
  });
  it("allows e2e and test files to reach across apps", () => {
    expect(
      violates(
        "no-cross-app",
        "apps/shell/e2e/support/harness.ts",
        "apps/hospitality/e2e/api-mocks.ts"
      )
    ).toBe(false);
  });
});

describe("not-to-test", () => {
  it("flags runtime code importing a src/test file", () => {
    expect(
      violates(
        "not-to-test",
        "services/reservations/src/services/demo-venue.ts",
        "services/reservations/src/test/seed-venues.ts"
      )
    ).toBe(true);
  });
  it("allows a test importing a test helper", () => {
    expect(
      violates(
        "not-to-test",
        "services/reservations/src/a.test.ts",
        "services/reservations/src/test/h.ts"
      )
    ).toBe(false);
  });
  it("allows the prisma seed script and vitest setup", () => {
    expect(
      violates(
        "not-to-test",
        "services/reservations/prisma/seed.ts",
        "services/reservations/src/test/h.ts"
      )
    ).toBe(false);
    expect(
      violates(
        "not-to-test",
        "services/reservations/vitest.setup.ts",
        "services/reservations/src/test/h.ts"
      )
    ).toBe(false);
  });
});

describe("pure-domain-engines", () => {
  it("flags an engine importing another workspace package", () => {
    expect(
      violates(
        "pure-domain-engines-workspace",
        "packages/availability/src/a.ts",
        "packages/database/src/b.ts"
      )
    ).toBe(true);
  });
  it("allows an engine importing @mbe/types and itself", () => {
    expect(
      violates(
        "pure-domain-engines-workspace",
        "packages/availability/src/a.ts",
        "packages/types/src/b.ts"
      )
    ).toBe(false);
    expect(
      violates(
        "pure-domain-engines-workspace",
        "packages/availability/src/a.ts",
        "packages/availability/src/c.ts"
      )
    ).toBe(false);
  });
  it("flags node core and npm imports, but not for tests", () => {
    const r = rule("pure-domain-engines");
    expect(r.to.dependencyTypes).toEqual(expect.arrayContaining(["core", "npm"]));
    expect(
      violates(
        "pure-domain-engines-workspace",
        "packages/availability/src/a.test.ts",
        "packages/database/src/b.ts"
      )
    ).toBe(false);
  });
});

describe("service layering", () => {
  it("flags service lib importing routes or services of the same service", () => {
    expect(
      violates(
        "service-lib-is-below-routes",
        "services/agent/src/lib/a.ts",
        "services/agent/src/routes/b.ts"
      )
    ).toBe(true);
    expect(
      violates(
        "service-lib-is-below-routes",
        "services/agent/src/lib/a.ts",
        "services/agent/src/services/b.ts"
      )
    ).toBe(true);
  });
  it("allows routes importing lib and lib importing lib", () => {
    expect(
      violates(
        "service-lib-is-below-routes",
        "services/agent/src/lib/a.ts",
        "services/agent/src/lib/b.ts"
      )
    ).toBe(false);
  });
  it("flags services importing routes, as an error", () => {
    expect(rule("services-not-to-routes").severity).toBe("error");
    expect(
      violates(
        "services-not-to-routes",
        "services/reservations/src/services/member-token.ts",
        "services/reservations/src/routes/public-reservations.ts"
      )
    ).toBe(true);
  });
  it("allows routes importing services and tests importing routes", () => {
    expect(
      violates(
        "services-not-to-routes",
        "services/reservations/src/routes/a.ts",
        "services/reservations/src/services/b.ts"
      )
    ).toBe(false);
    expect(
      violates(
        "services-not-to-routes",
        "services/reservations/src/services/a.test.ts",
        "services/reservations/src/routes/b.ts"
      )
    ).toBe(false);
  });
});

describe("types-is-leaf", () => {
  it("flags @mbe/types importing another workspace package", () => {
    expect(violates("types-is-leaf", "packages/types/src/a.ts", "packages/auth/src/b.ts")).toBe(
      true
    );
  });
  it("allows @mbe/types importing itself", () => {
    expect(violates("types-is-leaf", "packages/types/src/a.ts", "packages/types/src/b.ts")).toBe(
      false
    );
  });
});

describe("services-no-ui-packages", () => {
  it("flags a service importing rialto or React auth", () => {
    expect(
      violates("services-no-ui-packages", "services/agent/src/a.ts", "packages/rialto/src/b.ts")
    ).toBe(true);
    expect(
      violates(
        "services-no-ui-packages",
        "services/agent/src/a.ts",
        "packages/auth/src/react/index.ts"
      )
    ).toBe(true);
  });
  it("allows a service importing rialto-catalog and server auth", () => {
    expect(
      violates(
        "services-no-ui-packages",
        "services/agent/src/a.ts",
        "packages/rialto-catalog/src/b.ts"
      )
    ).toBe(false);
    expect(
      violates("services-no-ui-packages", "services/agent/src/a.ts", "packages/auth/src/server.ts")
    ).toBe(false);
  });
});

describe("apps-no-server-packages", () => {
  it("flags an app importing database, service-bootstrap, jobs or a service", () => {
    for (const to of [
      "packages/database/src/a.ts",
      "packages/service-bootstrap/src/a.ts",
      "packages/jobs/src/a.ts",
      "services/users/src/a.ts",
    ]) {
      expect(violates("apps-no-server-packages", "apps/hospitality/src/x.ts", to)).toBe(true);
    }
  });
  it("allows an app importing api-client", () => {
    expect(
      violates(
        "apps-no-server-packages",
        "apps/hospitality/src/x.ts",
        "packages/api-client/src/a.ts"
      )
    ).toBe(false);
  });
});

describe("packages-not-to-tooling", () => {
  it("flags packages and services importing tools, plugins or scripts", () => {
    expect(violates("packages-not-to-tooling", "packages/auth/src/a.ts", "scripts/x.mjs")).toBe(
      true
    );
    expect(
      violates("packages-not-to-tooling", "services/agent/src/a.ts", "tools/cli/src/b.ts")
    ).toBe(true);
    expect(violates("packages-not-to-tooling", "packages/auth/src/a.ts", "plugins/acmm/x.js")).toBe(
      true
    );
  });
  it("allows a package importing a package", () => {
    expect(
      violates("packages-not-to-tooling", "packages/auth/src/a.ts", "packages/types/src/b.ts")
    ).toBe(false);
  });
});

describe("browser-no-node-core", () => {
  it("scopes to browser source and bans node core modules", () => {
    const r = rule("browser-no-node-core");
    expect(r.to.dependencyTypes).toEqual(["core"]);
    expect(sideMatches(r.from, "apps/hospitality/src/pages/a.tsx")).toBe(true);
    expect(sideMatches(r.from, "packages/rialto/src/components/a.tsx")).toBe(true);
  });
  it("exempts tests and the test-only style-scan helper", () => {
    const r = rule("browser-no-node-core");
    expect(sideMatches(r.from, "apps/hospitality/src/a.test.tsx")).toBe(false);
    expect(sideMatches(r.from, "apps/hospitality/src/style-scan.ts")).toBe(false);
  });
  it("does not cover server or tooling code", () => {
    const r = rule("browser-no-node-core");
    expect(sideMatches(r.from, "services/agent/src/a.ts")).toBe(false);
    expect(sideMatches(r.from, "apps/hospitality/vite.config.ts")).toBe(false);
  });
});

describe("hygiene rules", () => {
  it.each([
    "no-non-package-json",
    "no-duplicate-dep-types",
    "not-to-deprecated",
    "not-to-unresolvable",
  ])("defines %s at error severity", (name) => {
    expect(rule(name).severity).toBe("error");
  });
});

describe("not-to-dev-dep / not-to-test scope", () => {
  // Measured zero hits when widened, so every workspace root is held to them.
  it.each([
    "infrastructure/worker/src/index.ts",
    "infrastructure/pulumi/index.ts",
    "plugins/acmm/scripts/audit.js",
    "scripts/regen.mjs",
  ])("covers %s", (from) => {
    expect(sideMatches(rule("not-to-dev-dep").from, from)).toBe(true);
    expect(sideMatches(rule("not-to-test").from, from)).toBe(true);
  });
  it("still exempts test files", () => {
    expect(sideMatches(rule("not-to-dev-dep").from, "infrastructure/worker/src/a.test.ts")).toBe(
      false
    );
  });
});

describe("no-deprecated-core", () => {
  const to = () => rule("no-deprecated-core").to;
  it.each(["punycode", "node:punycode", "domain", "sys", "constants"])("flags %s", (mod) => {
    expect(to().dependencyTypes).toEqual(["core"]);
    expect(sideMatches(to(), mod)).toBe(true);
  });
  it.each(["async_hooks", "node:async_hooks", "fs", "node:path", "node:constants-ish"])(
    "allows %s",
    (mod) => {
      // async_hooks hosts AsyncLocalStorage (stable), used by the reservations service.
      expect(sideMatches(to(), mod)).toBe(false);
    }
  );
});
