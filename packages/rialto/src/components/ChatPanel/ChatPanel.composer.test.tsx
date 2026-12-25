import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect } from "vitest";
import { ChatPanel } from "./ChatPanel";

const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");

function renderComposer() {
  const user = userEvent.setup();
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
  const input = screen.getByRole("textbox", { name: /chat input/i });
  /** The hidden copy of the text that gives the composer its height. */
  const sizer = () => input.parentElement?.getAttribute("data-sizer");
  return { user, input, sizer };
}

// jsdom has no layout, so these pin what makes the box grow: a hidden copy of the text shares
// the textarea's grid cell and type, and the cell is as tall as the copy.
describe("ChatPanel composer height (#11443)", () => {
  it("sizes the composer from everything typed", async () => {
    const { user, input, sizer } = renderComposer();
    await user.type(input, "one{Shift>}{Enter}{/Shift}two{Shift>}{Enter}{/Shift}three");
    expect(sizer()).toBe("one\ntwo\nthree");
  });

  it("lays the copy and the textarea in one cell, up to a maximum height", () => {
    expect(css).toMatch(/\.composer::after \{[^}]*content: attr\(data-sizer\) " "/);
    expect(css).toMatch(/\.composer::after \{[^}]*white-space: pre-wrap/);
    expect(css).toMatch(/\.input,\n\.composer::after \{[^}]*grid-area: 1 \/ 1/);
    expect(css).toMatch(/\.input,\n\.composer::after \{[^}]*max-block-size:/);
  });

  it("sizes an empty composer from the placeholder, so none of it is cut off (#11436)", async () => {
    const { user, input, sizer } = renderComposer();
    expect(sizer()).toBe(input.getAttribute("placeholder"));
    await user.type(input, "Hi");
    expect(sizer()).toBe("Hi");
  });

  it("types at 16px, so iOS does not zoom the page on focus", () => {
    expect(css).toMatch(/\.input,\n\.composer::after \{[^}]*font-size: var\(--rialto-text-base\)/);
  });
});

describe("ChatPanel composer IME (#11584)", () => {
  it("does not send when Enter confirms an IME candidate", async () => {
    const { user, input } = renderComposer();
    await user.type(input, "こんにちは");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toHaveValue("こんにちは");
  });

  it("still sends on a plain Enter", async () => {
    const { user, input } = renderComposer();
    await user.type(input, "hello");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("");
    await screen.findByRole("article", { name: "You said" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument()
    );
  });
});
