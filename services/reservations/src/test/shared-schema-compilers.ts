import { createRequire } from "node:module";
import type { FastifyServerOptions } from "fastify";

/**
 * Test-only: lets every `buildApp()` in a vitest worker reuse compiled route
 * schemas instead of recompiling them.
 *
 * Profiling `buildApp()` + `app.ready()` — repeated by almost every test via
 * `beforeEach`, and ≈860 ms by 2026-11-28 as the route count grew to 144 —
 * put nearly all of the time in Fastify compiling the same route schemas
 * again for each fresh app: `fast-json-stringify` response serializers and
 * Ajv request validators. The schemas are identical for every app instance
 * in a worker, so both compilers are module-level here:
 *
 * - validators: one `@fastify/ajv-compiler` selector, which pools Ajv
 *   *instances* by external schemas + Ajv options, wrapped in a memo keyed by
 *   the route schema. The pool alone was not enough: `ValidatorCompiler`
 *   ends in `ajv.compile(schema)`, and Ajv's own cache is keyed on the schema
 *   object's identity, which Fastify hands over fresh on every `buildApp()`.
 *   So every route recompiled — 740 ms of each 800 ms `app.ready()` was Ajv
 *   (CPU profile, 144 routes, 2026-11-28);
 * - serializers: a memo keyed by external schemas, serializer options and the
 *   route schema, because the stock serializer selector has no pool.
 *
 * Behaviour is unchanged: the compiled functions are pure in their inputs,
 * and every app still gets its own routes, hooks, rate-limit store and
 * decorations. The one Fastify difference of passing a custom
 * `buildValidator` is that header schemas are no longer lower-cased before
 * compiling; the only header schemas in this service key on the already
 * lower-case `x-session-id`.
 *
 * Compilation is also deferred to first use (#10190). A vitest worker is one
 * test file, so the memo above never helped a file's FIRST `buildApp()`: every
 * file that builds the app compiled all ~600 route schemas to exercise one or
 * two routes, and that first build was most of the file's run time. Each
 * factory now hands Fastify a thin function that compiles its schema on the
 * first request that reaches it, then calls straight through. A request sees
 * exactly the validator and serializer it saw before.
 *
 * What moved is WHEN a broken schema is reported: no longer by `app.ready()`
 * in every file, but on the first request to that route. So that a schema no
 * test requests cannot rot unseen, `route-schemas-compile.test.ts` builds the
 * app once and forces every deferred compile with
 * {@link compileDeferredSchemas}. Keep that test.
 */

type RouteSchemaDef = {
  schema: unknown;
  method?: string;
  url?: string;
  httpPart?: string;
  httpStatus?: string;
  contentType?: string;
};
type Serializer = (data: unknown) => string;
type BuildSerializerFn = (def: RouteSchemaDef) => Serializer;
type SerializerFactory = (externalSchemas: unknown, opts: unknown) => BuildSerializerFn;
type Validator = unknown;
type BuildValidatorFn = (def: RouteSchemaDef) => Validator;
type ValidatorFactory = (externalSchemas: unknown, opts: unknown) => BuildValidatorFn;

const fastifyRequire = createRequire(createRequire(import.meta.url).resolve("fastify"));

const stockValidatorFactory = (fastifyRequire("@fastify/ajv-compiler") as () => ValidatorFactory)();
const stockSerializerFactory = (
  fastifyRequire("@fastify/fast-json-stringify-compiler") as () => SerializerFactory
)();

/**
 * Serialises the compiler scope (external schemas + compiler options) with
 * every `type` union in a stable order.
 *
 * `fast-json-stringify` reorders a multi-type `type` union **in place** while
 * building a serialiser: `buildMultiTypeSerializer` runs
 * `schema.type.sort(t1 => t1 === 'null' ? -1 : 1)` (index.js:859 at 6.3.0),
 * and `Array.prototype.sort` mutates the array it is called on. The
 * comparator takes one argument, so it is not a well-defined ordering and the
 * member order it leaves behind is not stable. (Ajv does not do this: its
 * only `type`-array write is `types.push("null")` under `nullable: true`,
 * which appends and never reorders.)
 *
 * The external schemas Fastify hands the compilers are the module-level JSON
 * Schema objects that `registerSchemas` and the route plugins register on
 * every `buildApp()`, so each build reorders a few more of those arrays, and
 * a registered schema that serialises as `{"type":["null","string"]}` on one
 * build serialises as `{"type":["string","null"]}` on the next. Keying the
 * scope on the raw serialisation therefore orphans every entry cached under
 * the previous spelling, and all ~600 route validators and serialisers
 * recompile. Measured over 10 sequential `buildApp()` calls in one worker,
 * `app.ready()` cost 1.4 s on a build whose scope had moved and 70 ms on one
 * whose scope held; 4 of the 10 moved.
 *
 * Why sorting the key is safe — and what it must not be extended to.
 * `type` member order is **not** semantically inert: under Fastify's default
 * `coerceTypes`, `["null","string"]` coerces `0` to `null` where
 * `["string","null"]` coerces it to `"0"`. What makes this sound is that the
 * sort touches only the cache key: the schema object handed to the stock
 * compiler is passed through untouched, so no compiled function changes. Two
 * scopes that collide under the sorted key are therefore the same
 * module-level schema set at two points in its own in-place reordering, and
 * sharing one compiled function across them pins the worker to the ordering
 * of its first build instead of recompiling against whichever spelling the
 * shared object happens to hold — the behaviour becomes deterministic rather
 * than drifting, which it was not before.
 *
 * For the same reason this must never be extended to the route-schema half of
 * the key, nor to `anyOf`/`oneOf` branch order or property order, where order
 * decides which branch serialises and in what order keys are emitted. Those
 * are left exactly as given, so two genuinely different schema sets still get
 * their own compilers.
 */
