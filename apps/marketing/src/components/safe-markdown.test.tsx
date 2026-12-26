import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import snapshot from "../data/shipped-features.json";
import { SafeMarkdown } from "./safe-markdown.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Text: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

const REPO_ISSUES = "https://github.com/mattbutlerengineering/mattbutlerengineering/issues";

function renderMarkdown(source: string) {
  return render(<SafeMarkdown source={source} />);
}

describe("SafeMarkdown", () => {
  it("renders nothing for blank evidence", () => {
    const { container } = renderMarkdown("  \n\t");
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a bulleted list with bold and inline code", () => {
    renderMarkdown("- **6 files** in `autopilot.ts`\n- second");
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector("strong")).toHaveTextContent("6 files");
    expect(items[0]?.querySelector("code")).toHaveTextContent("autopilot.ts");
    expect(items[0]?.textContent).not.toContain("**");
    expect(items[0]?.textContent).not.toContain("`");
    expect(items[1]).toHaveTextContent("second");
  });

  it("joins indented continuation lines into the current list item", () => {
    const { container } = renderMarkdown(
      "- **Chose SMS.** Rejected email\n  because it is **too\n    slow**.\n- second\n\tstill second\n\nAfter."
    );
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Chose SMS. Rejected email because it is too slow.",
      "second still second",
    ]);
    expect(items[0]?.querySelectorAll("strong")).toHaveLength(2);
    expect(container.querySelectorAll("ul")).toHaveLength(1);
    expect(screen.getByText("After.")).toBeInTheDocument();
  });

  it("formats bold that wraps inline code", () => {
    renderMarkdown("**`cost_usd` is null on all 675.**");
    const strong = document.querySelector("strong");
    expect(strong?.querySelector("code")).toHaveTextContent("cost_usd");
    expect(strong?.textContent).toBe("cost_usd is null on all 675.");
    expect(document.body.textContent).not.toContain("**");
  });

  it("keeps asterisks, issue numbers, and tags inside code literal", () => {
    renderMarkdown("See `*.stories.tsx` and `#6716` and `<script>`.");
    const code = document.querySelectorAll("code");
    expect(Array.from(code).map((node) => node.textContent)).toEqual([
      "*.stories.tsx",
      "#6716",
      "<script>",
    ]);
    expect(screen.queryByRole("link", { name: "#6716" })).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });

  it("links markdown urls and issue references, and leaves unsafe urls as text", () => {
    renderMarkdown(
      "See [docs](https://example.com/docs) and [home](/shipped) and #6716 but [bad](javascript:alert(1)) and [data](data:text/html,hi)."
    );
    const docs = screen.getByRole("link", { name: "docs" });
    expect(docs).toHaveAttribute("href", "https://example.com/docs");
    expect(docs).toHaveAttribute("target", "_blank");
    expect(docs).toHaveAttribute("rel", "noopener noreferrer");
    const home = screen.getByRole("link", { name: "home" });
    expect(home).toHaveAttribute("href", "/shipped");
    expect(home).not.toHaveAttribute("target");
    const issue = screen.getByRole("link", { name: "#6716" });
    expect(issue).toHaveAttribute("href", `${REPO_ISSUES}/6716`);
    expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect(screen.queryByRole("link", { name: "data" })).toBeNull();
    expect(document.body.textContent).toContain("javascript:alert(1)");
    expect(document.body.textContent).toContain("data:text/html,hi");
    expect(document.querySelector('a[href^="javascript:"], a[href^="data:"]')).toBeNull();
  });

  it("renders emphasis and leaves an unclosed bold marker as text", () => {
    renderMarkdown("explain *why* this is **not closed");
    expect(document.querySelector("em")).toHaveTextContent("why");
    expect(document.body.textContent).toContain("**not closed");
    expect(document.querySelector("strong")).toBeNull();
  });

  it("does not inject raw HTML", () => {
    const { container } = renderMarkdown(
      '<img src="x" onerror="alert(1)"><script>alert(1)</script>'
    );
    expect(container.querySelector("img, script, iframe, object, embed")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    expect(container.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });

  it("formats every committed proposal without injecting markup", () => {
    const evidences = snapshot.features
      .map((feature) => feature.proposalEvidence)
      .filter((evidence): evidence is string => evidence !== null);
    expect(evidences.length).toBeGreaterThan(0);
    for (const evidence of evidences) {
      const { container, unmount } = renderMarkdown(evidence);
      expect(container.querySelector("img, script, iframe, object, embed, svg")).toBeNull();
      expect(container.querySelector("[onerror], [onload], [onclick]")).toBeNull();
      for (const anchor of container.querySelectorAll("a")) {
        const href = anchor.getAttribute("href") ?? "";
        expect(href).toMatch(/^(https?:\/\/|\/(?!\/))/);
        expect(href.startsWith("javascript:")).toBe(false);
      }
      const outsideCode = textOutsideCode(container);
      expect(outsideCode).not.toContain("**");
      expect(outsideCode).not.toContain("`");
      if (/^[-*] /m.test(evidence)) {
        expect(container.querySelector("ul")).not.toBeNull();
      }
      unmount();
    }
  });
});

function textOutsideCode(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  for (const code of clone.querySelectorAll("code")) code.remove();
  return clone.textContent ?? "";
}
