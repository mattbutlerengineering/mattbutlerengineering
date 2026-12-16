import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { PartyInviteCard } from "./PartyInviteCard.js";

/**
 * The real public client, not a mocked `createManagedInvite`. The confirmation
 * screen hands this card the manage token from the booking response; both the
 * summary read and the invite mint must send that token as
 * `Authorization: Bearer`, which is the request the live API rejected.
 */
const MANAGE_TOKEN = "manage-token-from-booking";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function authorizationOf(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get("authorization");
}

describe("PartyInviteCard manage-token request", () => {
  const fetchMock = vi.fn();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the booking manage token as Bearer on the invite read and create", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return json({ data: { inviteToken: "venue_1.secret" } }, 201);
      }
      return json({ data: { invited: false, confirmed: 0, declined: 0, partySize: 4 } });
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<PartyInviteCard token={MANAGE_TOKEN} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const summary = fetchMock.mock.calls.find((call) => call[1]?.method === "GET");
    expect(summary).toBeDefined();
    expect(String(summary![0])).toContain("/public/v1/reservations/manage/invite");
    expect(String(summary![0])).not.toContain(MANAGE_TOKEN);
    expect(authorizationOf(summary![1])).toBe(`Bearer ${MANAGE_TOKEN}`);

    fireEvent.click(screen.getByRole("button", { name: "Invite your party" }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const created = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
    expect(created).toBeDefined();
    expect(String(created![0])).toContain("/public/v1/reservations/manage/invite");
    expect(String(created![0])).not.toContain(MANAGE_TOKEN);
    expect(authorizationOf(created![1])).toBe(`Bearer ${MANAGE_TOKEN}`);
    expect(String(writeText.mock.calls[0]![0])).toContain("/i/venue_1.secret");
    expect(String(writeText.mock.calls[0]![0])).not.toContain(MANAGE_TOKEN);
  });
});
