import type { PresenceAction, PresenceFocus } from "@mbe/types";
import type { ApiClient } from "./client.js";

/** Host Stand heartbeat body. `focus: null` means "viewing, looking at nothing". */
export interface PresenceHeartbeat {
  readonly venueId: string;
  readonly focus: PresenceFocus | null;
  readonly action: PresenceAction;
}

const API_PREFIX = "/api";
const PRESENCE_PATH = `${API_PREFIX}/v1/events/presence`;

/** Staff-facing calls next to the SSE stream (`services/reservations/src/routes/events.ts`). */
export class EventsClient {
  constructor(private client: ApiClient) {}

  /** Send a presence heartbeat. Answers 204; the result arrives as `presence:changed` on SSE. */
  async presence(heartbeat: PresenceHeartbeat): Promise<void> {
    await this.client.post(PRESENCE_PATH, heartbeat);
  }
}
