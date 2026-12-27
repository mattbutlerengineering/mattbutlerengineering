import { describe, expect, it } from "vitest";
import { z } from "zod";
import { findDroppedRefinements } from "./dropped-refinements.js";
import * as types from "../index.js";

describe("findDroppedRefinements", () => {
  it("reports a field-level .refine() that the derived JSON Schema drops", () => {
    // #14000's shape: guestPhone's format check added to the public
    // hold-confirm body. Fastify validates that route against the derived
    // JSON Schema, which keeps maxLength and drops the predicate entirely.
    const schema = z.object({
      guestEmail: z.email().max(255).optional(),
      guestPhone: z
        .string()
        .max(40)
        .refine((value) => /^[+0-9 ()-]{7,}$/.test(value), "Invalid phone number")
        .optional(),
    });

    expect(findDroppedRefinements(schema)).toEqual(["guestPhone"]);
    const derived = z.toJSONSchema(schema, { target: "draft-07", unrepresentable: "any" });
    expect(JSON.stringify(derived.properties?.guestPhone)).not.toContain("Invalid phone number");
  });

  it("reports an object-level .refine() as <root>", () => {
    const schema = z
      .object({ windowStartMin: z.number(), windowEndMin: z.number() })
      .refine((data) => data.windowStartMin < data.windowEndMin, "Window must not invert");

    expect(findDroppedRefinements(schema)).toEqual(["<root>"]);
  });

  it("reports a check nested inside a tuple, catchall or lazy wrapper", () => {
    const refined = z.string().refine(() => true);

    expect(findDroppedRefinements(z.object({ pair: z.tuple([z.number(), refined]) }))).toEqual([
      "pair",
    ]);
    expect(findDroppedRefinements(z.object({ rest: z.tuple([z.number()], refined) }))).toEqual([
      "rest",
    ]);
    expect(findDroppedRefinements(z.object({ extras: z.string() }).catchall(refined))).toEqual([
      "<root>",
    ]);
    expect(
      findDroppedRefinements(z.object({ node: z.lazy(() => z.object({ at: refined })) }))
    ).toEqual(["node.at"]);
  });

  it("reports one reused schema instance at every path that holds it", () => {
    const minutes = z.number().refine((value) => value % 15 === 0, "must be a quarter hour");

    expect(findDroppedRefinements(z.object({ from: minutes, until: minutes }))).toEqual([
      "from",
      "until",
    ]);
  });

  it("reports a z.custom(), whose predicate is the schema itself", () => {
    expect(findDroppedRefinements(z.object({ token: z.custom(() => true) }))).toEqual(["token"]);
  });

  it("reports a check nested inside an array, optional or union wrapper", () => {
    expect(
      findDroppedRefinements(z.object({ slots: z.array(z.string().refine(() => true)) }))
    ).toEqual(["slots"]);
    expect(
      findDroppedRefinements(
        z.object({
          at: z
            .string()
            .refine(() => true)
            .optional(),
        })
      )
    ).toEqual(["at"]);
    expect(
      findDroppedRefinements(z.object({ id: z.union([z.string().refine(() => true), z.number()]) }))
    ).toEqual(["id"]);
  });

  it("reports nothing for constraints JSON Schema can express", () => {
    const schema = z.object({
      guestEmail: z.email().max(255),
      partySize: z.number().int().min(1).max(100),
      date: z.iso.date(),
      status: z.enum(["held", "confirmed"]),
      notes: z.string().max(500).optional(),
    });

    expect(findDroppedRefinements(schema)).toEqual([]);
  });

  it("terminates on a self-referential schema, and still sees its check", () => {
    interface Node {
      label: string;
      child?: Node;
    }
    const node: z.ZodType<Node> = z.lazy(() =>
      z.object({ label: z.string().refine(() => true), child: node.optional() })
    );

    expect(findDroppedRefinements(node)).toEqual(["label"]);
  });

  it("reports nothing for a non-schema value", () => {
    expect(findDroppedRefinements(undefined)).toEqual([]);
    expect(findDroppedRefinements({ guestPhone: "x" })).toEqual([]);
  });
});

/**
 * Every endpoint definition's request schemas. `registerEndpoint`
 * (`@mbe/service-bootstrap`) builds its Fastify schema from
 * `toRequestJsonSchema(def.params / query / body / headers)` and never
 * re-parses with Zod, so a custom check on one of them has nothing left to
 * enforce it once the conversion drops it.
 *
 * Route files that attach a `toRequestJsonSchema` export by hand are not
 * covered here: naming them needs the source text, and this package carries no
 * node types.
 */
const HTTP_METHODS = new Set(["GET", "POST", "PATCH", "PUT", "DELETE"]);
const REQUEST_PARTS = ["params", "query", "body", "headers"] as const;

function endpointRequestSchemas(): { key: string; schema: unknown }[] {
  const collected: { key: string; schema: unknown }[] = [];

  for (const [exportName, value] of Object.entries(types)) {
    if (typeof value !== "object" || value === null) continue;
    for (const [endpointName, endpoint] of Object.entries(value)) {
      if (typeof endpoint !== "object" || endpoint === null) continue;
      const { method, path } = endpoint as { method?: unknown; path?: unknown };
      if (typeof method !== "string" || !HTTP_METHODS.has(method) || typeof path !== "string") {
        continue;
      }
      for (const part of REQUEST_PARTS) {
        const schema = (endpoint as Record<string, unknown>)[part];
        if (schema) collected.push({ key: `${exportName}.${endpointName}.${part}`, schema });
      }
    }
  }

  return collected;
}

