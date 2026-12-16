import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { CASE_STUDY } from "../data/case-studies/chat-fills-forms.js";
import { WorkChatFillsFormsPage } from "./WorkChatFillsFormsPage.js";

const renderPage = () =>
  render(
    <RialtoProvider vibe="presenting">
      <WorkChatFillsFormsPage />
    </RialtoProvider>
  );

const CRAFT_TOPICS = [
  "Four locales",
  "Accessibility",
  "When the chat is wrong",
  "Reduced motion",
  "Light and dark",
];

describe("WorkChatFillsFormsPage", () => {
  it("has one h1 and the story sections in order", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "The problem",
      "Shaping it",
      "Building it",
      "The craft that usually gets skipped",
      "Where it stands",
    ]);
  });

  it("covers each craft topic with a link to the file that guards it", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(
      CRAFT_TOPICS
    );
    for (const topic of CRAFT_TOPICS) {
      const section = screen.getByRole("region", { name: topic });
      const guard = within(section).getByRole("link", { name: /^guarded by/i });
      expect(guard.getAttribute("href")).toContain(
        "github.com/mattbutlerengineering/mattbutlerengineering/blob/main/"
      );
    }
  });

  it("names guard files that exist in the repo", () => {
    for (const topic of CASE_STUDY.craft.topics) {
      const file = topic.guard.href.split("/blob/main/")[1] ?? "";
      expect(existsSync(resolve(process.cwd(), "../..", file)), file).toBe(true);
    }
  });

  it("shows the feature with a described screenshot that exists", () => {
    renderPage();
    const image = screen.getByRole("img", { name: /new reservation dialog/i });
    const file = resolve(process.cwd(), "public", `.${image.getAttribute("src")}`);
    expect(existsSync(file), file).toBe(true);
  });

  it("links to the live pieces", () => {
    renderPage();
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/rialto/components/agent-design-guide",
        "/hospitality/?ref=marketing",
      ])
    );
  });
});
