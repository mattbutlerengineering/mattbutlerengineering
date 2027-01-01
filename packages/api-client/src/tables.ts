import { z } from "zod";
import type {
  EndpointInput,
  PaginatedResponse,
  Table,
  CreateTableRequest,
  UpdateTableRequest,
  TableStatus,
  TableStatusDelta,
} from "@mbe/types";
import { TableStatusDeltaSchema, tableEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

export interface ListTablesParams {
  page?: number;
  limit?: number;
  venueId?: string;
  activeOnly?: boolean;
}

/** A changed table. */
export interface TableStatusChange {
  table: Table;
  /** Set when the party's booking is about to be completed; seating it again within `forMs` undoes the clear. */
  undo?: { reservationId: string; forMs: number };
  /** Set when `stepStatusBack()` can take the change back for `forMs`. */
  stepBack?: { status: TableStatus; forMs: number };
}

/**
 * Table management. Each method runs the endpoint definition the route in
 * `services/reservations/src/routes/tables.ts` is registered from.
 */
export class TablesClient {
  constructor(private client: ApiClient) {}

  /**
   * List tables with optional filters
   */
  async list(params: ListTablesParams = {}): Promise<PaginatedResponse<Table>> {
    const { venueId, page, limit, activeOnly } = params;
    return this.client.call(tableEndpoints.list, {
      query: {
        venueId,
        page: page === undefined ? undefined : String(page),
        limit: limit === undefined ? undefined : String(limit),
        activeOnly: activeOnly === undefined ? undefined : activeOnly ? "true" : "false",
      },
    });
  }

  /**
   * Get a table by ID
   */
  async get(id: string): Promise<Table> {
    return (await this.client.call(tableEndpoints.get, { params: { id } })).data;
  }

  /**
   * Create a new table
   */
  async create(data: CreateTableRequest): Promise<Table> {
    const body = data as EndpointInput<typeof tableEndpoints.create>["body"];
    return (await this.client.call(tableEndpoints.create, { body })).data;
  }

  /**
   * Update a table
   */
  async update(id: string, data: UpdateTableRequest): Promise<Table> {
    const body = data as EndpointInput<typeof tableEndpoints.update>["body"];
    return (await this.client.call(tableEndpoints.update, { params: { id }, body })).data;
  }

  /**
   * Delete a table
   */
  async delete(id: string): Promise<void> {
    await this.client.call(tableEndpoints.delete, { params: { id } });
  }

  /**
   * Update the status of a table
   */
  async updateStatus(id: string, tableStatus: string, reservationId?: string): Promise<Table> {
    return (await this.changeStatus(id, tableStatus, reservationId)).table;
  }

  /** `updateStatus()`, plus how to take the clear of a departed party's table back (#14683). */
  async changeStatus(
    id: string,
    tableStatus: string,
    reservationId?: string
  ): Promise<TableStatusChange> {
    const { data, undo, stepBack } = await this.client.call(tableEndpoints.updateStatus, {
      params: { id },
      body: { status: tableStatus as TableStatus, ...(reservationId ? { reservationId } : {}) },
    });
    return { table: data, ...(undo && { undo }), ...(stepBack && { stepBack }) };
  }

  /** Takes the table's latest status change back to the status it was before (ADR-099). */
  async stepStatusBack(id: string, tableStatus: TableStatus): Promise<Table> {
    const body = { status: tableStatus, stepBack: true };
    return (await this.client.call(tableEndpoints.updateStatus, { params: { id }, body })).data;
  }

  /**
   * Current derived status for every table in a venue — the resync snapshot
   * an SSE client refetches on reconnect to replace `table-status:changed`
   * deltas lost while disconnected (#3931).
   */
  async getStatuses(venueId: string): Promise<TableStatusDelta[]> {
    return this.client.getOne<TableStatusDelta[]>(
      `/api/v1/venues/${venueId}/table-statuses`,
      undefined,
      z.array(TableStatusDeltaSchema)
    );
  }
}
