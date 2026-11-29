/**
 * Operator menu management, declared once (#9657). Every route names its venue
 * in the query (`?venueId=`).
 *
 * Every error status a handler sends is declared with `problem()`, so
 * an undeclared status fails `tsc` (#10616); those bodies now go through the
 * `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  CreateMenuItemRequestSchema,
  CreateMenuRequestSchema,
  CreateMenuSectionRequestSchema,
  MenuItemSchema,
  MenuSchema,
  MenuSectionSchema,
  MenuVenueQuerySchema,
  MenuWithSectionsSchema,
  ReorderMenuRequestSchema,
  UpdateMenuItemRequestSchema,
  UpdateMenuRequestSchema,
  UpdateMenuSectionRequestSchema,
} from "../schemas/menu.js";

export const MENUS_PREFIX = "/api/v1/menus";

const MENU_PATH = `${MENUS_PREFIX}/:menuId` as const;
const SECTIONS_PATH = `${MENU_PATH}/sections` as const;
const SECTION_PATH = `${SECTIONS_PATH}/:sectionId` as const;
const ITEMS_PATH = `${SECTION_PATH}/items` as const;
const ITEM_PATH = `${ITEMS_PATH}/:itemId` as const;

const menuParams = z.object({ menuId: z.string() });
const sectionParams = z.object({ menuId: z.string(), sectionId: z.string() });
const itemParams = z.object({ menuId: z.string(), sectionId: z.string(), itemId: z.string() });
const query = MenuVenueQuerySchema;

const menuBody = z.object({ data: MenuSchema });
const sectionBody = z.object({ data: MenuSectionSchema });
const itemBody = z.object({ data: MenuItemSchema });

export const menuEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: MENUS_PREFIX,
    query,
    responses: { 200: { body: z.object({ data: z.array(MenuSchema) }) } },
  }),
  create: defineEndpoint({
    method: "POST",
    path: MENUS_PREFIX,
    query,
    body: CreateMenuRequestSchema,
    responses: { 201: { body: menuBody }, 409: problem() },
  }),
  get: defineEndpoint({
    method: "GET",
    path: MENU_PATH,
    params: menuParams,
    query,
    responses: { 200: { body: z.object({ data: MenuWithSectionsSchema }) }, 404: problem() },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: MENU_PATH,
    params: menuParams,
    query,
    body: UpdateMenuRequestSchema,
    responses: { 200: { body: menuBody }, 404: problem(), 409: problem() },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: MENU_PATH,
    params: menuParams,
    query,
    responses: { 204: { body: null }, 404: problem() },
  }),
  createSection: defineEndpoint({
    method: "POST",
    path: SECTIONS_PATH,
    params: menuParams,
    query,
    body: CreateMenuSectionRequestSchema,
    responses: { 201: { body: sectionBody }, 404: problem() },
  }),
  reorderSections: defineEndpoint({
    method: "PUT",
    path: `${SECTIONS_PATH}/order`,
    params: menuParams,
    query,
    body: ReorderMenuRequestSchema,
    responses: { 200: { body: z.object({ data: z.array(MenuSectionSchema) }) }, 404: problem() },
  }),
  updateSection: defineEndpoint({
    method: "PATCH",
    path: SECTION_PATH,
    params: sectionParams,
    query,
    body: UpdateMenuSectionRequestSchema,
    responses: { 200: { body: sectionBody }, 404: problem() },
  }),
  deleteSection: defineEndpoint({
    method: "DELETE",
    path: SECTION_PATH,
    params: sectionParams,
    query,
    responses: { 204: { body: null }, 404: problem() },
  }),
  createItem: defineEndpoint({
    method: "POST",
    path: ITEMS_PATH,
    params: sectionParams,
    query,
    body: CreateMenuItemRequestSchema,
    responses: { 201: { body: itemBody }, 404: problem() },
  }),
  reorderItems: defineEndpoint({
    method: "PUT",
    path: `${ITEMS_PATH}/order`,
    params: sectionParams,
    query,
    body: ReorderMenuRequestSchema,
    responses: { 200: { body: z.object({ data: z.array(MenuItemSchema) }) }, 404: problem() },
  }),
  updateItem: defineEndpoint({
    method: "PATCH",
    path: ITEM_PATH,
    params: itemParams,
    query,
    body: UpdateMenuItemRequestSchema,
    responses: { 200: { body: itemBody }, 404: problem() },
  }),
  deleteItem: defineEndpoint({
    method: "DELETE",
    path: ITEM_PATH,
    params: itemParams,
    query,
    responses: { 204: { body: null }, 404: problem() },
  }),
};
