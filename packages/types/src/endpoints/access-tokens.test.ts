import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { accessTokenEndpoints } from "./access-tokens.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import {
  AccessTokenSchema,
  MintedAccessTokenSchema,
  createAccessTokenBodyJsonSchema,
  accessTokenResponseJsonSchema,
  mintedAccessTokenResponseJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  type AccessToken,
  type MintedAccessToken,
} from "../schemas/index.js";

/** "METHOD path" per definition, as `services/reservations/src/routes/access-tokens.ts` mounts them. */
const ROUTE_TABLE = [
  ["current", "GET /api/v1/me/access-token"],
  ["list", "GET /api/v1/me/tokens"],
  ["mint", "POST /api/v1/me/tokens"],
  ["revoke", "DELETE /api/v1/me/tokens/:id"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  expectTypeOf<EndpointSuccess<typeof accessTokenEndpoints.current>>().toEqualTypeOf<{
    data: { write: boolean };
  }>();
  expectTypeOf<EndpointSuccess<typeof accessTokenEndpoints.list>>().toEqualTypeOf<{
    data: AccessToken[];
  }>();
  expectTypeOf<EndpointSuccess<typeof accessTokenEndpoints.mint>>().toEqualTypeOf<{
    data: MintedAccessToken;
  }>();
  expectTypeOf<EndpointSuccess<typeof accessTokenEndpoints.revoke>>().toEqualTypeOf<undefined>();

  expectTypeOf<EndpointInput<typeof accessTokenEndpoints.mint>>().toEqualTypeOf<{
    body: { name: string; expiresInDays?: number | undefined; write?: boolean | undefined };
  }>();
  expectTypeOf<EndpointInput<typeof accessTokenEndpoints.revoke>>().toEqualTypeOf<{
    params: { id: string };
  }>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<
    EndpointRouteGeneric<typeof accessTokenEndpoints.revoke>["Reply"][204]
  >().toEqualTypeOf<undefined>();

  // A handler reply that mismatches the declared 201 schema fails tsc: the
  // listed token shape is not a minted token (no one-time `token`).
  type MintReply = EndpointRouteGeneric<typeof accessTokenEndpoints.mint>["Reply"];
  const listed = {} as { data: AccessToken };
  // @ts-expect-error — `data.token` is missing from the reply
  const _wrongSchema: MintReply = listed;
  void _wrongSchema;

  // A mismatched status fails tsc: mint declares 201, so a second 2xx is refused...
  // @ts-expect-error — two 2xx responses (200 and 201)
  defineEndpoint({
    ...accessTokenEndpoints.mint,
    responses: { ...accessTokenEndpoints.mint.responses, 200: { body: z.object({}) } },
  });
  // ...and revoke cannot lose its only 2xx.
  // @ts-expect-error — no 2xx response
  defineEndpoint({ ...accessTokenEndpoints.revoke, responses: {} });
}

void _typeLevelAssertions;

describe("accessTokenEndpoints", () => {
  it("declares exactly the four access-token routes, one definition each", () => {
    const declared = Object.entries(accessTokenEndpoints).map(([name, def]) => [
      name,
      `${def.method} ${def.path}`,
    ]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
  });

  it("keeps each route's success status: 200 reads, 201 mint, body-less 204 revoke", () => {
    const status = (name: keyof typeof accessTokenEndpoints) =>
      successResponse(accessTokenEndpoints[name]).status;
    expect(status("current")).toBe(200);
    expect(status("list")).toBe(200);
    expect(status("mint")).toBe(201);
    expect(successResponse(accessTokenEndpoints.revoke)).toEqual({
      status: 204,
      response: accessTokenEndpoints.revoke.responses[204],
    });
    expect(accessTokenEndpoints.revoke.responses[204].body).toBeNull();
  });

  it("declares every error status as a problem response, so an undeclared status fails tsc", () => {
    for (const def of Object.values(accessTokenEndpoints)) {
      const responses = Object.values(def.responses);
      expect(responses.filter((r) => !("kind" in r))).toHaveLength(1);
    }
  });

  it("derives the JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(accessTokenEndpoints.mint.body)).toEqual(
      createAccessTokenBodyJsonSchema
    );
    expect(toResponseJsonSchema(accessTokenEndpoints.mint.responses[201].body)).toEqual({
      type: "object",
      properties: { data: mintedAccessTokenResponseJsonSchema },
    });
    expect(toResponseJsonSchema(accessTokenEndpoints.list.responses[200].body)).toEqual({
      type: "object",
      properties: { data: { type: "array", items: accessTokenResponseJsonSchema } },
    });
    expect(toResponseJsonSchema(accessTokenEndpoints.current.responses[200].body)).toEqual({
      type: "object",
      properties: { data: { type: "object", properties: { write: { type: "boolean" } } } },
    });
    expect(toRequestJsonSchema(accessTokenEndpoints.revoke.params)).toEqual({
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    });
  });

  it("reuses the shared token schemas rather than copies", () => {
    expect(accessTokenEndpoints.list.responses[200].body.shape.data.element).toBe(
      AccessTokenSchema
    );
    expect(accessTokenEndpoints.mint.responses[201].body.shape.data).toBe(MintedAccessTokenSchema);
  });
});
