/**
 * Backward-compatibility pin for `registerEndpoint` (#9657 slice 2).
 *
 * Registers every typed endpoint definition `@mbe/types` exports (every
 * `*Endpoints` set) and compares a per-route summary of the options handed to
 * `fastify.route` against `__fixtures__/register-endpoint.compat.golden.json`.
 * That golden was derived from the route options the adapter produced BEFORE
 * headers / config support was added, so a match proves the change was a
 * no-op for every existing definition.
 *
 * Per route the summary keeps method and url, the sorted property names of
 * each request schema part, whether `config` and `schema.headers` are absent,
 * and sha256 hashes (stable key order) of the request parts and of the
 * response schema map — readable in review, exact in what it pins.
 *
 * When a definition is added or changed on purpose, regenerate the golden:
 * `UPDATE_REGISTER_ENDPOINT_GOLDEN=1 pnpm exec vitest run src/register-endpoint.compat.test.ts`
 * and review its diff — every changed entry is a changed route.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { FastifyInstance, RouteOptions } from "fastify";
import * as types from "@mbe/types";
import type { AnyEndpointDefinition } from "@mbe/types";
import { registerEndpoint } from "./register-endpoint.js";

const GOLDEN = new URL("./__fixtures__/register-endpoint.compat.golden.json", import.meta.url);
const REQUEST_PARTS = ["params", "querystring", "body", "headers"] as const;

const handler = async () => undefined as never;
const preHandler = async () => undefined;

function endpointSets(): [string, Record<string, AnyEndpointDefinition>][] {
  return Object.entries(types)
    .filter(([name]) => name.endsWith("Endpoints"))
    .map(([name, set]) => [name, set as Record<string, AnyEndpointDefinition>]);
}

/** A stand-in Fastify that records `route()` options instead of compiling them. */
function capture(def: AnyEndpointDefinition): RouteOptions {
  const routes: RouteOptions[] = [];
  const fake = { prefix: "", route: (opts: RouteOptions) => routes.push(opts) };
  registerEndpoint(fake as unknown as FastifyInstance, def, {
    docs: { summary: "S", operationId: "op", tags: ["T"] },
    preHandler,
    handler,
  });
  const [route] = routes;
  if (!route) throw new Error(`${def.method} ${def.path}: nothing registered`);
  return route;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Route options as plain JSON; functions become a marker (identity is checked below). */
const asData = (route: RouteOptions): Record<string, Json> =>
  JSON.parse(
    JSON.stringify(route, (_key, value: unknown) =>
      typeof value === "function" ? "[Function]" : value
    )
  );

function stableStringify(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key] as Json)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (value: Json): string =>
  createHash("sha256").update(stableStringify(value)).digest("hex");

/** The reviewable fingerprint of one route's options. */
function summarize(route: Record<string, Json>) {
  const schema = (route.schema ?? {}) as Record<string, Json>;
  const present = REQUEST_PARTS.filter((part) => schema[part] !== undefined);
  const propertyNames = (part: (typeof REQUEST_PARTS)[number]) => {
    const properties = (schema[part] as { properties?: Record<string, Json> }).properties ?? {};
    return Object.keys(properties).sort();
  };
  return {
    method: route.method,
    url: route.url,
    request: Object.fromEntries(present.map((part) => [part, propertyNames(part)])),
    configAbsent: !("config" in route),
    schemaHeadersAbsent: !("headers" in schema),
    requestSha256: sha256(Object.fromEntries(present.map((part) => [part, schema[part] as Json]))),
    responseSha256: sha256(schema.response ?? null),
  };
}

function summarizeAll(): Record<string, ReturnType<typeof summarize>> {
  return Object.fromEntries(
    endpointSets().flatMap(([setName, set]) =>
      Object.entries(set).map(([key, def]) => [
        `${setName}.${key}`,
        summarize(asData(capture(def))),
      ])
    )
  );
}

describe("registerEndpoint backward compatibility", () => {
  it("covers every exported endpoint set", () => {
    expect(endpointSets().length).toBeGreaterThanOrEqual(8);
  });

  it("produces the same route options for every existing definition as the pre-headers adapter", () => {
    const actual = summarizeAll();
    if (process.env.UPDATE_REGISTER_ENDPOINT_GOLDEN === "1") {
      writeFileSync(GOLDEN, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const golden: unknown = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(actual).toEqual(golden);
  });

  it("passes the handler and preHandler through by identity and adds no config or headers", () => {
    for (const [, set] of endpointSets()) {
      for (const def of Object.values(set)) {
        const route = capture(def);
        expect(route.handler).toBe(handler);
        expect(route.preHandler).toBe(preHandler);
        expect(route).not.toHaveProperty("config");
        // A definition that declares `headers` (the holds endpoints) emits them.
        if (def.headers === undefined) expect(route.schema).not.toHaveProperty("headers");
      }
    }
  });
});
