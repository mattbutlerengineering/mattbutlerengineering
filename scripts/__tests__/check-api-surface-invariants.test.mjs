import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyProbe,
  formatGuardMissingHint,
  isRetryable,
  resolveBase,
  API_SURFACE_PROBES,
  SURFACE_ROUTING_AND_CORS_PROBES,
  ALL_PROBES,
  PROBE_STATES,
} from "../check-api-surface-invariants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const POST_DEPLOY_WORKFLOW = readFileSync(
  resolve(ROOT, ".github/workflows/post-deploy-check.yml"),
  "utf8"
);
const DEPLOY_SERVICES_WORKFLOW = readFileSync(
  resolve(ROOT, ".github/workflows/deploy-services.yml"),
  "utf8"
);

/**
 * The literal 404 body reservations-api's own public venue-lookup handler
 * sends, rendered with a sample slug. Read straight from source rather than
 * hardcoded, so this can never independently drift from the handler the way
 * the manifest itself did (#5168 and ~10 duplicate issues: the manifest
 * asserted `expectBodyIncludes: "Venue not found"`, but
 * `public-venues.ts` has only ever sent `No venue found with slug '<slug>'.`
 * — every deploy where routing was briefly correct still reported
 * `wrong-service`, because the discriminator itself never matched).
 */
