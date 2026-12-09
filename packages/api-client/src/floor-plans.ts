import type {
  EndpointInput,
  FloorPlan,
  CreateFloorPlanRequest,
  UpdateFloorPlanRequest,
  UpdateTablePositionRequest,
  Table,
  PaginatedResponse,
  FloorPlanProposalResult,
} from "@mbe/types";
import { floorPlanEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Floor plan management. Each method runs the endpoint definition the route in
 * `services/reservations/src/routes/floor-plans.ts` is registered from.
 */
export class FloorPlansClient {
  constructor(private client: ApiClient) {}

  async list(
    params: {
      venueId?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<PaginatedResponse<FloorPlan>> {
    const { venueId, page, limit } = params;
    return this.client.call(floorPlanEndpoints.list, {
      query: {
        venueId,
        page: page === undefined ? undefined : String(page),
        limit: limit === undefined ? undefined : String(limit),
      },
    });
  }

  async getById(id: string): Promise<FloorPlan> {
    return (await this.client.call(floorPlanEndpoints.get, { params: { id } })).data;
  }

  /** Alias for getById */
  async get(id: string): Promise<FloorPlan> {
    return this.getById(id);
  }

  // The write schema's `layoutJson` is an open object (saved plans may predate the layout
  // schema), so a typed `FloorPlanLayout` needs the cast to its index-signature form.
  async create(data: CreateFloorPlanRequest): Promise<FloorPlan> {
    const body = data as unknown as EndpointInput<typeof floorPlanEndpoints.create>["body"];
    return (await this.client.call(floorPlanEndpoints.create, { body })).data;
  }

  async update(id: string, data: UpdateFloorPlanRequest): Promise<FloorPlan> {
    const body = data as EndpointInput<typeof floorPlanEndpoints.update>["body"];
    return (await this.client.call(floorPlanEndpoints.update, { params: { id }, body })).data;
  }

  async delete(id: string): Promise<void> {
    await this.client.call(floorPlanEndpoints.delete, { params: { id } });
  }

  /** Activates this plan and deactivates the venue's others (`POST /:id/activate`). */
  async setActive(id: string): Promise<FloorPlan> {
    return (await this.client.call(floorPlanEndpoints.activate, { params: { id } })).data;
  }

  /** Alias for setActive */
  async activate(id: string): Promise<FloorPlan> {
    return this.setActive(id);
  }

  /**
   * Bulk-updates table positions. The service registers this under the
   * collection (`POST /floor-plans/tables/positions`) and scopes it by the
   * `floorPlanId` in the body, not by a path segment.
   */
  async bulkUpdatePositions(
    floorPlanId: string,
    positions: UpdateTablePositionRequest[]
  ): Promise<Table[]> {
    return (
      await this.client.call(floorPlanEndpoints.updateTablePositions, {
        body: { floorPlanId, positions },
      })
    ).data;
  }

  /**
   * Checks a floor plan proposal (`dryRun`) or applies it. An apply is sent once:
   * replaying one that committed would be answered as a conflict.
   */
  async propose(
    id: string,
    body: EndpointInput<typeof floorPlanEndpoints.proposal>["body"]
  ): Promise<FloorPlanProposalResult> {
    return this.client.call(
      floorPlanEndpoints.proposal,
      { params: { id }, body },
      body.dryRun ? undefined : { maxRetries: 0 }
    );
  }

  async clone(id: string): Promise<FloorPlan> {
    return (await this.client.call(floorPlanEndpoints.clone, { params: { id } })).data;
  }
}
