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

  it("terminates on a self-referential schema", () => {
    interface Node {
      child?: Node;
    }
    const node: z.ZodType<Node> = z.lazy(() => z.object({ child: node.optional() }));

    expect(findDroppedRefinements(node)).toEqual([]);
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
 * drops, recorded so only a NEW one fails. Each reason says what enforces the
 * check today: `handler re-parses` means the route calls `<Schema>.safeParse`
 * itself, so the rule still runs; `unenforced` means nothing does.
 */
const RATCHET: Record<string, string> = {
  "availabilityConfigEndpoints.walkRequest.query": "unenforced (AvailabilityWalkQuerySchema.time)",
  "availabilityConfigEndpoints.putConfigV2.body": "unenforced (v2 partyRange / durationRules)",
  "availabilityConfigEndpoints.previewAvailabilityV2.body":
    "unenforced (v2 partyRange / durationRules)",
  "availabilityConfigEndpoints.closureImpactV2.body": "unenforced (v2 partyRange / durationRules)",
  "availabilityConfigEndpoints.createClosureV2.body": "unenforced (v2 partyRange / durationRules)",
  "availabilityConfigEndpoints.createClosuresV2.body": "unenforced (v2 partyRange / durationRules)",
  "availabilityConfigEndpoints.reopenClosureV2.body": "unenforced (v2 partyRange / durationRules)",
  "holidayDecisionEndpoints.list.query": "unenforced (HolidayDecisionsQuerySchema)",
  "tableCombinationEndpoints.create.body": "handler re-parses CreateTableCombinationRequestSchema",
  "tableCombinationEndpoints.update.body": "handler re-parses UpdateTableCombinationRequestSchema",
};

describe("endpoint request schemas carry no silently dropped refinement", () => {
  const schemas = endpointRequestSchemas();

  it("enumerates the endpoint definitions", () => {
    expect(schemas.length).toBeGreaterThan(100);
  });

  it("has no unratcheted dropped refinement", () => {
    const offenders = schemas
      .map(({ key, schema }) => ({ key, paths: findDroppedRefinements(schema) }))
      .filter(({ key, paths }) => paths.length > 0 && !(key in RATCHET))
      .map(({ key, paths }) => `${key}: ${paths.join(", ")}`);

    expect(offenders).toEqual([]);
  });

  it("ratchets no schema that is already clean", () => {
    const stale = Object.keys(RATCHET).filter((key) => {
      const entry = schemas.find((candidate) => candidate.key === key);
      return !entry || findDroppedRefinements(entry.schema).length === 0;
    });

    expect(stale).toEqual([]);
  });
});
