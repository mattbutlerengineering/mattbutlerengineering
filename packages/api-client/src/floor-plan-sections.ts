import type {
  FloorPlanSection,
  CreateFloorPlanSectionRequest,
  UpdateFloorPlanSectionRequest,
  Table,
} from "@mbe/types";
import { floorPlanSectionEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Operator floor-plan section management. Every route is venue-scoped through
 * `?venueId=`, so every method takes the venue first. Each method runs the
 * endpoint definition the route in
 * `services/reservations/src/routes/floor-plan-sections.ts` is registered from.
 */
export class FloorPlanSectionsClient {
  constructor(private client: ApiClient) {}

  async list(venueId: string, floorPlanId?: string): Promise<FloorPlanSection[]> {
    // An empty `floorPlanId` is left off the query, as it always was.
    const query = floorPlanId ? { venueId, floorPlanId } : { venueId };
    return (await this.client.call(floorPlanSectionEndpoints.list, { query })).data;
  }

  async create(venueId: string, data: CreateFloorPlanSectionRequest): Promise<FloorPlanSection> {
    return (
      await this.client.call(floorPlanSectionEndpoints.create, { query: { venueId }, body: data })
    ).data;
  }

  async update(
    venueId: string,
    sectionId: string,
    data: UpdateFloorPlanSectionRequest
  ): Promise<FloorPlanSection> {
    return (
      await this.client.call(floorPlanSectionEndpoints.update, {
        params: { sectionId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async delete(venueId: string, sectionId: string): Promise<void> {
    await this.client.call(floorPlanSectionEndpoints.delete, {
      params: { sectionId },
      query: { venueId },
    });
  }

  /** Persists `displayOrder` as each id's index (`PUT /order`). */
  async reorder(venueId: string, floorPlanId: string, ids: string[]): Promise<FloorPlanSection[]> {
    return (
      await this.client.call(floorPlanSectionEndpoints.reorder, {
        query: { venueId },
        body: { floorPlanId, ids },
      })
    ).data;
  }

  /** Makes `tableIds` the section's exact membership (`PUT /:sectionId/tables`). */
  async assignTables(venueId: string, sectionId: string, tableIds: string[]): Promise<Table[]> {
    return (
      await this.client.call(floorPlanSectionEndpoints.assignTables, {
        params: { sectionId },
        query: { venueId },
        body: { tableIds },
      })
    ).data;
  }
}
