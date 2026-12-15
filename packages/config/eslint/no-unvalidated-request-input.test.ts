import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-unvalidated-request-input"];
if (!rule) throw new Error("no-unvalidated-request-input rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

const unvalidatedMessage = (property: string) =>
  `request.${property} is read with no Fastify schema or Zod parse step in this handler. Validate it before use (ADR-068).`;

ruleTester.run("no-unvalidated-request-input", rule, {
  valid: [
    // Not `request`/`req` at all — a differently-named object reading `.body`
    // carries no request-input risk this rule cares about.
    {
      code: "function handler(payload) { return payload.body; }",
    },
    // `request.params` — not a property this rule tracks (path params come
    // from the route, not an unbounded client payload).
    {
      code: "function handler(request) { return request.params; }",
    },
    // Computed member access (`request[key]`) — the property name isn't
    // statically known, so the rule can't tell it's `body`/`query` and skips
    // rather than false-positive.
    {
      code: 'function handler(request) { const key = "body"; return request[key]; }',
    },
    // No enclosing function at all — nothing to inspect for a parse/schema
    // step, so a bare top-level read is out of scope rather than flagged.
    {
      code: "const body = request.body;",
    },
    // Handler-level Zod `safeParse` on the body (the real-world shape found
    // by docs/evaluations/2026-12-13-fastify-api-practices.md: most reads are
    // already validated this way, not via a Fastify schema).
    {
      code: `
        async function handler(request, reply) {
          const parsed = schema.safeParse(request.body);
          if (!parsed.success) return reply.code(400).send();
          return request.body;
        }
      `,
    },
    // Handler-level Zod `.parse` (throwing variant) on the query, via `req`.
    {
      code: `
        function handler(req, reply) {
          const parsed = querySchema.parse(req.query);
          return parsed;
        }
      `,
    },
    // An inline Fastify route schema declares `body`, visible as a sibling
    // argument to the handler in the same `.post(...)` call (ADR-068).
    {
      code: `
        fastify.post(
          "/x",
          { schema: { body: { type: "object" } } },
          (request, reply) => {
            return request.body;
          }
        );
      `,
    },
    // Same, for `querystring` guarding a `request.query` read.
    {
      code: `
        fastify.get(
          "/x",
          { schema: { querystring: { type: "object" } } },
          (request, reply) => {
            return request.query;
          }
        );
      `,
    },
  ],
  invalid: [
    // No schema, no parse step — the exact case the audit found zero of in
    // practice, but the rule must still catch it.
    {
      code: "function handler(request) { return request.body; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // Same for `request.query`.
    {
      code: "function handler(request) { return request.query; }",
      errors: [{ message: unvalidatedMessage("query") }],
    },
    // `req.body`, the shorthand identifier.
    {
      code: "function handler(req) { return req.body; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // Inline Fastify schema present, but it only covers `querystring` — the
    // `body` read next to it is still unvalidated.
    {
      code: `
        fastify.post(
          "/x",
          { schema: { querystring: { type: "object" } } },
          (request, reply) => {
            return request.body;
          }
        );
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // Handler passed as the sole argument (no options object at all) — no
    // schema is reachable and no parse step runs.
    {
      code: `
        fastify.post("/x", (request, reply) => {
          return request.body;
        });
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
  ],
});
