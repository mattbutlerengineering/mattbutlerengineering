/**
 * Find Zod checks that `toRequestJsonSchema` cannot express, and therefore
 * silently drops.
 *
 * Fastify validates a request against the JSON Schema derived from its Zod
 * schema (`toRequestJsonSchema`, which calls Zod's `toJSONSchema`). JSON
 * Schema has no way to express a custom predicate, so `.refine()`,
 * `.superRefine()` and `.check()` are omitted from the derived schema with no
 * error: the rule reads as present in the Zod source but nothing enforces it
 * at the route's gate (#14000, #14037).
 *
 * This walks a Zod schema tree and returns the property paths carrying such a
 * check. It is consumed by `dropped-refinements.test.ts`, which fails when a
 * request schema grows one outside the recorded ratchet.
 */
/** Keys on a Zod def that hold a single nested schema. */
const NESTED_KEYS = [
  "element",
  "innerType",
  "in",
  "out",
  "valueType",
  "keyType",
  "catchall",
  "rest",
] as const;
/** Keys on a Zod def that hold one or more sibling schemas (unions, intersections, tuples). */
const BRANCH_KEYS = ["options", "left", "right", "items"] as const;

/**
 * Zod 4 keeps a schema's definition on `_zod.def` and each check's kind on the
 * check's own `_zod.def.check`. Both are read structurally: the published
 * types model a schema's shape, not this generic walk over it.
 */
interface ZodInternals {
  _zod?: { def?: Record<string, unknown> };
}

const asInternals = (value: unknown): ZodInternals | null =>
  typeof value === "object" && value !== null && "_zod" in value ? (value as ZodInternals) : null;

/**
 * Property paths (dot-separated, `<root>` for an object-level check) carrying a
 * custom check that the derived JSON Schema drops. Empty means every check on
 * the schema survives the conversion.
 */
export function findDroppedRefinements(schema: unknown): string[] {
  const found: string[] = [];
  // Only the current ancestors, not every schema already walked: one schema
  // instance reused by two properties must be reported at both paths, so that
  // a second use of an already-reported schema is still a new path. Cycles
  // (`z.lazy`) are an ancestor revisiting itself, which this still breaks.
  const ancestors = new Set<unknown>();

  const walk = (node: unknown, path: string): void => {
    const internals = asInternals(node);
    if (!internals || ancestors.has(node)) return;
    ancestors.add(node);
    const def = internals._zod?.def ?? {};

    const here = path === "" ? "<root>" : path;
    // `.refine()` / `.superRefine()` / `.check()` append a check to the
    // schema; `z.custom()` IS the check, so its kind sits on the schema's own
    // def (a plain schema def carries no `check` key at all).
    if (def.check === "custom") found.push(here);
    const checks = def.checks;
    if (Array.isArray(checks)) {
      for (const check of checks) {
        if (asInternals(check)?._zod?.def?.check === "custom") found.push(here);
      }
    }

    const shape = def.shape;
    if (shape && typeof shape === "object") {
      for (const [key, child] of Object.entries(shape)) {
        walk(child, path === "" ? key : `${path}.${key}`);
      }
    }
    // `z.lazy()` holds its schema behind a getter, so a recursive schema is
    // only reachable by calling it; `seen` stops the recursion.
    if (typeof def.getter === "function") walk((def.getter as () => unknown)(), path);
    for (const key of NESTED_KEYS) walk(def[key], path);
    for (const key of BRANCH_KEYS) {
      const branch = def[key];
      if (Array.isArray(branch)) for (const option of branch) walk(option, path);
      else walk(branch, path);
    }

    ancestors.delete(node);
  };

  walk(schema, "");
  return [...new Set(found)];
}
