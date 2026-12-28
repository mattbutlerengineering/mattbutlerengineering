import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { TagsInput } from "./TagsInput";
import styles from "./TagsInput.module.css";

describe("TagsInput", () => {
  it("commits typed text as a tag on Enter and clears the input", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="Dietary" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("Dietary");
    await user.type(input, "vegan{Enter}");
    expect(screen.getByRole("listitem")).toHaveTextContent("vegan");
    expect(input).toHaveValue("");
    expect(onValueChange).toHaveBeenCalledWith(["vegan"]);
  });

  it("commits on comma and ignores empty input", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="Dietary" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("Dietary");
    await user.type(input, "   {Enter}");
    expect(onValueChange).not.toHaveBeenCalled();
    await user.type(input, "halal,");
    expect(onValueChange).toHaveBeenCalledWith(["halal"]);
  });

  it("rejects case-insensitive duplicates unless allowDuplicates", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TagsInput label="T" defaultValue={["Vegan"]} />);
    await user.type(screen.getByLabelText("T"), "vegan{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("vegan");
    rerender(<TagsInput label="T" defaultValue={["Vegan"]} allowDuplicates />);
    await user.type(screen.getByLabelText("T"), "vegan{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("stops at maxTags and marks the input aria-disabled", async () => {
    const user = userEvent.setup();
    render(<TagsInput label="T" maxTags={1} defaultValue={["a"]} />);
    const input = screen.getByLabelText("T");
    expect(input).toHaveAttribute("aria-disabled", "true");
    await user.type(input, "b{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("commits each piece of a pasted comma list", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="T" onValueChange={onValueChange} />);
    await user.click(screen.getByLabelText("T"));
    await user.paste("a, b, c");
    expect(onValueChange).toHaveBeenLastCalledWith(["a", "b", "c"]);
  });

  it("replaces the selected draft text when pasting a comma list", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="T" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("T") as HTMLInputElement;
    await user.click(input);
    await user.keyboard("peanut");
    input.setSelectionRange(0, 6);
    await user.paste("dairy, gluten");
    expect(onValueChange).toHaveBeenLastCalledWith(["dairy", "gluten"]);
  });

  it("splices a pasted list in at the caret, not the end of the draft", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="T" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("T") as HTMLInputElement;
    await user.click(input);
    await user.keyboard("xy");
    input.setSelectionRange(1, 1);
    await user.paste("a,b");
    expect(onValueChange).toHaveBeenLastCalledWith(["xa", "by"]);
  });

  it("removes the last tag on Backspace in an empty input", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="T" defaultValue={["a", "b"]} onValueChange={onValueChange} />);
    await user.click(screen.getByLabelText("T"));
    await user.keyboard("{Backspace}");
    expect(onValueChange).toHaveBeenCalledWith(["a"]);
  });

  it("removes via the chip button and returns focus to the input", async () => {
    const user = userEvent.setup();
    render(<TagsInput label="T" defaultValue={["a", "b"]} />);
    await user.click(screen.getByRole("button", { name: "Remove a" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByLabelText("T")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("a");
  });

  it("works controlled", async () => {
    const user = userEvent.setup();
    function Wrapper() {
      const [v, setV] = useState<string[]>([]);
      return <TagsInput label="T" value={v} onValueChange={setV} />;
    }
    render(<Wrapper />);
    await user.type(screen.getByLabelText("T"), "x{Enter}");
    expect(screen.getByRole("listitem")).toHaveTextContent("x");
  });

  it("links error text and sets aria-invalid", () => {
    render(<TagsInput label="T" error hint="Too many" />);
    const input = screen.getByLabelText("T");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Too many")).toHaveAttribute(
      "id",
      input.getAttribute("aria-describedby")!
    );
  });

  it("gives error and hint spans distinct keys so role=alert lands on a fresh node", () => {
    const { rerender } = render(<TagsInput label="T" hint="Help" />);
    const hintNode = screen.getByText("Help");
    rerender(<TagsInput label="T" error hint="Bad" />);
    const errorNode = screen.getByText("Bad");
    expect(errorNode).not.toBe(hintNode);
    expect(errorNode).toHaveAttribute("role", "alert");
  });

  it("re-announces an identical repeated announcement", async () => {
    const user = userEvent.setup();
    render(<TagsInput label="T" defaultValue={["Vegan"]} />);
    const status = screen.getByRole("status");
    await user.type(screen.getByLabelText("T"), "vegan{Enter}");
    const first = status.textContent;
    await user.type(screen.getByLabelText("T"), "vegan{Enter}");
    expect(status.textContent?.trim()).toBe(first?.trim());
    expect(status.textContent).not.toBe(first);
  });

  it("keeps later chips mounted when an earlier one is removed", async () => {
    const user = userEvent.setup();
    render(<TagsInput label="T" defaultValue={["a", "b", "c"]} />);
    const c = screen.getByText("c").closest("li");
    await user.click(screen.getByRole("button", { name: "Remove a" }));
    expect(screen.getByText("c").closest("li")).toBe(c);
  });

  it("keeps a long unbroken tag inside the field and exposes the full value", () => {
    const long = "a".repeat(200);
    render(<TagsInput label="Dietary notes" defaultValue={[long]} />);
    const chip = screen.getByTitle(long);
    const chipClass = styles.chip;
    if (!chipClass) throw new Error("TagsInput chip class is missing");
    expect(chip).toHaveAttribute("data-rialto-tag-chip", "");
    expect(chip).toHaveClass(chipClass);
    expect(chip.querySelector("[data-rialto-tag-label]")).toHaveTextContent(long);
    const css = readFileSync(join(import.meta.dirname, "TagsInput.module.css"), "utf8");
    const chipRule = css.slice(css.indexOf(".chip {"));
    expect(chipRule).toContain("max-inline-size: 100%");
    expect(chipRule).toContain("min-inline-size: 0");
    expect(chipRule).toContain("overflow-wrap: anywhere");
    expect(chipRule).toContain("white-space: normal");
    const itemRule = css.slice(css.indexOf(".item {"), css.indexOf(".chip {"));
    expect(itemRule).toContain("max-inline-size: 100%");
    expect(itemRule).toContain("min-inline-size: 0");
  });

  it("does not commit a half-composed tag when Enter confirms an IME candidate (#11584)", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<TagsInput label="Dietary" onValueChange={onValueChange} />);
    const input = screen.getByLabelText("Dietary");
    await user.type(input, "ベジ");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onValueChange).not.toHaveBeenCalled();
    expect(input).toHaveValue("ベジ");
  });

  it("renders required marker and sets required on the input", () => {
    render(<TagsInput label="Dietary" required />);
    expect(screen.getByLabelText(/Dietary/)).toBeRequired();
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("lets a form submit once a required field holds a tag, and blocks it again when emptied", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <form>
        <TagsInput label="Dietary" required />
      </form>
    );
    const form = container.querySelector("form") as HTMLFormElement;
    expect(form.checkValidity()).toBe(false);

    const input = screen.getByLabelText(/Dietary/);
    await user.type(input, "vegan{Enter}");
    expect(form.checkValidity()).toBe(true);
    expect(input).toHaveAttribute("aria-required", "true");

    await user.type(input, "{Backspace}");
    expect(form.checkValidity()).toBe(false);
  });

  it("shows optional marker only when showOptional is set and required is false", () => {
    const { rerender } = render(<TagsInput label="Dietary" showOptional />);
    expect(screen.getByText("(optional)")).toBeInTheDocument();

    rerender(<TagsInput label="Dietary" showOptional required />);
    expect(screen.queryByText("(optional)")).not.toBeInTheDocument();
  });

  it("renders a lock icon with DisabledTooltip when disabled with disabledReason", async () => {
    const { container, rerender } = render(
      <TagsInput label="Dietary" disabled disabledReason="Locked during service" />
    );
    expect(screen.getByRole("textbox", { name: "Dietary" })).toBeDisabled();
    expect(container.querySelector('[class*="lockIcon"]')).toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();

    rerender(<TagsInput label="Dietary" disabledReason="Locked during service" />);
    expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();

    rerender(<TagsInput label="Dietary" disabled />);
    expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();
  });
});
