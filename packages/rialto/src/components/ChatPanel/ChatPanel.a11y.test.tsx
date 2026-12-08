import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect } from "vitest";
import { ChatPanel } from "./ChatPanel";

const proposal = {
  type: "action_request",
  actionId: "a1",
  toolName: "create_reservation",
  toolInput: { partySize: 4 },
  fields: [{ field: "partySize", kind: "partySize", label: "Party size", value: 4 }],
};

async function renderWithProposal(standalone: boolean) {
  const user = userEvent.setup();
  render(
    <ChatPanel
      standalone={standalone}
      onClose={() => {}}
      api="/api/gen/agent"
      stream={async function* () {
        yield proposal;
      }}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
    />
  );
  await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Book{Enter}");
  await screen.findByRole("button", { name: "Confirm action" });
}

const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");
const rule = (selector: string) =>
  new RegExp(`(?:^|\\n)\\${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

describe("ChatPanel accessibility (#11442)", () => {
  it.each([".confirmButton", ".sendButton"])(
    "%s puts the on-accent text token on the accent fill",
    (selector) => {
      expect(rule(selector)).toContain("color: var(--rialto-text-on-accent)");
    }
  );

  it("lets the keyboard focus and scroll the message log", () => {
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={async function* () {}}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    const log = screen.getByRole("log", { name: "Chat" });
    expect(log).toHaveAttribute("tabindex", "0");
    expect(css).toMatch(/\.messages:focus-visible \{[^}]*--rialto-shadow-focus/);
  });

  it("titles a card one level under the page heading on a standalone panel", async () => {
    await renderWithProposal(true);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Create reservation");
  });

  it("titles a card one level under the drawer's title in the drawer", async () => {
    await renderWithProposal(false);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Create reservation");
  });
});
