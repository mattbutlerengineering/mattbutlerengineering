import { beforeAll, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AgentActivityPage } from "./AgentActivityPage";
import { AgentDesignGuidePage } from "./AgentDesignGuidePage";
import { AgentLabelPage } from "./AgentLabelPage";
import { ContextChipPage } from "./ContextChipPage";
import { ChatHistoryPage } from "./ChatHistoryPage";
import { UndoToastPage } from "./UndoToastPage";
import { ChatPanelPage } from "./ChatPanelPage";
import { FieldDiffPage } from "./FieldDiffPage";
import { ChoiceCardPage } from "./ChoiceCardPage";
import { FollowUpChipsPage } from "./FollowUpChipsPage";
import { PromptStartersPage } from "./PromptStartersPage";
import { GenerativeUIPage } from "./GenerativeUIPage";
import { PlanPreviewPage } from "./PlanPreviewPage";
import { ProposalCardPage } from "./ProposalCardPage";
import { ResourceCardPage } from "./ResourceCardPage";
import { SourceChipPage } from "./SourceChipPage";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

const PAGES = [
  { name: "Agent Design Guide", Page: AgentDesignGuidePage },
  { name: "Chat Panel", Page: ChatPanelPage },
  { name: "Proposal Card", Page: ProposalCardPage },
  { name: "Resource Card", Page: ResourceCardPage },
  { name: "Generative UI", Page: GenerativeUIPage },
  { name: "Field Diff", Page: FieldDiffPage },
  { name: "Source Chip", Page: SourceChipPage },
  { name: "Prompt Starters", Page: PromptStartersPage },
  { name: "Follow Up Chips", Page: FollowUpChipsPage },
  { name: "Choice Card", Page: ChoiceCardPage },
  { name: "Agent Activity", Page: AgentActivityPage },
  { name: "Plan Preview", Page: PlanPreviewPage },
  { name: "Agent Label", Page: AgentLabelPage },
  { name: "Undo Toast", Page: UndoToastPage },
  { name: "Context Chip", Page: ContextChipPage },
  { name: "Chat History", Page: ChatHistoryPage },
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

describe("Chat Panel page stream events", () => {
  it("documents the suggestions and question events", () => {
    render(<ChatPanelPage />);
    expect(screen.getAllByText("suggestions").length).toBeGreaterThan(0);
    expect(screen.getAllByText("question").length).toBeGreaterThan(0);
  });

  it("offers starter cards in the demo", () => {
    render(<ChatPanelPage />);
    expect(screen.getByRole("group", { name: "Ways to start" })).toBeInTheDocument();
  });
});

describe("Chat History page landmarks", () => {
  it("gives every demo region a unique name", () => {
    render(<ChatHistoryPage />);
    const names = screen
      .getAllByRole("region")
      .map((el) => el.getAttribute("aria-label"))
      .filter((n): n is string => n !== null && n.startsWith("Chat history"));
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(names.length);
  });
});