function renderedPublicVenueLookup404Body() {
  const source = readFileSync(
    resolve(ROOT, "services/reservations/src/routes/public-venues.ts"),
    "utf8"
  );
  const match = source.match(/createProblemDetails\(404, "Not Found", `([^`]+)`\)/);
  if (!match) throw new Error("public-venues.ts 404 message shape changed — update this test");
  return match[1].replace("${slug}", "surface-probe-absent-venue");
}

describe("classifyProbe", () => {
  const probe = { expectStatus: 401, requireHeaders: ["x-ratelimit-limit"] };

  it("passes when the status matches and every required header is present", () => {
    expect(classifyProbe(probe, { httpCode: 401, headers: { "x-ratelimit-limit": "100" } })).toBe(
      "ok"
    );
  });

  it("reports unreachable when the request never completed", () => {
    expect(classifyProbe(probe, { httpCode: 0, headers: {} })).toBe("unreachable");
  });

  it("reports a status mismatch when the route answers something else", () => {
    expect(classifyProbe(probe, { httpCode: 201, headers: { "x-ratelimit-limit": "100" } })).toBe(
      "status-mismatch"
    );
  });

  it("reports guard-missing when the status is right but the header is absent", () => {
    // This is the whole point: #4492 answered exactly the expected 401 while
    // silently carrying no rate-limit headers at all. A probe that only
    // asserted the status code would have passed throughout the regression.
    expect(classifyProbe(probe, { httpCode: 401, headers: {} })).toBe("guard-missing");
  });

  it("treats an empty header value as missing, not as present", () => {
    expect(classifyProbe(probe, { httpCode: 401, headers: { "x-ratelimit-limit": "" } })).toBe(
      "guard-missing"
    );
  });

  it("matches header names case-insensitively", () => {
    expect(classifyProbe(probe, { httpCode: 401, headers: { "X-RateLimit-Limit": "100" } })).toBe(
      "ok"
    );
  });

  it("checks the status before the headers, so an unreachable host is never guard-missing", () => {
    expect(classifyProbe(probe, { httpCode: 0, headers: {} })).not.toBe("guard-missing");
  });

  it("only ever returns a declared state", () => {
    const bodyProbe = { ...probe, expectBodyIncludes: "Venue not found" };
    const outcomes = [
      classifyProbe(probe, { httpCode: 401, headers: { "x-ratelimit-limit": "1" } }),
      classifyProbe(probe, { httpCode: 0, headers: {} }),
      classifyProbe(probe, { httpCode: 500, headers: {} }),
      classifyProbe(probe, { httpCode: 401, headers: {} }),
      classifyProbe(bodyProbe, {
        httpCode: 401,
        headers: { "x-ratelimit-limit": "1" },
        body: "something else entirely",
      }),
    ];
    for (const outcome of outcomes) expect(PROBE_STATES).toContain(outcome);
  });
});

describe("classifyProbe — expectBodyIncludes and the wrong-service verdict", () => {
  // A 404 alone cannot say which service produced it: users-api and
  // reservations-api emit byte-identical Fastify route-miss bodies. The
  // discriminator is what a *serving* route says — once reservations really
  // owns /public/v1/venues, an absent slug hits its own handler and answers
  // `{"success":false,"error":"Venue not found"}`, which the catch-all cannot
  // produce. Status is necessary; only the body is sufficient.
  const probe = {
    expectStatus: 404,
    expectBodyIncludes: "Venue not found",
    requireHeaders: ["x-ratelimit-limit"],
  };
  const headers = { "x-ratelimit-limit": "100" };

  it("passes when the status, the body and the headers all match", () => {
    expect(
      classifyProbe(probe, {
        httpCode: 404,
        headers,
        body: '{"success":false,"error":"Venue not found"}',
      })
    ).toBe("ok");
  });

  it("reports wrong-service when the status matches but the body is another service's", () => {
    // The live signature of this defect: the expected 404, produced by
    // users-api's catch-all instead of the route that should own the path.
    expect(
      classifyProbe(probe, {
        httpCode: 404,
        headers,
        body: '{"message":"Route GET:/public/v1/venues/x not found","error":"Not Found","statusCode":404}',
      })
    ).toBe("wrong-service");
  });

  it("orders wrong-service after unreachable and after status-mismatch", () => {
    // "The host is down" and "the wrong service answered" call for opposite
    // responses, and a status that never matched says nothing about a body.
    expect(classifyProbe(probe, { httpCode: 0, headers: {}, body: "" })).toBe("unreachable");
    expect(classifyProbe(probe, { httpCode: 200, headers, body: "<html>marketing</html>" })).toBe(
      "status-mismatch"
    );
  });

  it("prefers wrong-service over guard-missing", () => {
    // Deliberate: if the wrong service answered, its headers say nothing about
    // the guard on the right one. Reporting guard-missing here would name a
    // rate-limit regression that does not exist and send the reader to the
    // wrong file — the same conflation the unreachable/guard-missing ordering
    // already exists to prevent.
    expect(
      classifyProbe(probe, {
        httpCode: 404,
        headers: {},
        body: '{"message":"Route GET:/x not found","error":"Not Found","statusCode":404}',
      })
    ).toBe("wrong-service");
  });

  it("treats a body it could not read as the wrong service, never as ok", () => {
    expect(classifyProbe(probe, { httpCode: 404, headers, body: "" })).toBe("wrong-service");
    expect(classifyProbe(probe, { httpCode: 404, headers })).toBe("wrong-service");
  });

  it("leaves a probe that declares no expectBodyIncludes exactly as it was", () => {
    const noBody = { expectStatus: 401, requireHeaders: ["x-ratelimit-limit"] };
    expect(classifyProbe(noBody, { httpCode: 401, headers, body: "anything at all" })).toBe("ok");
    expect(classifyProbe(noBody, { httpCode: 401, headers: {}, body: "" })).toBe("guard-missing");
  });

  it("declares wrong-service as a probe state", () => {
    expect(PROBE_STATES).toContain("wrong-service");
  });
});

describe("resolveBase", () => {
  // One invocation has to cover two hosts: the DO origin and the apex the
  // shipped browser bundle actually calls. A probe therefore carries its own
  // origin — but an explicit --base must still win, or the unit tests below
  // would fire at production instead of their local fixture. That override is
  // for local fixtures only: post-deploy-check.yml must not pass --base, or the
  // edge probe is sent to the DO origin (pinned in the workflow wiring tests).
  it("uses the probe's own origin when no --base was given", () => {
    expect(resolveBase({ origin: "https://mattbutlerengineering.com" }, null)).toBe(
      "https://mattbutlerengineering.com"
    );
  });

  it("falls back to the default base for a probe with no origin", () => {
    expect(resolveBase({}, null)).toBe("https://api.mattbutlerengineering.com");
  });

  it("lets an explicit --base override even a probe that pins its own origin", () => {
    expect(
      resolveBase({ origin: "https://mattbutlerengineering.com" }, "http://127.0.0.1:1234")
    ).toBe("http://127.0.0.1:1234");
  });
});

describe("API_SURFACE_PROBES", () => {
  it("requires the rate-limit header on every probe", () => {
    // The invariant the manifest exists to defend. A probe that asserts only a
    // status code re-opens the exact hole #4499 closed.
    for (const p of API_SURFACE_PROBES) {
      expect(p.requireHeaders).toContain("x-ratelimit-limit");
    }
  });

  it("never expects a success status — no probe may authenticate or mutate", () => {
    for (const p of API_SURFACE_PROBES) {
      expect(p.expectStatus).toBeGreaterThanOrEqual(400);
    }
  });

  it("covers the venue-create regression with both invalid-body and valid-body probes", () => {
    const venueCreate = API_SURFACE_PROBES.filter(
      (p) => p.method === "POST" && p.path === "/api/v1/venues"
    );
    // requireAuth runs in preValidation (before Ajv schema validation, #13093),
    // so both invalid-body and schema-valid unauthenticated requests answer 401
    // without leaking schema errors and must still carry x-ratelimit-limit.
    expect(venueCreate.map((p) => p.name).sort()).toEqual([
      "venue-create:auth-stage",
      "venue-create:validation-stage",
    ]);
    expect(venueCreate.map((p) => p.expectStatus)).toEqual([401, 401]);
  });

  it("expects 401 for unauthenticated guests-list without query params (#13085)", () => {
    const probe = API_SURFACE_PROBES.find((p) => p.name === "guests-list:validation-stage");
    expect(probe).toBeDefined();
    expect(probe.method).toBe("GET");
    expect(probe.path).toBe("/api/v1/guests");
    expect(probe.expectStatus).toBe(401);
  });

  it("covers sibling routes, so a service-wide limiter regression is caught too", () => {
    const paths = new Set(API_SURFACE_PROBES.map((p) => p.path));
    expect(paths.size).toBeGreaterThan(1);
  });

  it("probes the public surface on BOTH hosts, because the gates are in series", () => {
    // The DO origin and the apex fail for different reasons and are fixed in
    // different files. Probing only the origin is what let the edge gate hide:
    // a correct ingress rule behind an edge that never forwards /public is
    // still a dead surface, and the origin probe would go green over it.
    const reachability = API_SURFACE_PROBES.filter((p) => p.expectBodyIncludes);
    expect(reachability.map((p) => p.origin).sort()).toEqual([
      "https://api.mattbutlerengineering.com",
      "https://mattbutlerengineering.com",
    ]);
  });

  it("covers the guest-facing unsubscribe link on the host the email points at (#4517)", () => {
    // The link is now built from PUBLIC_API_BASE_URL = the API origin, so that
    // is the host whose behaviour has to be gated. Unlike the venue-lookup
    // probes, the status alone is the discriminator here: reservations-api's
    // handler answers 400 on a malformed token, and users-api's catch-all —
    // which owns "/" and would answer if the /public ingress rule were lost —
    // has no such route and can only 404.
    const probe = API_SURFACE_PROBES.find((p) =>
      p.path.startsWith("/public/v1/guests/unsubscribe")
    );
    expect(probe).toBeDefined();
    expect(probe.origin).toBe("https://api.mattbutlerengineering.com");
    expect(probe.expectStatus).toBe(400);
  });

  it("gives every probe a unique name for the report", () => {
    const names = API_SURFACE_PROBES.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("expects a body substring the real public venue-lookup handler actually sends (#5168)", () => {
    // Both reachability probes assert this discriminator; a mismatch means
    // classifyProbe reports wrong-service even when routing is correct.
    const reachability = API_SURFACE_PROBES.filter(
      (p) => p.name.startsWith("public-venue-lookup:") && p.expectBodyIncludes
    );
    expect(reachability.length).toBeGreaterThan(0);
    const rendered = renderedPublicVenueLookup404Body();
    for (const probe of reachability) {
      expect(rendered).toContain(probe.expectBodyIncludes);
    }
  });

  it("covers users-api /api/v1/users/me unauthenticated with rate-limit header (#13108)", () => {
    const probe = API_SURFACE_PROBES.find((p) => p.path === "/api/v1/users/me");
    expect(probe).toBeDefined();
    expect(probe.method).toBe("GET");
    expect(probe.expectStatus).toBe(401);
    expect(probe.requireHeaders).toContain("x-ratelimit-limit");
  });

  it("covers agent-api unauthenticated POST /api/gen/agent with rate-limit header (#13108)", () => {
    const probe = API_SURFACE_PROBES.find(
      (p) => p.method === "POST" && p.path === "/api/gen/agent"
    );
    expect(probe).toBeDefined();
    expect(probe.expectStatus).toBe(401);
    expect(probe.requireHeaders).toContain("x-ratelimit-limit");
  });
});

describe("SURFACE_ROUTING_AND_CORS_PROBES (#13108)", () => {
  it("keeps unique probe names across all manifests", () => {
    const names = ALL_PROBES.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("never sends Authorization headers or credentials on any probe", () => {
    for (const probe of ALL_PROBES) {
      const headerKeys = Object.keys(probe.headers ?? {}).map((k) => k.toLowerCase());
      expect(headerKeys).not.toContain("authorization");
      expect(headerKeys).not.toContain("cookie");
    }
  });

  it("probes agent-api health reachability", () => {
    const probe = SURFACE_ROUTING_AND_CORS_PROBES.find((p) => p.path === "/api/gen/health");
    expect(probe).toBeDefined();
    expect(probe.method).toBe("GET");
    expect(probe.origin).toBe("https://api.mattbutlerengineering.com");
    expect(probe.expectStatus).toBe(200);
    expect(probe.expectBodyIncludes).toBe("status");
  });

  it("probes eat-sheet.com host routing HTML and CSP connect-src", () => {
    const probe = SURFACE_ROUTING_AND_CORS_PROBES.find(
      (p) => p.origin === "https://eat-sheet.com" && p.path === "/"
    );
    expect(probe).toBeDefined();
    expect(probe.method).toBe("GET");
    expect(probe.expectStatus).toBe(200);
    expect(probe.expectBodyIncludes).toBe("<html");
    expect(probe.requireHeaders).toContain("content-security-policy");
    expect(probe.expectCspConnectSrc).toEqual(
      expect.arrayContaining([
        "https://api.mattbutlerengineering.com",
        "https://mattbutlerengineering.com",
      ])
    );
  });

  it("probes www.eat-sheet.com 301 redirect to apex without following redirects", () => {
    const probe = SURFACE_ROUTING_AND_CORS_PROBES.find(
      (p) => p.origin === "https://www.eat-sheet.com" && p.path === "/"
    );
    expect(probe).toBeDefined();
    expect(probe.method).toBe("GET");
    expect(probe.redirect).toBe("manual");
    expect(probe.expectStatus).toBe(301);
    expect(probe.requireHeaders).toContain("location");
    expect(probe.expectHeaderValues?.location).toBe("https://eat-sheet.com/");
  });

  it("probes live OPTIONS CORS preflight on the API origin for apex, hospitality, and eat-sheet", () => {
    const corsProbes = SURFACE_ROUTING_AND_CORS_PROBES.filter((p) => p.method === "OPTIONS");
    expect(corsProbes.length).toBeGreaterThanOrEqual(3);
    const origins = corsProbes.map((p) => p.headers?.Origin);
    expect(origins).toEqual(
      expect.arrayContaining([
        "https://mattbutlerengineering.com",
        "https://hospitality.mattbutlerengineering.com",
        "https://eat-sheet.com",
      ])
    );
    for (const probe of corsProbes) {
      expect(probe.origin).toBe("https://api.mattbutlerengineering.com");
      expect(probe.expectStatus).toBe(204);
      expect(probe.requireHeaders).toContain("access-control-allow-origin");
      expect(probe.expectHeaderValues?.["access-control-allow-origin"]).toBe(probe.headers.Origin);
    }
  });
});

describe("classifyProbe — header values and CSP connect-src", () => {
  it("passes when expectHeaderValues matches case-insensitively", () => {
    const probe = {
      expectStatus: 204,
      requireHeaders: ["access-control-allow-origin"],
      expectHeaderValues: { "access-control-allow-origin": "https://eat-sheet.com" },
    };
    expect(
      classifyProbe(probe, {
        httpCode: 204,
        headers: { "Access-Control-Allow-Origin": "https://eat-sheet.com" },
      })
    ).toBe("ok");
  });

  it("reports guard-missing when an expected header value differs", () => {
    const probe = {
      expectStatus: 301,
      requireHeaders: ["location"],
      expectHeaderValues: { location: "https://eat-sheet.com/" },
    };
    expect(
      classifyProbe(probe, {
        httpCode: 301,
        headers: { location: "https://wrong.example.com/" },
      })
    ).toBe("guard-missing");
  });

  it("passes when CSP connect-src permits every required origin as a token", () => {
    const probe = {
      expectStatus: 200,
      expectBodyIncludes: "<html",
      requireHeaders: ["content-security-policy"],
      expectCspConnectSrc: [
        "https://api.mattbutlerengineering.com",
        "https://mattbutlerengineering.com",
      ],
    };
    expect(
      classifyProbe(probe, {
        httpCode: 200,
        headers: {
          "content-security-policy":
            "default-src 'self'; connect-src 'self' https://api.mattbutlerengineering.com https://mattbutlerengineering.com",
        },
        body: "<!doctype html><html></html>",
      })
    ).toBe("ok");
  });

  it("reports guard-missing when CSP connect-src lacks an origin or only matches a prefix", () => {
    const probe = {
      expectStatus: 200,
      expectBodyIncludes: "<html",
      requireHeaders: ["content-security-policy"],
      expectCspConnectSrc: [
        "https://api.mattbutlerengineering.com",
        "https://mattbutlerengineering.com",
      ],
    };
    expect(
      classifyProbe(probe, {
        httpCode: 200,
        headers: {
          "content-security-policy":
            "default-src 'self'; connect-src 'self' https://mattbutlerengineering.com.evil.example",
        },
        body: "<!doctype html><html></html>",
      })
    ).toBe("guard-missing");
    expect(
      classifyProbe(probe, {
        httpCode: 200,
        headers: { "content-security-policy": "default-src 'self'" },
        body: "<!doctype html><html></html>",
      })
    ).toBe("guard-missing");
  });
  it("points rate-limit guard failures to the Fastify gotcha and other guards to edge/CSP/CORS", () => {
    expect(formatGuardMissingHint({ requireHeaders: ["x-ratelimit-limit"] })).toContain(
      "gotchas.md § Fastify / rate limiting"
    );
    expect(formatGuardMissingHint({ requireHeaders: ["content-security-policy"] })).not.toContain(
      "Fastify / rate limiting"
    );
    expect(formatGuardMissingHint({ requireHeaders: ["content-security-policy"] })).toContain(
      "CSP"
    );
    expect(formatGuardMissingHint({ requireHeaders: ["access-control-allow-origin"] })).toContain(
      "CORS"
    );
    expect(formatGuardMissingHint({ requireHeaders: ["location"] })).toContain("edge");
  });
});

describe("deploy-services workflow verification wiring (#13108)", () => {
  it("verifies agent-api /api/gen/health alongside users-api and reservations-api", () => {
    const code = stripComments(DEPLOY_SERVICES_WORKFLOW);
    expect(code).toContain("https://api.mattbutlerengineering.com/health");
    expect(code).toContain("https://api.mattbutlerengineering.com/api/health");
    expect(code).toContain("https://api.mattbutlerengineering.com/api/gen/health");
  });
});

/** A workflow with whole-line `#` comments removed. */
const stripComments = (yml) =>
  yml
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

/** Every workflow file, as { file, name, source }. */
function allWorkflows() {
  const dir = resolve(ROOT, ".github/workflows");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .map((file) => {
      const source = readFileSync(resolve(dir, file), "utf8");
      return { file, name: source.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "", source };
    });
}

/**
 * Workflows that deploy to production.
 *
 * "Deploys" = shells out to one of the three deploy tools this repo uses.
 * "To production" = triggers on a push to `main`; `preview-deploy.yml` runs
 * the same wrangler command but only on `pull_request`, and probing the
 * production host after a PR preview would assert nothing about the preview.
 */
const DEPLOY_COMMAND =
  /wrangler.*deploy|doctl apps create-deployment|pulumi up|uses: pulumi\/actions/;

/**
 * Whether a workflow triggers on `main`.
 *
 * Deliberately not `/branches:\s*\[\s*main\s*\]/`. That matches only the
 * exact inline single-entry form every workflow happens to use today, so
 * `branches: [main, staging]` or the block form
 *
 *     branches:
 *       - main
 *
 * would read as "not a production workflow" and the workflow would drop out
 * of the coverage check silently. The dangerous direction for a guard is
 * always the narrowing one: fewer workflows checked, never more, and a
 * falsely-excluded workflow looks exactly like a correctly-excluded one.
 */
function triggersOnMain(code) {
  for (const match of code.matchAll(/branches:\s*(.*(?:\n\s+-\s*.+)*)/g)) {
    if (/\bmain\b/.test(match[1])) return true;
  }
  return false;
}

function productionDeployWorkflows() {
  return allWorkflows().filter(({ source }) => {
    const code = stripComments(source);
    return DEPLOY_COMMAND.test(code) && triggersOnMain(code);
  });
}

describe("post-deploy-check workflow wiring", () => {
  it("runs the invariant probe", () => {
    // Same class as the rialto-web spec-list guard: a checked-in probe that no
    // workflow invokes pins nothing. Comments are stripped first -- an
    // indexOf over the raw text would stay green if the real invocation were
    // deleted while a comment still named the script by path.
    expect(stripComments(POST_DEPLOY_WORKFLOW)).toContain(
      "node scripts/check-api-surface-invariants.mjs"
    );
  });

  it("passes no --base, so each probe's own origin governs", () => {
    // resolveBase() lets --base override every probe's pinned origin. In CI
    // that sent public-venue-lookup:reachable-through-edge to the DO origin
    // instead of the apex, so the gate measured the DO half twice and the
    // Cloudflare edge never. Probes without an origin fall back to
    // DEFAULT_BASE (the DO origin), which is what --base used to supply.
    const code = stripComments(POST_DEPLOY_WORKFLOW);
    const start = code.indexOf("node scripts/check-api-surface-invariants.mjs");
    expect(start).toBeGreaterThanOrEqual(0);
    const invocation = code.slice(start, code.indexOf("\n      - name:", start));
    expect(invocation).not.toMatch(/--base\b/);
  });

  it("probes after every workflow that deploys to production", () => {
    // The gap this closes: "Pulumi Deploy" owns the DO App Platform ingress
    // rules, and ingress is the one layer whose breakage is invisible to
    // every service-level check -- the route is registered, its tests pass,
    // the service is healthy, and the deployed host still answers 404. It
    // was absent from this list, so the single deploy that can introduce
    // that defect was the single deploy that never got probed.
    const listed = stripComments(POST_DEPLOY_WORKFLOW).match(/workflows:\s*\[([^\]]*)\]/)?.[1];
    expect(listed, "post-deploy-check has no workflow_run trigger list").toBeDefined();

    const deployers = productionDeployWorkflows();
    expect(deployers.length).toBeGreaterThan(0);

    const unprobed = deployers.filter(({ name }) => !listed.includes(`"${name}"`));
    expect(unprobed.map((w) => `${w.file} (${w.name})`)).toEqual([]);
  });

  it("recognises every branch-list form, so a workflow cannot drop out silently", () => {
    // Each of these is a production deploy trigger; a guard that only reads
    // the first would quietly stop covering a workflow the day someone
    // reformatted its trigger block.
    expect(triggersOnMain("  push:\n    branches: [main]")).toBe(true);
    expect(triggersOnMain("  push:\n    branches: [main, staging]")).toBe(true);
    expect(triggersOnMain('  push:\n    branches: ["main"]')).toBe(true);
    expect(triggersOnMain("  push:\n    branches:\n      - main")).toBe(true);
    expect(triggersOnMain("  push:\n    branches:\n      - release\n      - main")).toBe(true);
    expect(triggersOnMain("  push:\n    branches: [develop]")).toBe(false);
    expect(triggersOnMain("  pull_request:\n    types: [opened]")).toBe(false);
  });

  it("does not probe production after a PR preview deploy", () => {
    // Guards the discriminator above rather than the list: if
    // preview-deploy.yml ever starts matching, the test above would begin
    // demanding it be probed, which would be wrong.
    expect(productionDeployWorkflows().map((w) => w.file)).not.toContain("preview-deploy.yml");
  });
});

