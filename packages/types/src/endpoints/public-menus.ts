/**
 * Guest-facing menus, declared once (#9657). Unauthenticated, addressed by
 * venue slug. Only ACTIVE menus are visible; HIDDEN items never leave the
 * service, and the list rows carry no item bodies.
 *
 * No error status is declared: the routes declared none, so their 404 bodies
 * are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import { PublicMenuDetailSchema, PublicMenuSchema } from "../schemas/menu.js";

export const PUBLIC_MENUS_PATH = "/public/v1/venues/:slug/menus";

export const publicMenuEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: PUBLIC_MENUS_PATH,
    params: z.object({ slug: z.string() }),
    responses: { 200: { body: z.object({ data: z.array(PublicMenuSchema) }) } },
  }),
  get: defineEndpoint({
    method: "GET",
    path: `${PUBLIC_MENUS_PATH}/:menuSlug`,
    params: z.object({ slug: z.string(), menuSlug: z.string() }),
    responses: { 200: { body: z.object({ data: PublicMenuDetailSchema }) } },
  }),
};
