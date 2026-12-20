import type {
  TableCombination,
  CreateTableCombinationRequest,
  UpdateTableCombinationRequest,
} from "@mbe/types";
import { tableCombinationEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Operator table-combination management (#10483). Every route is venue-scoped
 * through `?venueId=`, mirroring FloorPlanSectionsClient.
 */
export class TableCombinationsClient {
  constructor(private client: ApiClient) {}

  async list(venueId: string): Promise<TableCombination[]> {
    return (await this.client.call(tableCombinationEndpoints.list, { query: { venueId } })).data;
  }

  async create(venueId: string, data: CreateTableCombinationRequest): Promise<TableCombination> {
    return (
      await this.client.call(tableCombinationEndpoints.create, {
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async update(
    venueId: string,
    combinationId: string,
    data: UpdateTableCombinationRequest
  ): Promise<TableCombination> {
    return (
      await this.client.call(tableCombinationEndpoints.update, {
        params: { combinationId },
        query: { venueId },
        body: data,
      })
    ).data;
  }

  async delete(venueId: string, combinationId: string): Promise<void> {
    await this.client.call(tableCombinationEndpoints.delete, {
      params: { combinationId },
      query: { venueId },
    });
  }
}