describe("runner exit codes", () => {
  // The exit code is what decides whether the workflow job can go red at all.
  // A runner that printed "guard-missing" and still exited 0 would be a gate
  // that never fires -- the exact failure class this script exists to catch,
  // one level up. These serve every probe in the real manifest from a local
  // fixture, so they cannot drift from it.
  const SCRIPT = resolve(ROOT, "scripts/check-api-surface-invariants.mjs");

  /** @param {(probe: object) => boolean} withHeaders */
  async function serve(withHeaders) {
    // Probes run sequentially in manifest order; track calls per method+path so
    // probes that share GET / with distinct host origins (eat-sheet apex HTML
    // vs www redirect) each receive their own fixture response under --base.
    const seen = new Map();
    const server = createServer((req, res) => {
      const path = new URL(req.url, "http://x").pathname;
      // Compare pathnames on both sides: a probe's `path` may carry a query
      // string (the unsubscribe probe needs a token to reach its handler), and
      // production routes on the pathname alone.
      const matches = ALL_PROBES.filter(
        (p) => new URL(p.path, "http://x").pathname === path && p.method === req.method
      );
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const origin = req.headers.origin;
        const key = `${req.method} ${path}`;
        const matchIndex = seen.get(key) ?? 0;
        seen.set(key, matchIndex + 1);
        // Probes can share a path+method for three reasons: they split on the
        // request body (venue-create's invalid vs valid body), on the request
        // Origin header (CORS preflights), or on the target host origin
        // (reachability pair and eat-sheet host routes).
        const probe =
          matches.length > 1
            ? req.method === "GET" && (path === "/" || path.startsWith("/public/v1/venues/"))
              ? matches[matchIndex % matches.length]
              : matches.find((p) => {
                  if (req.method === "OPTIONS") return p.headers?.Origin === origin;
                  if (path === "/api/v1/venues" && req.method === "POST") {
                    return body.includes("ianaTimezone")
                      ? p.name === "venue-create:auth-stage"
                      : p.name === "venue-create:validation-stage";
                  }
                  return false;
                })
            : matches[0];
        if (!probe) return res.writeHead(404).end();
        if (withHeaders(probe)) {
          for (const h of probe.requireHeaders ?? []) {
            if (h === "content-security-policy") {
              res.setHeader(
                h,
                `default-src 'self'; connect-src 'self' ${(probe.expectCspConnectSrc ?? []).join(" ")}`
              );
            } else if (probe.expectHeaderValues?.[h]) {
              res.setHeader(h, probe.expectHeaderValues[h]);
            } else {
              res.setHeader(h, "100");
            }
          }
        }
        // A probe that discriminates on the body needs a body that satisfies
        // it, or "every invariant holds" could never be represented here.
        res.writeHead(probe.expectStatus).end(probe.expectBodyIncludes ?? "{}");
      });
    });
    await new Promise((r) => server.listen(0, r));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  }

  /** @returns {Promise<{code: number, stderr: string}>} */
  function run(base) {
    return new Promise((resolve_) => {
      const child = spawn(process.execPath, [SCRIPT, "--base", base], { stdio: "pipe" });
      let stderr = "";
      child.stderr.on("data", (c) => (stderr += c));
      child.on("close", (code) => resolve_({ code, stderr }));
    });
  }

  it("exits 0 when every invariant holds", async () => {
    const { server, base } = await serve(() => true);
    try {
      expect((await run(base)).code).toBe(0);
    } finally {
      server.close();
    }
  });

  it("exits non-zero when a guard is missing, naming it as a guard and not an outage", async () => {
    const target = API_SURFACE_PROBES[0];
    const { server, base } = await serve((p) => p.name !== target.name);
    try {
      const { code, stderr } = await run(base);
      expect(code).not.toBe(0);
      expect(stderr).toContain("guard-missing");
      expect(stderr).toContain(target.name);
      // The status was correct, so this must never be reported as the service
      // being down -- the two call for opposite responses.
      expect(stderr).not.toContain("unreachable");
    } finally {
      server.close();
    }
  });
});

describe("isRetryable", () => {
  it("retries only the state that can be a transient deploy artifact", () => {
    expect(isRetryable("unreachable")).toBe(true);
  });

  it("never retries a state that is a deterministic property of the running config", () => {
    // Retrying these could only mask a real regression — the asymmetry with
    // `unreachable` is deliberate, not an oversight.
    expect(isRetryable("guard-missing")).toBe(false);
    expect(isRetryable("status-mismatch")).toBe(false);
    // Which service owns a path is decided by ingress and edge config, not by
    // how warm a container is. Retrying it could only mask the regression.
    expect(isRetryable("wrong-service")).toBe(false);
  });

  it("does not retry a passing probe", () => {
    expect(isRetryable("ok")).toBe(false);
  });

  it("covers every declared state", () => {
    for (const state of PROBE_STATES) {
      expect(typeof isRetryable(state)).toBe("boolean");
    }
  });
});
