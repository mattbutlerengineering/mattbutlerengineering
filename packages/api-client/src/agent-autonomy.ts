import type { ApiClient } from "./client.js";

export type AgentAutonomyTaskType =
  "reservations" | "availability" | "menus" | "guests" | "settings";

export type AgentAutonomyLevel = "observe" | "propose" | "confirm";

export type AgentAutonomySettings = Readonly<Record<AgentAutonomyTaskType, AgentAutonomyLevel>>;

const API_PREFIX = "/api";
const AUTONOMY_PATH = `${API_PREFIX}/gen/autonomy`;

/** Per-task chat autonomy preferences served by agent-api (#12056). */
export class AgentAutonomyClient {
  constructor(private client: ApiClient) {}

  get(venueId: string): Promise<AgentAutonomySettings> {
    return this.client.getOne<AgentAutonomySettings>(AUTONOMY_PATH, { venueId });
  }

  update(
    venueId: string,
    settings: Partial<Record<AgentAutonomyTaskType, AgentAutonomyLevel>>
  ): Promise<AgentAutonomySettings> {
    return this.client.putOne<AgentAutonomySettings>(AUTONOMY_PATH, { venueId, settings });
  }
}
