import type {
  AccessToken,
  CreateAccessTokenRequest,
  CurrentAccessToken,
  MintedAccessToken,
} from "@mbe/types";
import { accessTokenEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Settings → Access tokens: a user's personal access tokens for remote MCP
 * clients. Each method runs the endpoint definition the route in
 * `services/reservations/src/routes/access-tokens.ts` is registered from.
 */
export class AccessTokensClient {
  constructor(private client: ApiClient) {}

  async list(): Promise<AccessToken[]> {
    return (await this.client.call(accessTokenEndpoints.list, {})).data;
  }

  /** The plaintext `token` in the result is shown once; it cannot be fetched again. A 409 means the 10-token cap is reached. */
  async mint(input: CreateAccessTokenRequest): Promise<MintedAccessToken> {
    return (await this.client.call(accessTokenEndpoints.mint, { body: input })).data;
  }

  async revoke(id: string): Promise<void> {
    await this.client.call(accessTokenEndpoints.revoke, { params: { id } });
  }

  /** The scope of the personal access token this client presents (404 for a session caller). */
  async current(): Promise<CurrentAccessToken> {
    return (await this.client.call(accessTokenEndpoints.current, {})).data;
  }
}
