import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect } from "vitest";
import { within } from "@testing-library/react";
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
  it("gives every toolbar button a 44px touch height (#15335)", () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.newChat \{\s*min-block-size: 44px;/);
    for (const button of ["toolbarButton", "incognitoToggle"]) {
      expect(css).toMatch(new RegExp(`\\.${button}[^{}]*\\{\\s*composes: newChat;`));
    }
  });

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
    const log = screen.getByRole("group", { name: "Chat" });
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

describe("ChatPanel streaming announcements (#11999)", () => {
  /** A stream that stays open until `release` runs, so a test can look mid-reply. */
  function heldStream() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream = async function* () {
      yield { type: "text", content: "Friday is " };
      await gate;
      yield { type: "text", content: "fully booked." };
    };
    return { stream, release };
  }

  function renderPanel(stream: () => AsyncIterable<unknown>) {
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
  }

  it("does not make the message list a live region", () => {
    renderPanel(async function* () {});
    const list = screen.getByRole("group", { name: "Chat" });
    expect(list).not.toHaveAttribute("aria-live");
    expect(screen.queryByRole("log")).not.toBeInTheDocument();
  });

  it("has one status region from the start, and it is empty", () => {
    renderPanel(async function* () {});
    const regions = screen.getAllByRole("status");
    expect(regions).toHaveLength(1);
    expect(regions[0]).toBeEmptyDOMElement();
  });

  it("says a reply is being generated while text streams, without repeating the partial text", async () => {
    const user = userEvent.setup();
    const { stream, release } = heldStream();
    renderPanel(stream);
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Friday?{Enter}");
    const status = await screen.findByRole("status");
    await screen.findByText("Friday is");
    expect(status).toHaveTextContent("Generating reply");
    expect(status).not.toHaveTextContent("Friday is");
    release();
    await screen.findByText("Friday is fully booked.");
    await within(status).findByText("Reply ready");
  });

  it("announces that the reply is ready, once, when streaming ends", async () => {
    const user = userEvent.setup();
    const { stream, release } = heldStream();
    renderPanel(stream);
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Friday?{Enter}");
    await screen.findByText("Friday is");
    release();
    const status = screen.getByRole("status");
    await within(status).findByText("Reply ready");
    expect(status).not.toHaveTextContent("Generating reply");
    expect(screen.getAllByText("Friday is fully booked.")).toHaveLength(1);
  });

  it("names each message by speaker", async () => {
    const user = userEvent.setup();
    renderPanel(async function* () {
      yield { type: "text", content: "Hello there." };
    });
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Hi{Enter}");
    const agent = await screen.findByRole("article", { name: "Agent said" });
    expect(agent).toHaveTextContent("Hello there.");
    expect(screen.getByRole("article", { name: "You said" })).toHaveTextContent("Hi");
  });

  it.each([
    [
      "a question",
      {
        type: "question",
        id: "q1",
        prompt: "Lunch or dinner?",
        options: [
          { value: "l", label: "Lunch" },
          { value: "d", label: "Dinner" },
        ],
      },
    ],
    [
      "a resource card",
      {
        type: "resource_card",
        cardId: "c1",
        toolName: "get_covers",
        title: "Covers",
        fields: [{ field: "covers", kind: "number", label: "Covers", value: 4 }],
      },
    ],
  ])("announces that the reply is ready when it is only %s, with no text", async (_name, line) => {
    const user = userEvent.setup();
    renderPanel(async function* () {
      yield line;
    });
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Hi{Enter}");
    expect(await within(screen.getByRole("status")).findByText("Reply ready")).toBeInTheDocument();
  });

  it("says nothing stale when a turn is stopped before any reply", async () => {
    const user = userEvent.setup();
    renderPanel(async function* () {
      await new Promise(() => {});
      yield* [];
    });
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Hi{Enter}");
    await user.click(await screen.findByRole("button", { name: "Stop" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