/**
 * Endpoint request schemas whose custom checks the derived JSON Schema already
 * drops, recorded per property path so only a NEW one fails — a fresh check on
 * a schema already listed here changes its paths and still fails.
 *
 * Each reason says what enforces the check today. `handler re-parses` means the
 * route calls `<Schema>.parse(request.body)` or `.safeParse` itself, so the
 * rule still runs; `handler re-checks` means the route calls the same predicate
 * by hand; `unenforced` means nothing does and the rule is dead (#14000).
 */
const RATCHET: Record<string, { paths: string[]; reason: string }> = {
  "availabilityConfigEndpoints.walkRequest.query": {
    paths: ["time"],
    reason: "unenforced — WalkQuerySchema.time, no handler-side check",
  },
  "availabilityConfigEndpoints.putConfigV2.body": {
    paths: [
      "changes.upsert.weeklyScheduleServices.rules.partyRange",
      "changes.upsert.weeklyScheduleServices.rules.durationRules",
      "changes.upsert.dateExceptions.services.services.rules.partyRange",
      "changes.upsert.dateExceptions.services.services.rules.durationRules",
    ],
    reason: "handler re-parses PutAvailabilityConfigV2BodySchema (availability-config.ts:221)",
  },
  "availabilityConfigEndpoints.previewAvailabilityV2.body": {
    paths: [
      "draft.changes.upsert.weeklyScheduleServices.rules.partyRange",
      "draft.changes.upsert.weeklyScheduleServices.rules.durationRules",
      "draft.changes.upsert.dateExceptions.services.services.rules.partyRange",
      "draft.changes.upsert.dateExceptions.services.services.rules.durationRules",
    ],
    reason: "handler re-parses PreviewAvailabilityV2BodySchema (availability-config.ts:251)",
  },
  "availabilityConfigEndpoints.closureImpactV2.body": {
    paths: [
      "target.exception.services.services.rules.partyRange",
      "target.exception.services.services.rules.durationRules",
      "alongside.upsertExceptions.services.services.rules.partyRange",
      "alongside.upsertExceptions.services.services.rules.durationRules",
      "alongside.replaces.exception.services.services.rules.partyRange",
      "alongside.replaces.exception.services.services.rules.durationRules",
    ],
    reason: "handler re-parses ClosureImpactV2BodySchema (availability-config.ts:276)",
  },
  "availabilityConfigEndpoints.createClosureV2.body": {
    paths: [
      "target.exception.services.services.rules.partyRange",
      "target.exception.services.services.rules.durationRules",
      "alongside.upsertExceptions.services.services.rules.partyRange",
      "alongside.upsertExceptions.services.services.rules.durationRules",
      "alongside.replaces.exception.services.services.rules.partyRange",
      "alongside.replaces.exception.services.services.rules.durationRules",
    ],
    reason: "handler re-parses CreateClosureV2BodySchema (closures.ts:156)",
  },
  "availabilityConfigEndpoints.createClosuresV2.body": {
    paths: [
      "items.target.exception.services.services.rules.partyRange",
      "items.target.exception.services.services.rules.durationRules",
    ],
    reason: "handler re-parses CreateClosuresV2BodySchema (closures.ts:190)",
  },
  "availabilityConfigEndpoints.reopenClosureV2.body": {
    paths: [
      "seen.exception.services.services.rules.partyRange",
      "seen.exception.services.services.rules.durationRules",
    ],
    reason: "handler re-parses ReopenClosureV2BodySchema (closures.ts:224)",
  },
  "holidayDecisionEndpoints.list.query": {
    paths: ["<root>"],
    reason: "handler re-checks isHolidayDecisionsRange(request.query) (holiday-decisions.ts:38)",
  },
  "tableCombinationEndpoints.create.body": {
    paths: ["<root>"],
    reason: "handler re-parses CreateTableCombinationRequestSchema (table-combinations.ts:69)",
  },
  "tableCombinationEndpoints.update.body": {
    paths: ["<root>"],
    reason: "handler re-parses UpdateTableCombinationRequestSchema (table-combinations.ts:83)",
  },
};

describe("endpoint request schemas carry no silently dropped refinement", () => {
  const schemas = endpointRequestSchemas();

  it("enumerates the endpoint definitions", () => {
    expect(schemas.length).toBeGreaterThan(100);
  });

  it("has no dropped refinement beyond the ratcheted paths", () => {
    const offenders = schemas
      .map(({ key, schema }) => ({ key, paths: findDroppedRefinements(schema) }))
      .filter(({ key, paths }) => {
        const ratcheted = RATCHET[key]?.paths ?? [];
        return paths.some((path) => !ratcheted.includes(path));
      })
      .map(({ key, paths }) => `${key}: ${paths.join(", ")}`);

    expect(offenders).toEqual([]);
  });

  it("ratchets no path that is already clean", () => {
    const stale = Object.entries(RATCHET).flatMap(([key, { paths }]) => {
      const entry = schemas.find((candidate) => candidate.key === key);
      if (!entry) return [`${key}: no such endpoint request schema`];
      const found = findDroppedRefinements(entry.schema);
      return paths.filter((path) => !found.includes(path)).map((path) => `${key}: ${path}`);
    });

    expect(stale).toEqual([]);
  });
});
