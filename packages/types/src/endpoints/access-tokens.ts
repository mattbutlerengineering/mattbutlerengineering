/**
 * Personal access tokens (#9663, #9781), declared once (#9657). The mint
 * response is the only place the plaintext token ever appears.
 *
 * No error status is declared: the routes declared none, so their problem
 * bodies are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import {
  ACCESS_TOKENS_PREFIX,
  CURRENT_ACCESS_TOKEN_PATH,
  AccessTokenSchema,
  CreateAccessTokenRequestSchema,
  CurrentAccessTokenSchema,
  MintedAccessTokenSchema,
} from "../schemas/access-token.js";

export const accessTokenEndpoints = {
  current: defineEndpoint({
    method: "GET",
    path: CURRENT_ACCESS_TOKEN_PATH,
    responses: { 200: { body: z.object({ data: CurrentAccessTokenSchema }) } },
  }),
  list: defineEndpoint({
    method: "GET",
    path: ACCESS_TOKENS_PREFIX,
    responses: { 200: { body: z.object({ data: z.array(AccessTokenSchema) }) } },
  }),
  mint: defineEndpoint({
    method: "POST",
    path: ACCESS_TOKENS_PREFIX,
    body: CreateAccessTokenRequestSchema,
    responses: { 201: { body: z.object({ data: MintedAccessTokenSchema }) } },
  }),
  revoke: defineEndpoint({
    method: "DELETE",
    path: `${ACCESS_TOKENS_PREFIX}/:id`,
    params: z.object({ id: z.string() }),
    responses: { 204: { body: null } },
  }),
};
