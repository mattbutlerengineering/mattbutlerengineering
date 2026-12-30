import type {
  CreateRecoveryCaseBody,
  GuestNote,
  RecoveryCase,
  RecoveryCaseStatus,
  UpdateRecoveryCaseBody,
} from "@mbe/types";
import { recoveryCaseEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/** Staff-facing Remedy Desk cases (#13685, #13686). Every call is venue-scoped by `?venueId=`. */
export class RecoveryCasesClient {
  constructor(private client: ApiClient) {}

  async list(venueId: string, params?: { status?: RecoveryCaseStatus }): Promise<RecoveryCase[]> {
    const { data } = await this.client.call(recoveryCaseEndpoints.list, {
      query: { venueId, ...(params?.status ? { status: params.status } : {}) },
    });
    return data;
  }

  /** Recent notes from guests who rated their visit 4 or 5, newest first (#15045). */
  async listGuestNotes(venueId: string): Promise<GuestNote[]> {
    const { data } = await this.client.call(recoveryCaseEndpoints.guestNotes, {
      query: { venueId },
    });
    return data;
  }

  async get(venueId: string, id: string): Promise<RecoveryCase> {
    const { data } = await this.client.call(recoveryCaseEndpoints.get, {
      params: { id },
      query: { venueId },
    });
    return data;
  }

  async create(venueId: string, body: CreateRecoveryCaseBody): Promise<RecoveryCase> {
    const { data } = await this.client.call(recoveryCaseEndpoints.create, {
      query: { venueId },
      body,
    });
    return data;
  }

  async update(venueId: string, id: string, body: UpdateRecoveryCaseBody): Promise<RecoveryCase> {
    const { data } = await this.client.call(recoveryCaseEndpoints.update, {
      params: { id },
      query: { venueId },
      body,
    });
    return data;
  }
}
