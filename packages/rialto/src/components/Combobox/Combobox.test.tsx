/**
 * Unit tests for the Combobox component.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Profiler, useState } from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Combobox } from "./Combobox";

const user = userEvent.setup();

// jsdom does not implement scrollIntoView
beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

const options = [
  { value: "apple", label: "Apple" },
  { value: "apricot", label: "Apricot" },
  { value: "banana", label: "Banana" },
  { value: "cherry", label: "Cherry" },
];

const withDisabled = [
  { value: "apple", label: "Apple" },
  { value: "apricot", label: "Apricot", disabled: true },
  { value: "banana", label: "Banana" },
];

describe("Combobox — rendering & ARIA", () => {
  it("renders an input labelled by the label prop", () => {
    render(<Combobox label="Fruit" options={options} />);
    expect(screen.getByLabelText("Fruit")).toBeInTheDocument();
  });

  it("exposes combobox role and listbox wiring on the input", () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(input).toHaveAttribute("aria-haspopup", "listbox");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveAttribute("aria-controls");
  });

  it("does not render a listbox by default", () => {
    render(<Combobox label="Fruit" options={options} />);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("renders a hint when provided", () => {
    render(<Combobox label="Fruit" options={options} hint="Pick one" />);
    expect(screen.getByText("Pick one")).toBeInTheDocument();
  });

  it("renders required indicator when required", () => {
    render(<Combobox label="Fruit" options={options} required />);
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("renders optional indicator when showOptional is true", () => {
    render(<Combobox label="Fruit" options={options} showOptional />);
    expect(screen.getByText("(optional)")).toBeInTheDocument();
  });

  it("sets aria-invalid when error is true", () => {
    render(<Combobox label="Fruit" options={options} error />);
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "true");
  });

  it("disables the input when disabled", () => {
    render(<Combobox label="Fruit" options={options} disabled />);
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("does not emit 'undefined' in the wrapper className", () => {
    const { container } = render(<Combobox label="Fruit" options={options} />);
    expect(container.querySelector('[class*="undefined"]')).toBeNull();
  });
});

describe("Combobox — opening & filtering", () => {
  it("opens the listbox on focus", async () => {
    render(<Combobox label="Fruit" options={options} />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-expanded", "true");
  });

  it("opens on ArrowDown when closed", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await user.keyboard("{Escape}");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("filters options by a case-insensitive label substring", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "ap");
    expect(screen.getByText("Apple")).toBeInTheDocument();
    expect(screen.getByText("Apricot")).toBeInTheDocument();
    expect(screen.queryByText("Cherry")).not.toBeInTheDocument();
  });

  it("ignores accents when filtering", async () => {
    render(<Combobox label="City" options={[{ value: "mtl", label: "Montréal" }]} />);
    await user.type(screen.getByRole("combobox"), "montreal");
    expect(screen.getByText("Montréal")).toBeInTheDocument();
  });

  it("does not filter internally when filter=false (async mode)", async () => {
    render(<Combobox label="Fruit" options={options} filter={false} onInputChange={vi.fn()} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "zzz");
    expect(screen.getAllByRole("option")).toHaveLength(options.length);
  });

  it("calls onInputChange as the query changes", async () => {
    const onInputChange = vi.fn();
    render(<Combobox label="Fruit" options={options} onInputChange={onInputChange} />);
    await user.type(screen.getByRole("combobox"), "ba");
    expect(onInputChange).toHaveBeenCalledWith("b");
    expect(onInputChange).toHaveBeenCalledWith("ba");
  });
});

describe("Combobox — single select", () => {
  it("selecting an option fires onChange with its value", async () => {
    const onChange = vi.fn();
    render(<Combobox label="Fruit" options={options} onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText("Banana"));
    expect(onChange).toHaveBeenCalledWith("banana");
  });

  it("fills the input with the selected label and closes", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.click(await screen.findByText("Cherry"));
    expect(input).toHaveValue("Cherry");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });

  it("marks the selected option aria-selected", async () => {
    render(<Combobox label="Fruit" options={options} value="banana" />);
    await user.click(screen.getByRole("combobox"));
    const banana = screen.getAllByRole("option").find((el) => within(el).queryByText("Banana"));
    expect(banana).toHaveAttribute("aria-selected", "true");
  });

  it("controlled value renders the selected label in the input", () => {
    render(<Combobox label="Fruit" options={options} value="apple" />);
    expect(screen.getByRole("combobox")).toHaveValue("Apple");
  });

  it("syncs the input to a controlled value change in the same commit, with no extra render", () => {
    let commits = 0;
    const profiled = (value: string) => (
      <Profiler id="combobox" onRender={() => commits++}>
        <Combobox label="Fruit" options={options} value={value} />
      </Profiler>
    );
    const { rerender } = render(profiled("apple"));
    commits = 0;
    rerender(profiled("banana"));
    expect(screen.getByRole("combobox")).toHaveValue("Banana");
    expect(commits).toBe(1);
  });

  it("keyboard: ArrowDown then Enter selects the focused option", async () => {
    const onChange = vi.fn();
    render(<Combobox label="Fruit" options={options} onChange={onChange} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith("apple");
  });

  it("keyboard: ArrowDown/ArrowUp moves the active option", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", expect.stringContaining("option-1"));
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveAttribute("aria-activedescendant", expect.stringContaining("option-0"));
  });

  it("keyboard: Escape closes the listbox", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });

  it("keyboard: Tab closes the listbox and moves focus on", async () => {
    render(
      <>
        <Combobox label="Fruit" options={options} />
        <button type="button">Next</button>
      </>
    );
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    await user.keyboard("{Tab}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("keyboard: Home/End jump to the first/last option", async () => {
    render(<Combobox label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    await user.keyboard("{End}");
    expect(input).toHaveAttribute("aria-activedescendant", expect.stringContaining("option-3"));
    await user.keyboard("{Home}");
    expect(input).toHaveAttribute("aria-activedescendant", expect.stringContaining("option-0"));
  });

  it("skips disabled options during keyboard navigation", async () => {
    render(<Combobox label="Fruit" options={withDisabled} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    // index 0 (Apple) → skip disabled index 1 (Apricot) → index 2 (Banana)
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", expect.stringContaining("option-2"));
  });

  it("does not select a disabled option on click", async () => {
    const onChange = vi.fn();
    render(<Combobox label="Fruit" options={withDisabled} onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText("Apricot"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes when clicking outside", async () => {
    render(
      <div>
        <Combobox label="Fruit" options={options} />
        <button>outside</button>
      </div>
    );
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    await user.click(screen.getByText("outside"));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });
});

describe("Combobox — uncommitted text", () => {
  // There is no free-text mode: the field shows the selected option's label,
  // and text that was never committed is discarded.

  it("restores the selected label when invalid text is blurred", async () => {
    render(
      <>
        <Combobox label="Fruit" options={options} value="banana" />
        <button type="button">Next</button>
      </>
    );
    const input = screen.getByRole("combobox");
    expect(input).toHaveValue("Banana");
    await user.clear(input);
    await user.type(input, "zzz");
    expect(input).toHaveValue("zzz");
    await user.tab();
    expect(input).toHaveValue("Banana");
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("clears the field on blur when nothing is selected", async () => {
    render(
      <>
        <Combobox label="Fruit" options={options} />
        <button type="button">Next</button>
      </>
    );
    const input = screen.getByRole("combobox");
    await user.type(input, "zzz");
    await user.tab();
    expect(input).toHaveValue("");
  });

  it("restores the selected label on Escape", async () => {
    render(<Combobox label="Fruit" options={options} value="banana" />);
    const input = screen.getByRole("combobox");
    await user.clear(input);
    await user.type(input, "zzz");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("Banana");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("restores the selected label on Enter when nothing matches", async () => {
    const onChange = vi.fn();
    render(<Combobox label="Fruit" options={options} value="banana" onChange={onChange} />);
    const input = screen.getByRole("combobox");
    await user.clear(input);
    await user.type(input, "zzzz{Enter}");
    expect(input).toHaveValue("Banana");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("does not commit typed text that names a different option", async () => {
    const onChange = vi.fn();
    render(
      <>
        <Combobox label="Fruit" options={options} value="banana" onChange={onChange} />
        <button type="button">Next</button>
      </>
    );
    const input = screen.getByRole("combobox");
    await user.clear(input);
    await user.type(input, "Apple");
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue("Banana");
  });

  it("keeps a query that still has matches when Enter is pressed with nothing highlighted", async () => {
    render(<Combobox label="Fruit" options={options} value="banana" />);
    const input = screen.getByRole("combobox");
    await user.clear(input);
    await user.type(input, "Ap");
    await user.keyboard("{Enter}");
    expect(input).toHaveValue("Ap");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("asks a controlled input to restore the selected label on blur", async () => {
    const onInputChange = vi.fn();
    render(
      <>
        <Combobox
          label="Fruit"
          options={options}
          value="banana"
          inputValue="zzz"
          onInputChange={onInputChange}
        />
        <button type="button">Next</button>
      </>
    );
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await user.tab();
    expect(onInputChange).toHaveBeenCalledWith("Banana");
  });

  it("clears an uncommitted multi-select filter on blur and keeps the chips", async () => {
    render(
      <>
        <Combobox label="Fruit" options={options} multiple values={["banana"]} />
        <button type="button">Next</button>
      </>
    );
    const input = screen.getByRole("combobox");
    await user.type(input, "zzz");
    await user.tab();
    expect(input).toHaveValue("");
    expect(screen.getByText("Banana")).toBeInTheDocument();
  });
});

describe("Combobox — multi select", () => {
  it("marks the listbox multiselectable", async () => {
    render(<Combobox label="Fruit" options={options} multiple />);
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-multiselectable", "true");
  });

  it("renders removable chips for selected values", () => {
    render(<Combobox label="Fruit" options={options} multiple values={["apple", "banana"]} />);
    expect(screen.getByText("Apple")).toBeInTheDocument();
    expect(screen.getByText("Banana")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Apple" })).toBeInTheDocument();
  });

  it("selecting an option adds it and keeps the listbox open", async () => {
    const onValuesChange = vi.fn();
    render(<Combobox label="Fruit" options={options} multiple onValuesChange={onValuesChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText("Apple"));
    expect(onValuesChange).toHaveBeenCalledWith(["apple"]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("selecting an already-selected option removes it", async () => {
    const onValuesChange = vi.fn();
    render(
      <Combobox
        label="Fruit"
        options={options}
        multiple
        values={["apple"]}
        onValuesChange={onValuesChange}
      />
    );
    await user.click(screen.getByRole("combobox"));
    const appleOption = screen.getAllByRole("option").find((el) => within(el).queryByText("Apple"));
    await user.click(appleOption!);
    expect(onValuesChange).toHaveBeenCalledWith([]);
  });

  it("clicking a chip's remove button removes that value", async () => {
    const onValuesChange = vi.fn();
    render(
      <Combobox
        label="Fruit"
        options={options}
        multiple
        values={["apple", "banana"]}
        onValuesChange={onValuesChange}
      />
    );
    await user.click(screen.getByRole("button", { name: "Remove Apple" }));
    expect(onValuesChange).toHaveBeenCalledWith(["banana"]);
  });

  it("Backspace on an empty query removes the last chip", async () => {
    const onValuesChange = vi.fn();
    render(
      <Combobox
        label="Fruit"
        options={options}
        multiple
        values={["apple", "banana"]}
        onValuesChange={onValuesChange}
      />
    );
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await user.keyboard("{Backspace}");
    expect(onValuesChange).toHaveBeenCalledWith(["apple"]);
  });

  it("marks selected options aria-selected in the listbox", async () => {
    render(<Combobox label="Fruit" options={options} multiple values={["banana"]} />);
    await user.click(screen.getByRole("combobox"));
    const banana = screen.getAllByRole("option").find((el) => within(el).queryByText("Banana"));
    expect(banana).toHaveAttribute("aria-selected", "true");
  });
});

describe("Combobox — async loading & empty states", () => {
  it("shows the loading text while loading", async () => {
    render(<Combobox label="Fruit" options={[]} loading loadingText="Fetching…" />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByText("Fetching…")).toBeInTheDocument();
  });

  it("announces loading via the live region", async () => {
    render(<Combobox label="Fruit" options={[]} loading loadingText="Fetching…" />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    const status = screen.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("Fetching…"));
  });

  it("shows the empty text when no options match", async () => {
    render(<Combobox label="Fruit" options={options} emptyText="No fruit" />);
    await user.type(screen.getByRole("combobox"), "zzz");
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByText("No fruit")).toBeInTheDocument();
  });

  it("announces the result count via the live region", async () => {
    render(<Combobox label="Fruit" options={options} />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    const status = screen.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("4 results available"));
  });

  it("announces the empty state via the live region", async () => {
    render(<Combobox label="Fruit" options={options} emptyText="No fruit" />);
    await user.type(screen.getByRole("combobox"), "zzz");
    const status = screen.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("No fruit"));
  });
});

describe("Combobox — aria-live announcements", () => {
  // role="alert" on a freshly-mounted node is spec-reliable for insertion-
  // with-content, unlike role="status"/aria-live="polite" on a conditionally
  // mounted region (which can be born with content before AT registers it
  // as live). See #4833 / #4841 / #4842.
  it("announces the error hint via an alert region", () => {
    render(<Combobox label="Fruit" options={options} error hint="Selection required" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Selection required");
  });

  it("does not render an alert region for the plain (non-error) hint", () => {
    render(<Combobox label="Fruit" options={options} hint="Pick one" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mounts a fresh alert node rather than mutating the hint node's role when error flips true", () => {
    const { rerender } = render(
      <Combobox label="Fruit" options={options} hint="Selection required" />
    );
    const hintNode = screen.getByText("Selection required");
    rerender(<Combobox label="Fruit" options={options} error hint="Selection required" />);
    const alertNode = screen.getByRole("alert");
    // A genuine DOM insertion (distinct keys) yields a new node identity;
    // an attribute-toggled `role` on the same pre-existing node (the shape
    // #4841/#4842 removed) would keep the same node reference here.
    expect(alertNode).not.toBe(hintNode);
  });

  it("does not duplicate the error message into a separate hidden node", () => {
    render(<Combobox label="Fruit" options={options} error hint="Selection required" />);
    expect(screen.getAllByText("Selection required")).toHaveLength(1);
  });
});

describe("Combobox — accessibility (axe)", () => {
  it("has no violations when closed", async () => {
    const { container } = render(<Combobox label="Fruit" options={options} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no violations when open with options", async () => {
    const { container } = render(<Combobox label="Fruit" options={options} />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no violations in multi mode with chips", async () => {
    const { container } = render(
      <Combobox label="Fruit" options={options} multiple values={["apple", "banana"]} />
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no violations while loading", async () => {
    const { container } = render(<Combobox label="Fruit" options={[]} loading />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("Combobox — filtering performance", () => {
  it("memoizes filtered options and skips recomputation on unrelated re-renders", () => {
    const opts = [...options];
    const filterSpy = vi.spyOn(opts, "filter");
    const { rerender } = render(
      <Combobox label="Fruit" options={opts} inputValue="ap" className="a" />
    );
    const callsAfterMount = filterSpy.mock.calls.length;
    expect(callsAfterMount).toBeGreaterThan(0);
    rerender(<Combobox label="Fruit" options={opts} inputValue="ap" className="b" />);
    expect(filterSpy.mock.calls.length).toBe(callsAfterMount);
    filterSpy.mockRestore();
  });
});

describe("Combobox — IME (#11584)", () => {
  it("does not select the focused option when Enter confirms an IME candidate", async () => {
    const onChange = vi.fn();
    render(<Combobox label="Fruit" options={options} onChange={onChange} />);
    const input = screen.getByRole("combobox");
    act(() => {
      input.focus();
    });
    await user.keyboard("{ArrowDown}");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("apple");
  });
});

describe("Combobox — touch floor and popup naming", () => {
  it("enforces a 44px coarse-pointer touch-target floor on control and options", () => {
    const css = readFileSync(resolve(import.meta.dirname, "./Combobox.module.css"), "utf8");
    const coarseMatch = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?\n\})/);
    const block = coarseMatch?.[1] ?? "";
    expect(block).toContain(".control");
    expect(block).toContain(".option");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("names both the combobox and listbox popup via aria-label when label is omitted", async () => {
    const { container } = render(<Combobox aria-label="Filter guests" options={options} />);
    const input = screen.getByRole("combobox", { name: "Filter guests" });
    act(() => {
      input.focus();
    });
    const listbox = await screen.findByRole("listbox", { name: "Filter guests" });
    expect(listbox).toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("falls back to placeholder for the listbox popup name when label and aria-label are omitted", async () => {
    render(<Combobox placeholder="Search guests" options={options} />);
    act(() => {
      screen.getByRole("combobox").focus();
    });
    expect(await screen.findByRole("listbox", { name: "Search guests" })).toBeInTheDocument();
  });
});

describe("Combobox — disabledReason", () => {
  it("renders a lock icon and accessible tooltip when disabled with disabledReason", async () => {
    const { container } = render(
      <Combobox label="Guest" options={options} disabled disabledReason="Needs Pro plan" />
    );
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(container.querySelector('[class*="lockIcon"]')).toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("omits lock icon when not disabled or when disabledReason is omitted", () => {
    const { container, rerender } = render(
      <Combobox label="Guest" options={options} disabledReason="Needs Pro plan" />
    );
    expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();

    rerender(<Combobox label="Guest" options={options} disabled />);
    expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();
  });

  it("preserves the typed search query across fresh options array references while open", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Combobox label="Guest" options={[...options]} />);
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.type(input, "osteria");
    rerender(<Combobox label="Guest" options={[...options]} />);
    expect(input).toHaveValue("osteria");
  });
});

describe("Combobox — async options that drop the selection", () => {
  const all = [
    { value: "alice", label: "Alice" },
    { value: "bob", label: "Bob" },
  ];
  const onlyBob = [all[1]!];

  it("keeps the chip of a picked value once new results no longer hold it", async () => {
    const props = { label: "Guests", multiple: true, filter: false } as const;
    const { rerender } = render(<Combobox {...props} options={all} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Alice" }));

    rerender(<Combobox {...props} options={onlyBob} />);

    expect(screen.getByRole("button", { name: "Remove Alice" })).toBeInTheDocument();
  });

  it("keeps the chip when the pick itself clears the results", async () => {
    function Search() {
      const [results, setResults] = useState(all);
      return (
        <Combobox
          label="Guests"
          multiple
          filter={false}
          options={results}
          onValuesChange={() => setResults([])}
        />
      );
    }
    render(<Search />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Alice" }));

    expect(screen.getByRole("button", { name: "Remove Alice" })).toBeInTheDocument();
  });

  it("restores the selected label when a later search is left uncommitted", async () => {
    const props = { label: "Guest", filter: false, value: "alice" } as const;
    const { rerender } = render(<Combobox {...props} options={all} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "bo");

    rerender(<Combobox {...props} options={onlyBob} />);
    await user.tab();

    expect(input).toHaveValue("Alice");
  });

  it("does not loop when results list one value under two labels", () => {
    const twice = [all[0]!, { value: "alice", label: "Alice B." }];

    render(<Combobox label="Guest" filter={false} value="alice" options={twice} />);

    expect(screen.getByRole("combobox")).toHaveValue("Alice");
  });
});
