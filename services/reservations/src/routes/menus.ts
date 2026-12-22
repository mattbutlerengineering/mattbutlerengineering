import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, menuEndpoints, titleForStatus } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { MenuSlugConflictError } from "../services/menu.js";
import { venueScoped } from "./venue-scope.js";

const MENU_NOT_FOUND = "Menu not found";
const SECTION_NOT_FOUND = "Menu section not found";
const ITEM_NOT_FOUND = "Menu item not found";

/**
 * Operator menu management (menus [2/7]). Every route names its venue in the
 * query (`?venueId=`) and runs through `venueScoped`, so a caller who is not a
 * member of that venue gets 403 and every service call is confined to it. A
 * menu/section/item id that belongs to another venue resolves to 404, never to
 * the other venue's data. v1 authorization is any venue member, as for floor
 * plans — no role checks here. Each route registers from its `menuEndpoints`
 * definition (#9657).
 */
export const menuRoutes: FastifyPluginAsync = async (fastify) => {
  const { menuService } = fastify.services;

  registerEndpoint(fastify, menuEndpoints.list, {
    docs: { summary: "List a venue's menus" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => ({
      data: await menuService.list(venueId),
    })),
  });

  registerEndpoint(fastify, menuEndpoints.create, {
    docs: { summary: "Create a menu" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      try {
        const menu = await menuService.create(venueId, request.body);
        return reply.code(201).send({ data: menu });
      } catch (err) {
        if (err instanceof MenuSlugConflictError) {
          return reply.code(409).send(createProblemDetails(409, titleForStatus(409), err.message));
        }
        throw err;
      }
    }),
  });

  registerEndpoint(fastify, menuEndpoints.get, {
    docs: { summary: "Get a menu with its sections and items" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const menu = await menuService.getById(venueId, request.params.menuId);
      if (!menu) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", MENU_NOT_FOUND));
      }
      return { data: menu };
    }),
  });

  registerEndpoint(fastify, menuEndpoints.update, {
    docs: { summary: "Update a menu" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      try {
        const menu = await menuService.update(venueId, request.params.menuId, request.body);
        if (!menu) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", MENU_NOT_FOUND));
        }
        return { data: menu };
      } catch (err) {
        if (err instanceof MenuSlugConflictError) {
          return reply.code(409).send(createProblemDetails(409, titleForStatus(409), err.message));
        }
        throw err;
      }
    }),
  });

  registerEndpoint(fastify, menuEndpoints.delete, {
    docs: { summary: "Delete a menu (cascades to its sections and items)" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      if (!(await menuService.delete(venueId, request.params.menuId))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", MENU_NOT_FOUND));
      }
      return reply.code(204).send();
    }),
  });

  registerEndpoint(fastify, menuEndpoints.createSection, {
    docs: { summary: "Add a section to a menu" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const section = await menuService.createSection(venueId, request.params.menuId, request.body);
      if (!section) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", MENU_NOT_FOUND));
      }
      return reply.code(201).send({ data: section });
    }),
  });

  registerEndpoint(fastify, menuEndpoints.reorderSections, {
    docs: {
      summary: "Reorder a menu's sections",
      description: "`ids` lists every section to place; its index becomes `displayOrder`.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const sections = await menuService.reorderSections(
        venueId,
        request.params.menuId,
        request.body.ids
      );
      if (!sections) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      return { data: sections };
    }),
  });

  registerEndpoint(fastify, menuEndpoints.updateSection, {
    docs: { summary: "Update a menu section" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const section = await menuService.updateSection(
        venueId,
        request.params.menuId,
        request.params.sectionId,
        request.body
      );
      if (!section) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      return { data: section };
    }),
  });

  registerEndpoint(fastify, menuEndpoints.deleteSection, {
    docs: { summary: "Delete a menu section (cascades to its items)" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { menuId, sectionId } = request.params;
      if (!(await menuService.deleteSection(venueId, menuId, sectionId))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      return reply.code(204).send();
    }),
  });

  registerEndpoint(fastify, menuEndpoints.createItem, {
    docs: { summary: "Add an item to a menu section" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { menuId, sectionId } = request.params;
      const item = await menuService.createItem(venueId, menuId, sectionId, request.body);
      if (!item) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      return reply.code(201).send({ data: item });
    }),
  });

  registerEndpoint(fastify, menuEndpoints.reorderItems, {
    docs: {
      summary: "Reorder a section's items",
      description: "`ids` lists every item to place; its index becomes `displayOrder`.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { menuId, sectionId } = request.params;
      const items = await menuService.reorderItems(venueId, menuId, sectionId, request.body.ids);
      if (!items) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ITEM_NOT_FOUND));
      }
      return { data: items };
    }),
  });

  registerEndpoint(fastify, menuEndpoints.updateItem, {
    docs: { summary: "Update a menu item" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { menuId, sectionId, itemId } = request.params;
      const item = await menuService.updateItem(venueId, menuId, sectionId, itemId, request.body);
      if (!item) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ITEM_NOT_FOUND));
      }
      return { data: item };
    }),
  });

  registerEndpoint(fastify, menuEndpoints.deleteItem, {
    docs: { summary: "Delete a menu item" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { menuId, sectionId, itemId } = request.params;
      if (!(await menuService.deleteItem(venueId, menuId, sectionId, itemId))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ITEM_NOT_FOUND));
      }
      return reply.code(204).send();
    }),
  });
};
