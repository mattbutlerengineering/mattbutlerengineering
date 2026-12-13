import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { ChatHistory, type ChatHistoryProps } from "./ChatHistory";

const NOW = 1_700_000_200_000;
const CONVERSATIONS = [
  { id: "a", title: "Move the Chen party", updatedAt: NOW - 3_600_000 },
  { id: "b", title: "Pastry order", updatedAt: NOW - 60_000, pending: true },
];

function view(props: Partial<ChatHistoryProps> = {}) {
  return (
    <ChatHistory
      conversations={CONVERSATIONS}
      activeId="a"
      now={NOW}
      onOpen={() => {}}
      onNew={() => {}}
      onDelete={() => {}}
      {...props}
    />
  );
}

// color-contrast is covered by token-contrast.test.ts; jsdom cannot compute it.
const AXE = { rules: { "color-contrast": { enabled: false } } };

describe("ChatHistory accessibility", () => {
  it.each([
    ["ready", {}],
    ["empty", { conversations: [] }],
    ["loading", { state: "loading" as const, conversations: [] }],
    ["error with retry", { state: "error" as const, conversations: [], onRetry: () => {} }],
  ])("has no axe violations when %s", async (_name, props) => {
    const { container } = render(view(props));
    expect(await axe(container, AXE)).toHaveNoViolations();
  });

  it("has no axe violations while a delete is being confirmed, or a search has no match", async () => {
    const { container } = render(view());
    await userEvent.click(screen.getByRole("button", { name: "Delete chat: Pastry order" }));
    expect(await axe(container, AXE)).toHaveNoViolations();
    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(await axe(container, AXE)).toHaveNoViolations();
  });

  it("names each delete button without visible text that could mismatch it (#11967)", () => {
    render(view());
    const del = screen.getByRole("button", { name: "Delete chat: Pastry order" });
    expect(del.textContent).toBe("");
  });

  describe("styles", () => {
    const css = readFileSync(join(__dirname, "ChatHistory.module.css"), "utf8");
    const rule = (selector: string) =>
      new RegExp(`(?:^|\\n)\\${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

    it.each([".open", ".delete"])("%s is at least 44px tall", (selector) => {
      expect(rule(selector)).toMatch(/(min-)?block-size: 44px/);
    });

    it("uses only rialto tokens: no hex colors, physical sides or raw easing", () => {
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(css).not.toMatch(/\b(margin|padding)-(left|right)\b|\b(left|right):/);
      expect(css).not.toMatch(/cubic-bezier/);
      expect(css).not.toMatch(/font-size:\s+(?!var\(--rialto-text-|inherit)/);
    });

    it("fades in only through the animation the component gates on reduced motion", () => {
      expect(rule(".enter")).toContain("animation:");
    });
  });
});
