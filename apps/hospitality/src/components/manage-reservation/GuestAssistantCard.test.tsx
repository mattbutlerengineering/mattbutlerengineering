import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { axe } from "vitest-axe";
import { ApiClientError } from "@mbe/api-client";
import type { GuestAgentTokenListItem, MintedGuestAgentToken } from "@mbe/types";
import { GuestAssistantCard } from "./GuestAssistantCard.js";
import enUS from "../../i18n/catalogs/en-US.json";
import { localeRuntime } from "../../i18n/runtime.js";

const listTokens = vi.fn();
const mintToken = vi.fn();
const revokeToken = vi.fn();

vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({
    guestAgentTokens: {
      list: listTokens,
      mint: mintToken,
      revoke: revokeToken,
    },
  }),
}));

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const activeItem: GuestAgentTokenListItem = {
  id: "gat_1",
  venueId: "ven_1",
  guestId: "gst_1",
  prefix: "mbe_gat_abcd",
  label: "Claude Desktop",
  maxPartySize: 4,
  maxDepositCents: 10_000,
  shareDietary: true,
  allowCancel: false,
  expiresAt: "2027-01-15T00:00:00.000Z",
  revokedAt: null,
  lastUsedAt: "2026-12-20T18:30:00.000Z",
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-20T18:30:00.000Z",
  auditCount: 3,
};

const revokedItem: GuestAgentTokenListItem = {
  ...activeItem,
  id: "gat_2",
  prefix: "mbe_gat_efgh",
  label: "Old Assistant",
  allowCancel: true,
  shareDietary: false,
  lastUsedAt: null,
  revokedAt: "2026-12-22T09:00:00.000Z",
};

const mintedResponse: MintedGuestAgentToken = {
  ...activeItem,
  id: "gat_new",
  prefix: "mbe_gat_wxyz",
  label: "My ChatGPT",
  maxPartySize: 6,
  maxDepositCents: 5_000,
  shareDietary: true,
  allowCancel: true,
  lastUsedAt: null,
  revokedAt: null,
  token: "mbe_gat_wxyz_super_secret_plaintext_token",
};

function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

