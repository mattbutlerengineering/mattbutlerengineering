import { z } from "zod";
import type {
  Menu,
  MenuSection,
  MenuItem,
  MenuWithSections,
  CreateMenuRequest,
  UpdateMenuRequest,
  CreateMenuSectionRequest,
  UpdateMenuSectionRequest,
  CreateMenuItemRequest,
  UpdateMenuItemRequest,
  PublicMenu,
  PublicMenuDetail,
} from "@mbe/types";
import { PublicMenuSchema, PublicMenuDetailSchema, menuEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

export type { MenuWithSections };

const publicMenuListSchema = z.object({ data: z.array(PublicMenuSchema) });

/** `/public/v1/venues/:slug/menus[/:menuSlug]` — the unauthenticated guest routes. */
function publicMenuPath(venueSlug: string, menuSlug?: string): string {
  const base = `/public/v1/venues/${encodeURIComponent(venueSlug)}/menus`;
  return menuSlug === undefined ? base : `${base}/${encodeURIComponent(menuSlug)}`;
}

/**
 * Operator menu management. Every route is venue-scoped through `?venueId=`,
 * so every method takes the venue first. Each method runs the endpoint
 * definition the route in `services/reservations/src/routes/menus.ts` is
 * registered from.
 */
export class MenusClient {
  constructor(private client: ApiClient) {}

  async list(venueId: string): Promise<Menu[]> {
    return (await this.client.call(menuEndpoints.list, { query: { venueId } })).data;
  }

  async getById(venueId: string, menuId: string): Promise<MenuWithSections> {
    return (await this.client.call(menuEndpoints.get, { params: { menuId }, query: { venueId } }))
      .data;
  }

  async create(venueId: string, data: CreateMenuRequest): Promise<Menu> {
    return (await this.client.call(menuEndpoints.create, { query: { venueId }, body: data })).data;
  }

  async update(venueId: string, menuId: string, data: UpdateMenuRequest): Promise<Menu> {
    return (
      await this.client.call(menuEndpoints.update, {
        params: { menuId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async delete(venueId: string, menuId: string): Promise<void> {
    await this.client.call(menuEndpoints.delete, { params: { menuId }, query: { venueId } });
  }

  async createSection(
    venueId: string,
    menuId: string,
    data: CreateMenuSectionRequest
  ): Promise<MenuSection> {
    return (
      await this.client.call(menuEndpoints.createSection, {
        params: { menuId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async updateSection(
    venueId: string,
    menuId: string,
    sectionId: string,
    data: UpdateMenuSectionRequest
  ): Promise<MenuSection> {
    return (
      await this.client.call(menuEndpoints.updateSection, {
        params: { menuId, sectionId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async deleteSection(venueId: string, menuId: string, sectionId: string): Promise<void> {
    await this.client.call(menuEndpoints.deleteSection, {
      params: { menuId, sectionId },
      query: { venueId },
    });
  }

  /** Persists `displayOrder` as each id's index (`PUT /:menuId/sections/order`). */
  async reorderSections(venueId: string, menuId: string, ids: string[]): Promise<MenuSection[]> {
    return (
      await this.client.call(menuEndpoints.reorderSections, {
        params: { menuId },
        query: { venueId },
        body: { ids },
      })
    ).data;
  }

  async createItem(
    venueId: string,
    menuId: string,
    sectionId: string,
    data: CreateMenuItemRequest
  ): Promise<MenuItem> {
    return (
      await this.client.call(menuEndpoints.createItem, {
        params: { menuId, sectionId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async updateItem(
    venueId: string,
    menuId: string,
    sectionId: string,
    itemId: string,
    data: UpdateMenuItemRequest
  ): Promise<MenuItem> {
    return (
      await this.client.call(menuEndpoints.updateItem, {
        params: { menuId, sectionId, itemId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async deleteItem(
    venueId: string,
    menuId: string,
    sectionId: string,
    itemId: string
  ): Promise<void> {
    await this.client.call(menuEndpoints.deleteItem, {
      params: { menuId, sectionId, itemId },
      query: { venueId },
    });
  }

  /** Persists `displayOrder` as each id's index (`PUT .../items/order`). */
  async reorderItems(
    venueId: string,
    menuId: string,
    sectionId: string,
    ids: string[]
  ): Promise<MenuItem[]> {
    return (
      await this.client.call(menuEndpoints.reorderItems, {
        params: { menuId, sectionId },
        query: { venueId },
        body: { ids },
      })
    ).data;
  }

  /** Guest-facing, unauthenticated: ACTIVE menus of the venue with this slug. */
  async listPublic(venueSlug: string): Promise<PublicMenu[]> {
    const response = await this.client.get<{ data: PublicMenu[] }>(
      publicMenuPath(venueSlug),
      undefined,
      publicMenuListSchema
    );
    return response.data;
  }

  /** Guest-facing, unauthenticated: one ACTIVE menu with sections, items and the venue currency. */
  async getPublic(venueSlug: string, menuSlug: string): Promise<PublicMenuDetail> {
    return this.client.getOne<PublicMenuDetail>(
      publicMenuPath(venueSlug, menuSlug),
      undefined,
      PublicMenuDetailSchema
    );
  }
}
