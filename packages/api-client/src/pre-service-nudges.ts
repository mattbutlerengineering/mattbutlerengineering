import type {
  PreServiceNudgeDismissRequest,
  PreServiceNudgeReenableRequest,
  PreServiceNudgesResponse,
} from "@mbe/types";
import type { ApiClient } from "./client.js";

/** Pre-service nudges, served by agent-api under the gen prefix (#12054). */
const API_PREFIX = "/api";
const NUDGES_PATH = `${API_PREFIX}/gen/pre-service-nudges`;

export class PreServiceNudgesClient {
  constructor(private client: ApiClient) {}

  /** The nudges for the venue's next service; empty once service has started. */
  get(venueId: string): Promise<PreServiceNudgesResponse> {
    return this.client.getOne<PreServiceNudgesResponse>(NUDGES_PATH, { venueId });
  }

  dismiss(body: PreServiceNudgeDismissRequest): Promise<{ readonly suppressed: boolean }> {
    return this.client.postOne<{ suppressed: boolean }>(`${NUDGES_PATH}/dismiss`, body);
  }

  async reenable(body: PreServiceNudgeReenableRequest): Promise<void> {
    await this.client.postOne<null>(`${NUDGES_PATH}/reenable`, body);
  }
}