function futureDateString(daysFromNow: number): string {
  const date = new Date(Date.now() + daysFromNow * 86_400_000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** The card starts folded to one closed row when the guest has no active connection (#15402). */
function openCard(heading: string = enUS.manageReservation.assistant.heading) {
  fireEvent.click(screen.getByRole("button", { name: heading }));
}

/** The form sits behind "Set up a connection" (mbe-ui-studio); open it before filling it in. */
function openForm() {
  fireEvent.click(screen.getByRole("button", { name: enUS.manageReservation.assistant.open }));
}

describe("GuestAssistantCard", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await localeRuntime.changeLocale("en-US");
    listTokens.mockResolvedValue([]);
    mintToken.mockResolvedValue(mintedResponse);
    revokeToken.mockResolvedValue(undefined);
    setClipboard(vi.fn().mockResolvedValue(undefined));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("collapses to one closed row by default when the guest has no active connection (#15402)", async () => {
    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    const trigger = screen.getByRole("button", {
      name: enUS.manageReservation.assistant.heading,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const open = await screen.findByRole("button", {
      name: enUS.manageReservation.assistant.open,
    });
    expect(screen.queryByLabelText("Connection name")).toBeNull();

    fireEvent.click(open);

    await waitFor(() => expect(screen.getByLabelText("Connection name")).toHaveFocus());
    expect(
      screen.queryByRole("button", { name: enUS.manageReservation.assistant.open })
    ).toBeNull();
  });

  it("stays collapsed when the guest only has revoked connections (#15402)", async () => {
    listTokens.mockResolvedValue([revokedItem]);
    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    const trigger = screen.getByRole("button", {
      name: enUS.manageReservation.assistant.heading,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("says when a connection has expired (#14660)", async () => {
    listTokens.mockResolvedValue([{ ...activeItem, expiresAt: "2026-01-15T12:00:00.000Z" }]);
    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );
    const row = await screen.findByTestId("guest-assistant-item-gat_1");
    expect(within(row).getByText(/Expired Jan 15, 2026/)).toBeInTheDocument();
  });

  it("lists active and revoked connections with prefix, scopes, last-used, and 1-tap revoke only on active", async () => {
    listTokens.mockResolvedValue([activeItem, revokedItem]);

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    const activeRow = await screen.findByTestId("guest-assistant-item-gat_1");
    expect(within(activeRow).getByText("Claude Desktop")).toBeInTheDocument();
    expect(within(activeRow).getByText(/mbe_gat_abcd/)).toBeInTheDocument();
    expect(within(activeRow).getByText("Up to 4 guests")).toBeInTheDocument();
    expect(within(activeRow).getByText("Max deposit $100.00")).toBeInTheDocument();
    expect(within(activeRow).getByText("Dietary info shared")).toBeInTheDocument();
    expect(within(activeRow).getByText("Cannot cancel")).toBeInTheDocument();
    expect(within(activeRow).getByText(/Last used/i)).toBeInTheDocument();
    expect(
      within(activeRow).getByRole("button", { name: "Revoke Claude Desktop" })
    ).toBeInTheDocument();

    const revokedRow = screen.getByTestId("guest-assistant-item-gat_2");
    expect(within(revokedRow).getByText("Old Assistant")).toBeInTheDocument();
    expect(within(revokedRow).getByText("Revoked")).toBeInTheDocument();
    expect(within(revokedRow).getByText(/Never used/i)).toBeInTheDocument();
    expect(within(revokedRow).queryByRole("button", { name: /Revoke/i })).toBeNull();
  });

  it("configures scopes, mints a token, reveals plaintext and MCP JSON config once, and clears secret on Done", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    await screen.findByText(enUS.manageReservation.assistant.list.empty);

    openForm();

    fireEvent.change(screen.getByLabelText("Connection name"), {
      target: { value: "My ChatGPT" },
    });
    fireEvent.change(screen.getByLabelText("Max party size"), {
      target: { value: "6" },
    });
    fireEvent.change(screen.getByLabelText("Max deposit ($)"), {
      target: { value: "12,50" },
    });
    fireEvent.change(screen.getByLabelText(/Expiration date/i), {
      target: { value: futureDateString(30) },
    });
    fireEvent.click(screen.getByRole("switch", { name: "Share dietary preferences" }));
    fireEvent.click(screen.getByRole("switch", { name: "Allow cancellations" }));
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));

    const secretPanel = await screen.findByTestId("guest-assistant-secret");
    expect(mintToken).toHaveBeenCalledTimes(1);
    const [calledToken, calledBody] = mintToken.mock.calls[0]!;
    expect(calledToken).toBe("manage-tok");
    expect(calledBody).toMatchObject({
      label: "My ChatGPT",
      maxPartySize: 6,
      maxDepositCents: 1250,
      shareDietary: true,
      allowCancel: true,
    });
    expect(calledBody.expiresInDays).toBeGreaterThanOrEqual(29);
    expect(calledBody.expiresInDays).toBeLessThanOrEqual(31);

    expect(within(secretPanel).getByText(/won't be shown again/i)).toBeInTheDocument();
    const tokenInput = within(secretPanel).getByLabelText("Access token") as HTMLInputElement;
    expect(tokenInput.value).toBe(mintedResponse.token);

    const configArea = within(secretPanel).getByLabelText(
      "MCP configuration"
    ) as HTMLTextAreaElement;
    const parsedConfig = JSON.parse(configArea.value) as {
      mcpServers: { "mbe-guest": { url: string; headers: { Authorization: string } } };
    };
    expect(parsedConfig.mcpServers["mbe-guest"].url).toContain("/api/gen/guest-mcp");
    expect(parsedConfig.mcpServers["mbe-guest"].headers.Authorization).toBe(
      `Bearer ${mintedResponse.token}`
    );

    fireEvent.click(within(secretPanel).getByRole("button", { name: "Copy MCP config" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(configArea.value));
    expect(within(secretPanel).getByText("MCP configuration copied")).toBeInTheDocument();

    fireEvent.click(within(secretPanel).getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("guest-assistant-secret")).toBeNull();
    expect(screen.queryByDisplayValue(mintedResponse.token)).toBeNull();
  });

  it("clears the plaintext token when unmounted while the secret reveal is open", async () => {
    const { unmount } = render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    await screen.findByText(enUS.manageReservation.assistant.list.empty);
    openForm();
    fireEvent.change(screen.getByLabelText("Connection name"), {
      target: { value: "My ChatGPT" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));
    await screen.findByTestId("guest-assistant-secret");

    unmount();
    expect(screen.queryByDisplayValue(mintedResponse.token)).toBeNull();
  });

  it("falls back to selectable text without unhandled rejection when clipboard copy rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    setClipboard(writeText);

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    await screen.findByText(enUS.manageReservation.assistant.list.empty);
    openForm();
    fireEvent.change(screen.getByLabelText("Connection name"), {
      target: { value: "My ChatGPT" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));

    const secretPanel = await screen.findByTestId("guest-assistant-secret");
    fireEvent.click(within(secretPanel).getByRole("button", { name: "Copy token" }));

    const copyAlertTitle = await within(secretPanel).findByText("Copy failed");
    expect(copyAlertTitle.closest('[role="alert"]')?.textContent).toMatch(/Select the text/i);
    const tokenInput = within(secretPanel).getByLabelText("Access token") as HTMLInputElement;
    expect(document.activeElement).toBe(tokenInput);
  });

  it("revokes an active token in 1 tap and marks it revoked", async () => {
    listTokens.mockResolvedValue([activeItem]);

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    const revokeBtn = await screen.findByRole("button", { name: "Revoke Claude Desktop" });
    fireEvent.click(revokeBtn);

    await waitFor(() => expect(revokeToken).toHaveBeenCalledWith("manage-tok", "gat_1"));
    const row = screen.getByTestId("guest-assistant-item-gat_1");
    await waitFor(() => expect(within(row).getByText("Revoked")).toBeInTheDocument());
    expect(within(row).queryByRole("button", { name: "Revoke Claude Desktop" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/revoked/i);
  });

  it("shows an error alert and leaves token active when revoke fails", async () => {
    listTokens.mockResolvedValue([activeItem]);
    revokeToken.mockRejectedValueOnce(
      new ApiClientError({
        type: "about:blank",
        title: "Server error",
        status: 500,
        detail: "boom",
      })
    );

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    const revokeBtn = await screen.findByRole("button", { name: "Revoke Claude Desktop" });
    fireEvent.click(revokeBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Claude Desktop/);
    expect(screen.getByRole("button", { name: "Revoke Claude Desktop" })).toBeInTheDocument();
  });

  it("renders nothing for a link too old to manage connections (#14303)", async () => {
    listTokens.mockRejectedValueOnce(
      new ApiClientError({
        type: "about:blank",
        title: "Token Expired",
        status: 410,
        detail: "This manage link has expired",
      } as never)
    );

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(screen.queryByTestId("guest-assistant-card")).toBeNull());
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing when the reservation has no linked guest profile", async () => {
    listTokens.mockRejectedValueOnce(
      new ApiClientError({
        type: "urn:mbe:problem:guest-profile-required",
        title: "Guest Profile Required",
        status: 400,
        detail: "No guest profile linked",
        code: "GUEST_PROFILE_REQUIRED",
      } as never)
    );

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(screen.queryByTestId("guest-assistant-card")).toBeNull());
    expect(screen.queryByRole("button", { name: "Create connection" })).toBeNull();
  });

  it("still surfaces other load errors", async () => {
    listTokens.mockRejectedValueOnce(
      new ApiClientError({ type: "about:blank", title: "Server", status: 500, detail: "boom" })
    );

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    expect(
      await screen.findByText(enUS.manageReservation.assistant.errors.loadTitle)
    ).toBeInTheDocument();
    expect(screen.getByTestId("guest-assistant-card")).toBeInTheDocument();
  });

  it("shows limit-reached error on HTTP 409 when minting", async () => {
    mintToken.mockRejectedValueOnce(
      new ApiClientError({ type: "about:blank", title: "Conflict", status: 409, detail: "max" })
    );

    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    await screen.findByText(enUS.manageReservation.assistant.list.empty);
    openForm();
    fireEvent.change(screen.getByLabelText("Connection name"), {
      target: { value: "Sixth assistant" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(enUS.manageReservation.assistant.errors.limitReached);
  });

  it("validates required label before calling mint", async () => {
    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );

    await waitFor(() => expect(listTokens).toHaveBeenCalledTimes(1));
    openCard();
    await screen.findByText(enUS.manageReservation.assistant.list.empty);
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(enUS.manageReservation.assistant.form.labelRequired);
    expect(mintToken).not.toHaveBeenCalled();
  });

  it("renders cleanly with no axe violations", async () => {
    listTokens.mockResolvedValue([activeItem]);
    const { container } = render(
      <main>
        <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
      </main>
    );

    await screen.findByText("Claude Desktop");
    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });

  it("renders localized copy in es-MX and fr-CA without falling back to English", async () => {
    await localeRuntime.changeLocale("es-MX");
    const { unmount } = render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );
    expect(
      await screen.findByRole("heading", { name: "Conecta tu asistente de IA" })
    ).toBeInTheDocument();
    openCard("Conecta tu asistente de IA");
    fireEvent.click(screen.getByRole("button", { name: "Configurar una conexión" }));
    expect(screen.getByRole("button", { name: "Crear conexión" })).toBeInTheDocument();
    unmount();

    await localeRuntime.changeLocale("fr-CA");
    render(
      <GuestAssistantCard token="manage-tok" ianaTimezone="America/New_York" currencyCode="USD" />
    );
    expect(
      await screen.findByRole("heading", { name: "Connectez votre assistant IA" })
    ).toBeInTheDocument();
    openCard("Connectez votre assistant IA");
    fireEvent.click(screen.getByRole("button", { name: "Configurer une connexion" }));
    expect(screen.getByRole("button", { name: "Créer la connexion" })).toBeInTheDocument();
  });
});
