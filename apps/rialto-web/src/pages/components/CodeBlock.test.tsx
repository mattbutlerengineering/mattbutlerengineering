import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CodeBlock } from "./CodeBlock.js";

const SAMPLE = `<ChatPanel
  api="/api/gen/agent"
  stream={streamNdjson}
/>`;

describe("CodeBlock", () => {
  it("shows the code exactly as given", () => {
    render(<CodeBlock>{SAMPLE}</CodeBlock>);
    expect(screen.getByText(/stream=\{streamNdjson\}/)).toBeInTheDocument();
  });

  it("is a named, keyboard-focusable group so a wide sample can be scrolled without a mouse", () => {
    render(<CodeBlock>{SAMPLE}</CodeBlock>);
    const block = screen.getByRole("group", { name: "Code sample" });
    expect(block).toHaveAttribute("tabindex", "0");
  });

  it("takes a more specific name", () => {
    render(<CodeBlock label="ChatPanel usage">{SAMPLE}</CodeBlock>);
    expect(screen.getByRole("group", { name: "ChatPanel usage" })).toBeInTheDocument();
  });

  it("is not a landmark, so several samples on one page do not repeat a region", () => {
    render(
      <>
        <CodeBlock>{SAMPLE}</CodeBlock>
        <CodeBlock>{SAMPLE}</CodeBlock>
      </>
    );
    expect(screen.queryAllByRole("region")).toHaveLength(0);
    expect(screen.getAllByRole("group", { name: "Code sample" })).toHaveLength(2);
  });
});
