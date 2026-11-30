import type { TeamRole, VenueTeam } from "@mbe/types";
import { venueTeamEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Settings → Team: members' Manager / Host roles and the Host emergency-close
 * grant. Paths match `services/reservations/src/routes/venue-team.ts`.
 */
export class VenueTeamClient {
  constructor(private client: ApiClient) {}

  async get(venueId: string): Promise<VenueTeam> {
    return (await this.client.call(venueTeamEndpoints.get, { params: { id: venueId } })).data;
  }

  /** Needs Manager. A 409 means the change would leave the venue with no Manager. */
  async setRole(
    venueId: string,
    userSub: string,
    role: TeamRole
  ): Promise<{ userSub: string; role: TeamRole }> {
    const { data } = await this.client.call(venueTeamEndpoints.setRole, {
      params: { id: venueId, userSub },
      body: { role },
    });
    return data;
  }

  /** Needs Manager. Resolves to the stored grant. */
  async setHostEmergencyClose(venueId: string, enabled: boolean): Promise<boolean> {
    const { data } = await this.client.call(venueTeamEndpoints.setHostEmergencyClose, {
      params: { id: venueId },
      body: { hostEmergencyClose: enabled },
    });
    return data.hostEmergencyClose;
  }
}
