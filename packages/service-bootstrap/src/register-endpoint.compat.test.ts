/**
 * Backward-compatibility pin for `registerEndpoint` (#9657 slice 2).
 *
 * Registers every typed endpoint definition `@mbe/types` exports (every
 * `*Endpoints` set) and deep-compares the options handed to `fastify.route`
 * against `__fixtures__/register-endpoint.compat.golden.json`, captured from
 * the adapter BEFORE headers / config support was added. A definition that
 * declares no `headers` and a call that passes no `config` must produce the
 * same route options.
 *
 * When a definition is added or changed on purpose, regenerate the golden:
 * `UPDATE_REGISTER_ENDPOINT_GOLDEN=1 pnpm exec vitest run src/register-endpoint.compat.test.ts`
 * and review its diff — every changed line is a changed route.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { FastifyInstance, RouteOptions } from "fastify";
import * as types from "@mbe/types";
import type { AnyEndpointDefinition } from "@mbe/types";
import { registerEndpoint } from "./register-endpoint.js";

const GOLDEN = new URL("./__fixtures__/register-endpoint.compat.golden.json", import.meta.url);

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

/** Route options as plain data; functions become a marker (identity is checked below). */
const asData = (route: RouteOptions): unknown =>
  JSON.parse(
    JSON.stringify(route, (_key, value: unknown) =>
      typeof value === "function" ? "[Function]" : value
    )
  );

describe("registerEndpoint backward compatibility", () => {
  it("covers every exported endpoint set", () => {
    expect(endpointSets().length).toBeGreaterThanOrEqual(8);
  });

  it("produces the same route options for every existing definition as the pre-headers adapter", () => {
    const actual = Object.fromEntries(
      endpointSets().flatMap(([setName, set]) =>
        Object.entries(set).map(([key, def]) => [`${setName}.${key}`, asData(capture(def))])
      )
    );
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
        expect(route.schema).not.toHaveProperty("headers");
      }
    }
  });
});
