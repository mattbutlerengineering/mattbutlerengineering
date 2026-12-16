import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-unvalidated-request-input"];
if (!rule) throw new Error("no-unvalidated-request-input rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

// A TS-syntax-aware parser, needed only for cases exercising a type cast
// (`as Foo`) on a `request.body`/`request.query` expression.
const tsRuleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parser: tseslint.parser,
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
    // Aliased/destructured binding of `request.body`, still traced to the
    // parse call's argument.
    {
      code: `
        function handler(request) {
          const { body } = request;
          const parsed = schema.parse(body);
          return parsed;
        }
      `,
    },
    // A nested callback inside an already-validated handler: the outer
    // handler's own `S.parse(request.body)` validates the whole request, so
    // the inner arrow's own (unrelated) read of `request.body` is fine too —
    // a validating parse in an ancestor function in the same handler chain
    // counts, not just the innermost enclosing function.
    {
      code: `
        app.post("/x", async (request) => {
          const p = S.parse(request.body);
          return list.map(() => request.body);
        });
      `,
    },
    // A named handler function referenced by identifier, with a sibling
    // inline schema on the registration call.
    {
      code: `
        async function h(request) {
          return request.body;
        }
        app.post("/x", { schema: { body: S } }, h);
      `,
    },
    // A quoted ("schema") property key on the sibling schema object.
    {
      code: `
        app.post(
          "/x",
          { "schema": { body: S } },
          async (request) => {
            return request.body;
          }
        );
      `,
    },
    // A two-levels-deep nested callback (a `.map()` inside a `.map()`)
    // reading the SAME property the outer handler already parsed.
    {
      code: `
        app.post("/x", async (request) => {
          const p = S.parse(request.body);
          return list.map(() => other.map(() => request.body));
        });
      `,
    },
    // The request value reaches a parse through a logical operand.
    {
      code: "function handler(request) { const b = request.body ?? {}; return S.parse(b); }",
    },
    {
      code: "function handler(request) { const b = request.body || {}; return S.parse(b); }",
    },
    {
      code: "function handler(request) { const b = ok && request.body; return S.parse(b); }",
    },
    // ...through a ternary branch.
    {
      code: "function handler(request) { const b = c ? request.body : {}; return S.parse(b); }",
    },
    // ...through an optional chain.
    {
      code: "function handler(request) { return S.parse(request?.body); }",
    },
    // ...through await.
    {
      code: "async function handler(request) { return S.parse(await request.body); }",
    },
    // Known limit, pinned on purpose: the callee is not verified to be a
    // schema, so any non-denylisted receiver's `.parse` counts.
    {
      code: "function handler(request) { return foo.parse(request.body); }",
    },
    // Known limit, pinned on purpose: control flow is not analysed, so a
    // parse in a dead branch counts.
    {
      code: "function handler(request) { if (false) { S.parse(request.body); } return request.body; }",
    },
    // A locally scoped handler validated by an inline schema; an unrelated
    // import of the same name is registered WITHOUT a schema. Scope, not the
    // name, decides which registrations belong to the local handler.
    {
      code: `
        import { handler } from "./other-handler";
        app.post("/a", handler);
        function makeRoutes() {
          async function handler(request) {
            return request.body;
          }
          app.post("/b", { schema: { body: S } }, handler);
        }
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
    // A `.parse` call elsewhere in the function whose argument is unrelated
    // to the request (`JSON.parse(someOtherValue)`) must not suppress the
    // real, still-unvalidated `request.body` read.
    {
      code: `
        function handler(request) {
          JSON.parse(someOtherValue);
          return request.body;
        }
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // A discarded `.parse({})` call unrelated to the request — same as
    // above, argument tracing must reject it.
    {
      code: `
        function handler(request) {
          S.parse({});
          return request.body;
        }
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // The same named handler registered twice — once with no schema at all,
    // once with an inline schema declared AFTER it. A registration anywhere
    // without a schema still leaves the read unvalidated for that call site;
    // the no-schema registration coming first (not last) rules out a
    // "last match wins" lookup getting this right by accident of order.
    {
      code: `
        async function h(request) {
          return request.body;
        }
        app.post("/b", h);
        app.post("/a", { schema: { body: S } }, h);
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // A local, genuinely unvalidated handler function whose name is shadowed
    // by an unrelated (e.g. imported) identifier of the same name that IS
    // registered with a schema elsewhere in the file. The local handler's
    // own (no-schema) registration comes FIRST and the unrelated schema'd
    // one LAST, so the local handler must still be flagged — it must not be
    // suppressed by a "last match wins" lookup picking the later,
    // differently-scoped registration.
    {
      code: `
        function makeRoutes() {
          function handler(request) {
            return request.body;
          }
          app.post("/b", handler);
        }

        import { handler } from "./other-handler";
        app.post("/a", { schema: { body: S } }, handler);
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // Controls for the pass-through shapes: same shape, no parse.
    {
      code: "function handler(request) { const b = request.body ?? {}; return b; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    {
      code: "function handler(request) { const b = c ? request.body : {}; return b; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    {
      code: "function handler(request) { return request?.body; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    {
      code: "async function handler(request) { return await request.body; }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // A ternary TEST is not the value: `S.parse(request.body ? 1 : 2)` parses
    // a constant, not the body.
    {
      code: "function handler(request) { return S.parse(request.body ? 1 : 2); }",
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // A nested callback inside an already-validated handler, but the outer
    // handler only parsed `request.body` — the nested callback reads the
    // OTHER property (`request.query`), which was never validated.
    {
      code: `
        app.get("/x", async (request) => {
          S.parse(request.body);
          return list.map(() => request.query.id);
        });
      `,
      errors: [{ message: unvalidatedMessage("query") }],
    },
    // A two-levels-deep nested callback reading a property the outer
    // handler never validated at all.
    {
      code: `
        app.post("/x", async (request) => {
          const p = S.parse(request.body);
          return list.map(() => other.map(() => request.query));
        });
      `,
      errors: [{ message: unvalidatedMessage("query") }],
    },
  ],
});

tsRuleTester.run("no-unvalidated-request-input", rule, {
  valid: [
    // A parse argument wrapped in a type cast (`as Foo`) still references
    // `request.body` directly.
    {
      code: `
        function handler(request) {
          return S.parse(request.body as Foo);
        }
      `,
    },
    // A cast applied on the right-hand side of an intermediate binding —
    // the alias is still traced back to `request.body`.
    {
      code: `
        function handler(request) {
          const d = request.body as Foo;
          S.parse(d);
        }
      `,
    },
    // A spread of `request.body` inside an object-literal parse argument.
    {
      code: `
        function handler(request) {
          return S.parse({ ...request.body });
        }
      `,
    },
    // Cast on the object-destructuring init (`request as any`): the bound
    // `body` still reaches the schema parse.
    {
      code: `
        function handler(request) {
          const { body } = request as any;
          S.parse(body);
        }
      `,
    },
    // Alias chain: body -> a -> b -> parse.
    {
      code: `
        function handler(request) {
          const a = request.body as Foo;
          const b = a;
          return S.parse(b);
        }
      `,
    },
  ],
  invalid: [
    // JSON.parse is not a schema parse, cast or not.
    {
      code: `
        function handler(request) {
          return JSON.parse(request.body as string);
        }
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    {
      code: `
        function handler(request) {
          return JSON.parse(request.body);
        }
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
    // A destructured body that is only used, never parsed.
    {
      code: `
        function handler(request) {
          const { body } = request as any;
          return body;
        }
      `,
      errors: [{ message: unvalidatedMessage("body") }],
    },
  ],
});
