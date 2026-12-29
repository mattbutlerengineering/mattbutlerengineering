import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import type { AccessToken, MintedAccessToken } from "@mbe/types";

const mint = vi.fn();
const revoke = vi.fn();
const refetch = vi.fn();
const tokensQuery = vi.hoisted(() => ({
  value: { data: undefined, isLoading: false, error: null } as {
    data: AccessToken[] | undefined;
    isLoading: boolean;
    error: Error | null;
  },
}));

vi.mock("../../hooks/useAccessTokens.js", () => ({
  useAccessTokens: () => ({ ...tokensQuery.value, refetch }),
  useMintAccessToken: () => mint,
  useRevokeAccessToken: () => ({ mutateAsync: revoke }),
}));

import { AccessTokensCard } from "./AccessTokensCard.js";

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const claudeToken: AccessToken = {
  id: "tok-1",
  name: "Claude Desktop",
  prefix: "mbe_pat_ab12",
  createdAt: "2026-11-01T10:00:00.000Z",
  lastUsedAt: "2026-11-20T10:00:00.000Z",
  expiresAt: "2027-02-01T10:00:00.000Z",
  write: false,
};
const idleToken: AccessToken = {
  id: "tok-2",
  name: "Laptop",
  prefix: "mbe_pat_cd34",
  createdAt: "2026-11-02T10:00:00.000Z",
  lastUsedAt: null,
  expiresAt: null,
  write: false,
};

const minted: MintedAccessToken = {
  ...claudeToken,
  id: "tok-3",
  name: "Cursor",
  prefix: "mbe_pat_ef56",
  token: "mbe_pat_ef56_fake",
};

function renderCard() {
  return render(
    <main>
      <AccessTokensCard />
    </main>
  );
}

describe("AccessTokensCard", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    tokensQuery.value = { data: [claudeToken, idleToken], isLoading: false, error: null };
    mint.mockResolvedValue(minted);
    revoke.mockResolvedValue(undefined);
  });

  it("states the scope plainly", () => {
    renderCard();
    expect(screen.getByRole("heading", { name: "Connect an AI assistant" })).toBeInTheDocument();
    expect(screen.getByText(/read-only/i)).toBeInTheDocument();
    expect(screen.getByText(/every venue you belong to/i)).toBeInTheDocument();
  });

  it("lists each token with its name, last use and expiry", () => {
    renderCard();
    const row = screen.getByRole("listitem", { name: "Claude Desktop" });
    expect(within(row).getByText(/mbe_pat_ab12/)).toBeInTheDocument();
    expect(within(row).getByText(/Last used/)).toBeInTheDocument();
    const idle = screen.getByRole("listitem", { name: "Laptop" });
    expect(within(idle).getByText(/Never used/)).toBeInTheDocument();
    expect(within(idle).getByText(/Never expires/)).toBeInTheDocument();
  });

  it("says when a token has expired (#14660)", () => {
    tokensQuery.value = {
      data: [{ ...claudeToken, expiresAt: "2026-01-15T12:00:00.000Z" }],
      isLoading: false,
      error: null,
    };
    renderCard();
    const row = screen.getByRole("listitem", { name: "Claude Desktop" });
    expect(within(row).getByText(/Expired Jan 15, 2026/)).toBeInTheDocument();
  });

  it("shows the plaintext once with a copy button and a one-time note", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderCard();

    await userEvent.type(screen.getByLabelText("Token name"), "Cursor");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));

    await waitFor(() => expect(screen.getByDisplayValue("mbe_pat_ef56_fake")).toBeInTheDocument());
    expect(mint).toHaveBeenCalledWith({ name: "Cursor", expiresInDays: 90, write: false });
    expect(screen.getByText(/won.t see this again/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Copy token" }));
    expect(writeText).toHaveBeenCalledWith("mbe_pat_ef56_fake");
    expect(await screen.findByRole("status")).toHaveTextContent("Copied");

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByDisplayValue("mbe_pat_ef56_fake")).not.toBeInTheDocument();
  });

  it("offers an unchecked 'make changes' checkbox with a plain, exact warning", () => {
    renderCard();
    const box = screen.getByRole("checkbox", { name: /^Allow this token to make changes/ });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(
      "The assistant can move a booking (date, time, table or party size) and pause or resume tables. It can do nothing else. Every change is logged."
    );
  });

  it("mints read-only by default, sending write false", async () => {
    renderCard();
    await userEvent.type(screen.getByLabelText("Token name"), "Cursor");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => expect(mint).toHaveBeenCalled());
    expect(mint).toHaveBeenCalledWith({ name: "Cursor", expiresInDays: 90, write: false });
  });

  it("mints with write true only when the box is ticked", async () => {
    renderCard();
    await userEvent.type(screen.getByLabelText("Token name"), "Cursor");
    await userEvent.click(
      screen.getByRole("checkbox", { name: /^Allow this token to make changes/ })
    );
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() =>
      expect(mint).toHaveBeenCalledWith({ name: "Cursor", expiresInDays: 90, write: true })
    );
  });

  it("shows each token's scope in the list", () => {
    tokensQuery.value = {
      data: [claudeToken, { ...idleToken, write: true }],
      isLoading: false,
      error: null,
    };
    renderCard();
    const readOnly = screen.getByRole("listitem", { name: "Claude Desktop" });
    expect(within(readOnly).getByText("Read only")).toBeInTheDocument();
    const writable = screen.getByRole("listitem", { name: "Laptop" });
    expect(within(writable).getByText("Can make changes")).toBeInTheDocument();
  });

  it("does not mint without a name", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(mint).not.toHaveBeenCalled();
  });

  it("revokes only after the confirm", async () => {
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Revoke Claude Desktop" }));
    expect(revoke).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("tok-1"));
  });

  it("explains a full token cap from the 409", async () => {
    mint.mockRejectedValue(Object.assign(new Error("Too many"), { statusCode: 409 }));
    renderCard();
    await userEvent.type(screen.getByLabelText("Token name"), "Eleventh");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You have reached the limit of active tokens. Revoke one to create another."
    );
  });

  it("offers a retry when the list fails to load", () => {
    tokensQuery.value = { data: undefined, isLoading: false, error: new Error("boom") };
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps the list on screen when a later refresh fails (#14862)", () => {
    tokensQuery.value = { data: [claudeToken], isLoading: false, error: new Error("offline") };
    renderCard();
    expect(screen.getByText(claudeToken.name)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh");
  });

  it("has no axe violations", async () => {
    const { container } = renderCard();
    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });

  it("ignores synchronous double-submit while minting a token", async () => {
    const resolvers: Array<(value: MintedAccessToken) => void> = [];
    mint.mockImplementation(
      () =>
        new Promise<MintedAccessToken>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderCard();

    await userEvent.type(screen.getByLabelText("Token name"), "Cursor");
    const btn = screen.getByRole("button", { name: "Create token" });
    act(() => {
      btn.click();
      btn.click();
    });

    expect(mint).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(minted);
    });
    expect(await screen.findByDisplayValue("mbe_pat_ef56_fake")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.type(screen.getByLabelText("Token name"), "Cursor 2");
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => expect(mint).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-click while revoking a token", async () => {
    const resolvers: Array<() => void> = [];
    revoke.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderCard();

    await userEvent.click(screen.getByRole("button", { name: "Revoke Claude Desktop" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirmBtn = within(dialog).getByRole("button", { name: "Revoke" });
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    expect(revoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!();
    });

    await userEvent.click(screen.getByRole("button", { name: "Revoke Laptop" }));
    const nextDialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(nextDialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledTimes(2));
  });
});
