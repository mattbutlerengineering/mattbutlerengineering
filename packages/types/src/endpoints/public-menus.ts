/**
 * Guest-facing menus, declared once (#9657). Unauthenticated, addressed by
 * venue slug. Only ACTIVE menus are visible; HIDDEN items never leave the
 * service, and the list rows carry no item bodies.
 *
 * Every error status a handler sends is declared with `problem()`, so
 * an undeclared status fails `tsc` (#10616); those bodies now go through the
 * `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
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
    responses: { 200: { body: z.object({ data: PublicMenuDetailSchema }) }, 404: problem() },
  }),
};
