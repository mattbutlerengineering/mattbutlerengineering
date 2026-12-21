import { describe, expect, it } from "vitest";
import { createServiceApp } from "../create-service-app.js";
import { compileDeferredSchemas, withSharedSchemaCompilers } from "../testing.js";

type RouteSchemaDef = {
  schema: unknown;
  method?: string;
  url?: string;
  httpPart?: string;
};
type ValidateFn = ((data: unknown) => boolean) & { errors?: unknown };

/**
 * Pulls the factories out of the Fastify server options the helper returns,
 * which is the same object Fastify's schemaController reads.
 */
function compilers() {
  const controller = withSharedSchemaCompilers().schemaController as {
    compilersFactory: {
      buildValidator: (externalSchemas: unknown, opts: unknown) => (def: RouteSchemaDef) => unknown;
      buildSerializer: (
        externalSchemas: unknown,
        opts: unknown
      ) => (def: { schema: unknown; httpStatus?: string }) => (data: unknown) => string;
    };
  };
  return controller.compilersFactory;
}

const BODY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { partySize: { type: "integer", minimum: 1 } },
  required: ["partySize"],
} as const;

describe("withSharedSchemaCompilers", () => {
  it("reuses one compiled validator for the same route schema across apps", () => {
    const { buildValidator } = compilers();
    // Two factory calls stand in for two buildApp() instances in one worker.
    const buildFirstApp = buildValidator({}, { customOptions: {} });
    const buildSecondApp = buildValidator({}, { customOptions: {} });

    const first = buildFirstApp({
      // A fresh object each time, as Fastify hands the compiler on every
      // buildApp(): Ajv's own cache is keyed on object identity, so only a
      // content-keyed memo hits here.
      schema: structuredClone(BODY_SCHEMA),
      method: "POST",
      url: "/api/v1/holds",
      httpPart: "body",
    });
    const second = buildSecondApp({
      schema: structuredClone(BODY_SCHEMA),
      method: "POST",
      url: "/api/v1/holds",
      httpPart: "body",
    });

    expect(second).toBe(first);
  });

  it("still accepts valid bodies and rejects invalid ones", () => {
    const { buildValidator } = compilers();
    const validate = buildValidator(
      {},
      { customOptions: {} }
    )({
      schema: structuredClone(BODY_SCHEMA),
      method: "POST",
      url: "/api/v1/holds",
      httpPart: "body",
    }) as ValidateFn;

    expect(validate({ partySize: 2 })).toBe(true);
    expect(validate({ partySize: 0 })).toBe(false);
    expect(validate({})).toBe(false);

    // Fastify's Ajv defaults strip unknown keys rather than rejecting them
    // (`removeAdditional`), so the assertion is that the key is gone.
    const body: Record<string, unknown> = { partySize: 2, nope: true };
    expect(validate(body)).toBe(true);
    expect(body).toEqual({ partySize: 2 });
  });

  it("compiles a different validator for a different schema", () => {
    const { buildValidator } = compilers();
    const build = buildValidator({}, { customOptions: {} });

    const forParty = build({
      schema: structuredClone(BODY_SCHEMA),
      method: "POST",
      url: "/api/v1/holds",
      httpPart: "body",
    }) as ValidateFn;
    const forName = build({
      schema: {
        type: "object",
        additionalProperties: false,
        properties: { name: { type: "string" } },
        required: ["name"],
      },
      method: "POST",
      url: "/api/v1/holds",
      httpPart: "body",
    }) as ValidateFn;

    expect(forName).not.toBe(forParty);
    expect(forParty({ partySize: 2 })).toBe(true);
    expect(forParty({ name: "x" })).toBe(false);
    expect(forName({ name: "x" })).toBe(true);
    expect(forName({ partySize: 2 })).toBe(false);
  });

  it("reuses one compiled validator after a shared schema's `type` union is reordered", () => {
    const { buildValidator, buildSerializer } = compilers();
    // fast-json-stringify reorders a multi-type `type` union IN PLACE while
    // building a serialiser (`schema.type.sort(...)`, index.js:859), and the
    // external schemas Fastify hands over are the module-level objects every
    // buildApp() registers — so the SAME registered schema serialises as
    // ["null","string"] on one build and ["string","null"] on the next.
    // Keying the scope on the raw serialisation therefore invalidates every
    // entry for that scope on the next buildApp(), and all ~600 route schemas
    // recompile (measured: app.ready() 1.4s instead of 70ms).
    const before = { Table: { $id: "Table", properties: { name: { type: ["null", "string"] } } } };
    const after = { Table: { $id: "Table", properties: { name: { type: ["string", "null"] } } } };

    const first = buildValidator(before, { customOptions: {} })({
      schema: structuredClone(BODY_SCHEMA),
      httpPart: "body",
    });
    const second = buildValidator(after, { customOptions: {} })({
      schema: structuredClone(BODY_SCHEMA),
      httpPart: "body",
    });
    expect(second).toBe(first);

    const firstSerializer = buildSerializer(before, {})({ schema: structuredClone(BODY_SCHEMA) });
    const secondSerializer = buildSerializer(after, {})({ schema: structuredClone(BODY_SCHEMA) });
    expect(secondSerializer).toBe(firstSerializer);
  });

  it("still keeps validators separate when the external schemas really differ", () => {
    const { buildValidator } = compilers();
    const withName = buildValidator(
      { Table: { $id: "Table", properties: { name: { type: "string" } } } },
      { customOptions: {} }
    )({ schema: structuredClone(BODY_SCHEMA), httpPart: "body" });
    const withLabel = buildValidator(
      { Table: { $id: "Table", properties: { label: { type: "string" } } } },
      { customOptions: {} }
    )({ schema: structuredClone(BODY_SCHEMA), httpPart: "body" });

    expect(withLabel).not.toBe(withName);
  });

  it("keeps validators separate per external-schema scope", () => {
    const { buildValidator } = compilers();
    const plain = buildValidator(
      {},
      { customOptions: {} }
    )({
      schema: structuredClone(BODY_SCHEMA),
      httpPart: "body",
    });
    const coerced = buildValidator(
      {},
      { customOptions: { coerceTypes: true } }
    )({
      schema: structuredClone(BODY_SCHEMA),
      httpPart: "body",
    });

    expect(coerced).not.toBe(plain);
  });

  it("reports a failed validation's details on the function Fastify holds", () => {
    const { buildValidator } = compilers();
    const validate = buildValidator(
      {},
      { customOptions: {} }
    )({ schema: structuredClone(BODY_SCHEMA), httpPart: "body" }) as ValidateFn;

    // Fastify reads `validate.errors` right after a `false` (Ajv's convention).
    expect(validate({ partySize: 0 })).toBe(false);
    expect(validate.errors).toEqual([
      expect.objectContaining({ keyword: "minimum", instancePath: "/partySize" }),
    ]);

    // A later valid call clears them, as the compiled Ajv function does.
    expect(validate({ partySize: 2 })).toBe(true);
    expect(validate.errors).toBeNull();
  });

  it("coerces a root-level body in place, as the compiled Ajv function does under Fastify", () => {
    const { buildValidator } = compilers();
    const validate = buildValidator(
      {},
      { customOptions: { coerceTypes: true } }
    )({ schema: { type: "integer" }, httpPart: "body" }) as ValidateFn & {
      schemaEnv?: unknown;
      (data: unknown, ctx: { parentData: unknown; parentDataProperty: string }): unknown;
    };

    // Fastify passes the parent only to a validator that carries Ajv's `schemaEnv`
    // (lib/validation.js); without both, a root scalar is validated but never replaced.
    expect(validate.schemaEnv).toBeTruthy();
    const request = { body: "5" as unknown };
    expect(validate(request.body, { parentData: request, parentDataProperty: "body" })).toBe(true);
    expect(request.body).toBe(5);
  });

  it("serializes through the deferred serializer exactly as the compiled one would", () => {
    const { buildSerializer } = compilers();
    const serialize = buildSerializer({}, {})({ schema: structuredClone(BODY_SCHEMA) });

    // fast-json-stringify drops keys the schema does not declare.
    expect(serialize({ partySize: 2, secret: "x" })).toBe('{"partySize":2}');
  });

  it("threads schemaController through createServiceApp without losing validation", async () => {
    const app = await createServiceApp(
      {
        swagger: {
          title: "Test",
          description: "Test",
          serverUrl: "http://localhost:3000",
        },
      },
      withSharedSchemaCompilers({ logger: false })
    );
    app.post("/items", { schema: { body: structuredClone(BODY_SCHEMA) } }, async (req) => req.body);
    await app.ready();

    const valid = await app.inject({ method: "POST", url: "/items", payload: { partySize: 2 } });
    const invalid = await app.inject({ method: "POST", url: "/items", payload: { partySize: 0 } });
    await app.close();

    expect(valid.statusCode).toBe(200);
    expect(invalid.statusCode).toBe(400);
  });

  // Declared last: it leaves a broken schema in this worker's deferred list.
  it("defers a broken schema to first use, and compileDeferredSchemas names its route", () => {
    const { buildValidator } = compilers();
    const broken = {
      schema: { type: "object", properties: { partySize: { type: "not-a-json-type" } } },
      method: "POST",
      url: "/api/v1/broken-for-this-test",
      httpPart: "body",
    };

    // Building does not compile, so it does not throw...
    const validate = buildValidator({}, { customOptions: {} })(broken) as ValidateFn;
    // ...the first request to the route does...
    expect(() => validate({ partySize: 2 })).toThrow(/schema is invalid/);
    // ...and so does the one place that forces every deferred compile.
    expect(() => compileDeferredSchemas()).toThrow(
      /Failed building the schema for POST \/api\/v1\/broken-for-this-test \(body\)/
    );
  });
});
