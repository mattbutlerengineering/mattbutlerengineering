import type {
  CreateGuestAgentTokenRequest,
  GuestAgentTokenListItem,
  MintedGuestAgentToken,
} from "@mbe/types";
import { guestAgentTokenEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Guest-facing management client for mandate-scoped `mbe_gat_...` agent tokens
 * (#13690), authenticated by a verified reservation manage token.
 */
export class GuestAgentTokensClient {
  constructor(private client: ApiClient) {}

  async list(manageToken: string): Promise<GuestAgentTokenListItem[]> {
    return (
      await this.client.call(guestAgentTokenEndpoints.list, { params: { token: manageToken } })
    ).data;
  }

  /** Plaintext `token` is returned once and cannot be fetched again. */
  async mint(
    manageToken: string,
    input: CreateGuestAgentTokenRequest
  ): Promise<MintedGuestAgentToken> {
    return (
      await this.client.call(guestAgentTokenEndpoints.mint, {
        params: { token: manageToken },
        body: input,
      })
    ).data;
  }

  async revoke(manageToken: string, id: string): Promise<void> {
    await this.client.call(guestAgentTokenEndpoints.revoke, {
      params: { token: manageToken, id },
    });
  }
}
