import { describe, it, expect, vi } from "vitest";
import { guestAgentTokenEndpoints } from "@mbe/types";
import { GuestAgentTokensClient } from "./guest-agent-tokens.js";
import type { ApiClient } from "./client.js";

describe("GuestAgentTokensClient", () => {
  it("lists tokens via guestAgentTokenEndpoints.list", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: [{ id: "gat_1", auditCount: 2 }] });
    const client = new GuestAgentTokensClient({ call } as unknown as ApiClient);

    const result = await client.list("manage_tok");

    expect(call).toHaveBeenCalledWith(guestAgentTokenEndpoints.list, {
      params: { token: "manage_tok" },
    });
    expect(result).toEqual([{ id: "gat_1", auditCount: 2 }]);
  });

  it("mints a token via guestAgentTokenEndpoints.mint", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: { id: "gat_1", token: "mbe_gat_abc" } });
    const client = new GuestAgentTokensClient({ call } as unknown as ApiClient);
    const input = {
      label: "Assistant",
      maxPartySize: 4,
      maxDepositCents: 0,
      shareDietary: false,
      allowCancel: false,
    };

    const result = await client.mint("manage_tok", input);

    expect(call).toHaveBeenCalledWith(guestAgentTokenEndpoints.mint, {
      params: { token: "manage_tok" },
      body: input,
    });
    expect(result).toEqual({ id: "gat_1", token: "mbe_gat_abc" });
  });

  it("revokes a token via guestAgentTokenEndpoints.revoke", async () => {
    const call = vi.fn().mockResolvedValueOnce(undefined);
    const client = new GuestAgentTokensClient({ call } as unknown as ApiClient);

    await client.revoke("manage_tok", "gat_1");

    expect(call).toHaveBeenCalledWith(guestAgentTokenEndpoints.revoke, {
      params: { token: "manage_tok", id: "gat_1" },
    });
  });
});
