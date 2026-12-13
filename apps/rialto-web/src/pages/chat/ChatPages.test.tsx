import { beforeAll, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AgentDesignGuidePage } from "./AgentDesignGuidePage";
import { AgentLabelPage } from "./AgentLabelPage";
import { ContextChipPage } from "./ContextChipPage";
import { UndoToastPage } from "./UndoToastPage";
import { ChatPanelPage } from "./ChatPanelPage";
import { GenerativeUIPage } from "./GenerativeUIPage";
import { ProposalCardPage } from "./ProposalCardPage";
import { ResourceCardPage } from "./ResourceCardPage";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

const PAGES = [
  { name: "Agent Design Guide", Page: AgentDesignGuidePage },
  { name: "Chat Panel", Page: ChatPanelPage },
  { name: "Proposal Card", Page: ProposalCardPage },
  { name: "Resource Card", Page: ResourceCardPage },
  { name: "Generative UI", Page: GenerativeUIPage },
  { name: "Agent Label", Page: AgentLabelPage },
  { name: "Undo Toast", Page: UndoToastPage },
  { name: "Context Chip", Page: ContextChipPage },
] as const;

describe.each(PAGES)("$name page", ({ name, Page }) => {
  it("renders its title as the single h1", () => {
    render(<Page />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name })).toBeInTheDocument();
  });

  it("has Best practices and Anti-patterns sections", () => {
    render(<Page />);
    expect(screen.getByText("Best practices")).toBeInTheDocument();
    expect(screen.getByText("Anti-patterns")).toBeInTheDocument();
  });

  it("has an Accessibility section", () => {
    render(<Page />);
    expect(screen.getByText("Accessibility")).toBeInTheDocument();
  });
});

describe("Agent Design Guide page", () => {
  it("states the risk line for guest-facing effects", () => {
    render(<AgentDesignGuidePage />);
    const row = screen.getByRole("cell", { name: "Guest-facing effect" }).closest("tr");
    expect(row).toHaveTextContent(/always preview recipient and channel/i);
  });

  it("cites its sources", () => {
    render(<AgentDesignGuidePage />);
    expect(screen.getByText("Sources")).toBeInTheDocument();
    expect(screen.getAllByRole("link").length).toBeGreaterThanOrEqual(5);
  });
});
