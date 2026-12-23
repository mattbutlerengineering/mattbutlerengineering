import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toolbar, ToolbarSeparator } from "./Toolbar";

function renderThree(props: Partial<React.ComponentProps<typeof Toolbar>> = {}) {
  return render(
    <Toolbar aria-label="Formatting" {...props}>
      <button type="button">Bold</button>
      <button type="button">Italic</button>
      <button type="button">Underline</button>
    </Toolbar>
  );
}

describe("Toolbar", () => {
  it("makes only the first control a tab stop and ArrowRight moves roving focus", async () => {
    const user = userEvent.setup();
    renderThree();
    const [bold, italic, underline] = screen.getAllByRole("button");
    expect(bold).toHaveAttribute("tabindex", "0");
    expect(italic).toHaveAttribute("tabindex", "-1");
    expect(underline).toHaveAttribute("tabindex", "-1");

    await user.tab();
    expect(bold).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(italic).toHaveFocus();
    expect(italic).toHaveAttribute("tabindex", "0");
    expect(bold).toHaveAttribute("tabindex", "-1");
  });

  it("renders role=toolbar with orientation and passes the accessible name", () => {
    renderThree();
    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    expect(toolbar).toHaveAttribute("aria-orientation", "horizontal");
  });

  it("wraps with ArrowLeft/ArrowRight and supports Home/End", async () => {
    const user = userEvent.setup();
    renderThree();
    const [bold, , underline] = screen.getAllByRole("button");
    await user.tab();
    await user.keyboard("{ArrowLeft}");
    expect(underline).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(bold).toHaveFocus();
    await user.keyboard("{End}");
    expect(underline).toHaveFocus();
    await user.keyboard("{Home}");
    expect(bold).toHaveFocus();
  });

  it("uses ArrowDown/ArrowUp when vertical and ignores horizontal arrows", async () => {
    const user = userEvent.setup();
    renderThree({ orientation: "vertical" });
    const [bold, italic] = screen.getAllByRole("button");
    expect(screen.getByRole("toolbar")).toHaveAttribute("aria-orientation", "vertical");
    await user.tab();
    await user.keyboard("{ArrowRight}");
    expect(bold).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(italic).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(bold).toHaveFocus();
  });

  it("skips disabled and aria-disabled controls", async () => {
    const user = userEvent.setup();
    render(
      <Toolbar aria-label="Skips">
        <button type="button">One</button>
        <button type="button" disabled>
          Two
        </button>
        <button type="button" aria-disabled="true">
          Three
        </button>
        <button type="button">Four</button>
      </Toolbar>
    );
    await user.tab();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Four" })).toHaveFocus();
  });

  it("re-enters on the last focused control", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        <Toolbar aria-label="Reenter">
          <button type="button">A</button>
          <button type="button">B</button>
        </Toolbar>
        <button type="button">After</button>
      </>
    );
    await user.tab();
    await user.tab();
    await user.keyboard("{ArrowRight}");
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "B" })).toHaveFocus();
  });

  it("swaps ArrowLeft/ArrowRight in RTL", async () => {
    const user = userEvent.setup();
    render(
      <div dir="rtl" style={{ direction: "rtl" }}>
        <Toolbar aria-label="Rtl">
          <button type="button">A</button>
          <button type="button">B</button>
        </Toolbar>
      </div>
    );
    await user.tab();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: "B" })).toHaveFocus();
  });

  it("renders ToolbarSeparator perpendicular to the toolbar", () => {
    render(
      <Toolbar aria-label="Sep">
        <button type="button">A</button>
        <ToolbarSeparator />
        <button type="button">B</button>
      </Toolbar>
    );
    expect(screen.getByRole("separator")).toHaveAttribute("aria-orientation", "vertical");
  });

  describe("text-input caret preservation", () => {
    function renderWithInput(value = "hello", extraProps: { dir?: "ltr" | "rtl" } = {}) {
      return render(
        <div dir={extraProps.dir} style={{ direction: extraProps.dir ?? "ltr" }}>
          <Toolbar aria-label="Filter">
            <button type="button">Before</button>
            <input type="text" aria-label="Search" defaultValue={value} />
            <button type="button">After</button>
          </Toolbar>
        </div>
      );
    }

    it("keeps focus and does not preventDefault for ArrowLeft/ArrowRight/Home/End in the middle of text", async () => {
      const user = userEvent.setup();
      renderWithInput("hello");
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      const prevented: string[] = [];
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.defaultPrevented) prevented.push(e.key);
      };
      input.addEventListener("keydown", onKeyDown);

      input.focus();
      input.setSelectionRange(2, 2);
      await user.keyboard("{ArrowLeft}");
      expect(input).toHaveFocus();

      input.setSelectionRange(2, 2);
      await user.keyboard("{ArrowRight}");
      expect(input).toHaveFocus();

      input.setSelectionRange(2, 2);
      await user.keyboard("{Home}");
      expect(input).toHaveFocus();

      input.setSelectionRange(2, 2);
      await user.keyboard("{End}");
      expect(input).toHaveFocus();

      expect(prevented).toEqual([]);
      input.removeEventListener("keydown", onKeyDown);
    });

    it("keeps focus in the input when a text selection is active", async () => {
      const user = userEvent.setup();
      renderWithInput("hello");
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      input.focus();
      input.setSelectionRange(0, 5);
      await user.keyboard("{ArrowLeft}");
      expect(input).toHaveFocus();

      input.setSelectionRange(0, 5);
      await user.keyboard("{ArrowRight}");
      expect(input).toHaveFocus();
    });

    it("exits on ArrowLeft at collapsed start and stays on ArrowRight", async () => {
      const user = userEvent.setup();
      renderWithInput("hello");
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      const before = screen.getByRole("button", { name: "Before" });

      input.focus();
      input.setSelectionRange(0, 0);
      await user.keyboard("{ArrowRight}");
      expect(input).toHaveFocus();

      input.setSelectionRange(0, 0);
      await user.keyboard("{ArrowLeft}");
      expect(before).toHaveFocus();
    });

    it("exits on ArrowRight at collapsed end and stays on ArrowLeft", async () => {
      const user = userEvent.setup();
      renderWithInput("hello");
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      const after = screen.getByRole("button", { name: "After" });

      input.focus();
      input.setSelectionRange(5, 5);
      await user.keyboard("{ArrowLeft}");
      expect(input).toHaveFocus();

      input.setSelectionRange(5, 5);
      await user.keyboard("{ArrowRight}");
      expect(after).toHaveFocus();
    });

    it("exits in either direction when input is empty", async () => {
      const user = userEvent.setup();
      renderWithInput("");
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      const before = screen.getByRole("button", { name: "Before" });
      const after = screen.getByRole("button", { name: "After" });

      input.focus();
      await user.keyboard("{ArrowRight}");
      expect(after).toHaveFocus();

      input.focus();
      await user.keyboard("{ArrowLeft}");
      expect(before).toHaveFocus();
    });

    it("mirrors edge exits in RTL horizontal toolbars", async () => {
      const user = userEvent.setup();
      renderWithInput("hello", { dir: "rtl" });
      const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
      const before = screen.getByRole("button", { name: "Before" });
      const after = screen.getByRole("button", { name: "After" });

      input.focus();
      input.setSelectionRange(0, 0);
      await user.keyboard("{ArrowRight}");
      expect(before).toHaveFocus();

      input.focus();
      input.setSelectionRange(5, 5);
      await user.keyboard("{ArrowLeft}");
      expect(after).toHaveFocus();
    });

    it("preserves vertical arrows for textarea and number inputs, while moving out of text inputs", async () => {
      const user = userEvent.setup();
      render(
        <Toolbar aria-label="Vertical" orientation="vertical">
          <textarea aria-label="Notes" defaultValue={"a\nb"} />
          <input type="number" aria-label="Count" defaultValue={3} />
          <input type="text" aria-label="Label" defaultValue="hi" />
          <button type="button">Done</button>
        </Toolbar>
      );
      const notes = screen.getByRole("textbox", { name: "Notes" });
      const count = screen.getByRole("spinbutton", { name: "Count" });
      const label = screen.getByRole("textbox", { name: "Label" });
      const done = screen.getByRole("button", { name: "Done" });

      notes.focus();
      await user.keyboard("{ArrowDown}");
      expect(notes).toHaveFocus();
      await user.keyboard("{ArrowUp}");
      expect(notes).toHaveFocus();

      count.focus();
      await user.keyboard("{ArrowDown}");
      expect(count).toHaveFocus();
      await user.keyboard("{ArrowUp}");
      expect(count).toHaveFocus();

      label.focus();
      await user.keyboard("{Home}");
      expect(label).toHaveFocus();
      await user.keyboard("{End}");
      expect(label).toHaveFocus();
      await user.keyboard("{ArrowDown}");
      expect(done).toHaveFocus();
    });
  });
});