function scopeKey(externalSchemas: unknown, opts: unknown): string {
  return JSON.stringify([externalSchemas, opts], (key, value) =>
    key === "type" && Array.isArray(value) && value.every((member) => typeof member === "string")
      ? [...value].sort()
      : value
  );
}

const serializerCache = new Map<string, Serializer>();
const validatorCache = new Map<string, Validator>();

type CompiledValidator = ((data: unknown, ctx?: unknown) => unknown) & {
  errors?: unknown;
  schemaEnv?: unknown;
};

/** Every deferred compile created in this worker, with the route it serves. */
const deferredCompiles: { route: string; force: () => unknown }[] = [];

const routeLabel = (def: RouteSchemaDef, part: string | undefined): string =>
  `${def.method ?? "?"} ${def.url ?? "?"} (${part ?? "schema"})`;

/**
 * A validator that compiles on first call. Fastify reads a failed
 * validation's details from the function's own `errors` property (Ajv's
 * convention), so the compiled function's `errors` is copied across after
 * every call, and the data context Fastify passes is forwarded.
 */
function deferredValidator(route: string, compile: () => CompiledValidator): CompiledValidator {
  let compiled: CompiledValidator | undefined;
  const force = (): CompiledValidator => (compiled ??= compile());
  const validate: CompiledValidator = (data, ctx) => {
    const fn = force();
    const result = fn(data, ctx);
    validate.errors = fn.errors;
    return result;
  };
  // Fastify hands a validator the request as `parentData` only when it carries
  // Ajv's `schemaEnv`, and Ajv needs that parent to replace a root-level value
  // it coerced. Every function wrapped here is an Ajv one, so say so up front
  // rather than compiling to find out.
  validate.schemaEnv = true;
  deferredCompiles.push({ route, force });
  return validate;
}

function deferredSerializer(route: string, compile: () => Serializer): Serializer {
  let compiled: Serializer | undefined;
  const force = (): Serializer => (compiled ??= compile());
  deferredCompiles.push({ route, force });
  return (data) => force()(data);
}

/**
 * Compiles every route schema whose compile is still deferred in this worker
 * and returns how many deferred schemas exist. Throws, naming the route, on
 * the first schema that does not compile — what `app.ready()` reported before
 * compilation was deferred.
 */
export function compileDeferredSchemas(): number {
  for (const { route, force } of deferredCompiles) {
    try {
      force();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed building the schema for ${route}: ${reason}`, { cause: error });
    }
  }
  return deferredCompiles.length;
}

const memoizedValidatorFactory: ValidatorFactory = (externalSchemas, opts) => {
  const build = stockValidatorFactory(externalSchemas, opts);
  const scope = scopeKey(externalSchemas, opts);
  return (def) => {
    // `ValidatorCompiler.buildValidatorFunction` reads only `schema` — it
    // comments `method`, `url` and `httpPart` out — so the schema and the
    // Ajv scope are the whole cache key. `httpPart` rides along anyway,
    // because Fastify lower-cases header schemas and a future compiler could
    // branch on it.
    const key = `${scope}${JSON.stringify([def.schema, def.httpPart])}`;
    const hit = validatorCache.get(key);
    if (hit) return hit;
    const validator = deferredValidator(
      routeLabel(def, def.httpPart),
      () => build(def) as CompiledValidator
    );
    validatorCache.set(key, validator);
    return validator;
  };
};

const memoizedSerializerFactory: SerializerFactory = (externalSchemas, opts) => {
  const build = stockSerializerFactory(externalSchemas, opts);
  const scope = scopeKey(externalSchemas, opts);
  return (def) => {
    const { schema, httpStatus, contentType } = def;
    const key = `${scope}${JSON.stringify([schema, httpStatus, contentType])}`;
    const hit = serializerCache.get(key);
    if (hit) return hit;
    const serializer = deferredSerializer(
      routeLabel(def, httpStatus === undefined ? undefined : `response ${httpStatus}`),
      () => build(def)
    );
    serializerCache.set(key, serializer);
    return serializer;
  };
};

/** Returns Fastify server options that share compiled schemas across apps. */
export function withSharedSchemaCompilers(opts: FastifyServerOptions = {}): FastifyServerOptions {
  return {
    ...opts,
    schemaController: {
      ...opts.schemaController,
      compilersFactory: {
        buildValidator: memoizedValidatorFactory,
        buildSerializer: memoizedSerializerFactory,
        ...opts.schemaController?.compilersFactory,
      } as never,
    },
  };
}
