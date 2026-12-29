/**
 * Unit tests for the Autocomplete component.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Autocomplete } from "./Autocomplete";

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

describe("Autocomplete", () => {
  it("renders input with label", () => {
    render(<Autocomplete label="Fruit" options={options} />);
    expect(screen.getByLabelText("Fruit")).toBeInTheDocument();
  });

  it("does not show dropdown by default", () => {
    render(<Autocomplete label="Fruit" options={options} />);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows options when typing a matching character", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "a");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    // "Apple", "Apricot", and "Banana" contain "a"
    expect(screen.getByText("Apple")).toBeInTheDocument();
    expect(screen.getByText("Apricot")).toBeInTheDocument();
    expect(screen.getByText("Banana")).toBeInTheDocument();
  });

  it("filters options based on input", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "ban");
    expect(screen.getByText("Banana")).toBeInTheDocument();
    expect(screen.queryByText("Apple")).not.toBeInTheDocument();
    expect(screen.queryByText("Cherry")).not.toBeInTheDocument();
  });

  it("ignores accents when filtering", async () => {
    render(<Autocomplete label="City" options={[{ value: "mtl", label: "Montréal" }]} />);
    await user.type(screen.getByLabelText("City"), "montreal");
    expect(screen.getByText("Montréal")).toBeInTheDocument();
  });

  it("shows emptyText when no options match", async () => {
    render(<Autocomplete label="Fruit" options={options} emptyText="No fruits found" />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "xyz");
    expect(screen.getByText("No fruits found")).toBeInTheDocument();
  });

  it("calls onSelect when an option is clicked", async () => {
    const onSelect = vi.fn();
    render(<Autocomplete label="Fruit" options={options} onSelect={onSelect} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    const appleOption = await screen.findByText("Apple");
    await user.click(appleOption);
    expect(onSelect).toHaveBeenCalledWith({ value: "apple", label: "Apple" });
  });

  it("sets input value to selected option label after selection", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    const appleOption = await screen.findByText("Apple");
    await user.click(appleOption);
    expect(input).toHaveValue("Apple");
  });

  it("closes dropdown after selection", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    const appleOption = await screen.findByText("Apple");
    await user.click(appleOption);
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });

  it("calls onChange when input value changes", async () => {
    const onChange = vi.fn();
    render(<Autocomplete label="Fruit" options={options} onChange={onChange} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "ba");
    expect(onChange).toHaveBeenCalledWith("b");
    expect(onChange).toHaveBeenCalledWith("ba");
  });

  it("keyboard: ArrowDown opens dropdown", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    input.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("keyboard: ArrowDown navigates to first option", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "a");
    await user.keyboard("{ArrowDown}");
    // First option (Apple) should be active
    await waitFor(() => {
      const firstOption = screen.getByText("Apple").closest("[role='option']");
      expect(firstOption).toHaveAttribute("aria-selected", "true");
    });
  });

  it("keyboard: ArrowDown/ArrowUp navigates options", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "a");
    await user.keyboard("{ArrowDown}");
    await waitFor(() => {
      const firstOption = screen.getByText("Apple").closest("[role='option']");
      expect(firstOption).toHaveAttribute("aria-selected", "true");
    });
    await user.keyboard("{ArrowDown}");
    await waitFor(() => {
      const secondOption = screen.getByText("Apricot").closest("[role='option']");
      expect(secondOption).toHaveAttribute("aria-selected", "true");
    });
  });

  it("keyboard: Enter selects active option", async () => {
    const onSelect = vi.fn();
    render(<Autocomplete label="Fruit" options={options} onSelect={onSelect} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    await user.keyboard("{ArrowDown}");
    await waitFor(() => {
      const option = screen.getByText("Apple").closest("[role='option']");
      expect(option).toHaveAttribute("aria-selected", "true");
    });
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith({ value: "apple", label: "Apple" });
  });

  it("keyboard: Escape closes dropdown", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });

  it("closes dropdown when clicking outside", async () => {
    render(
      <div>
        <Autocomplete label="Fruit" options={options} />
        <p>Outside</p>
      </div>
    );
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "app");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.click(screen.getByText("Outside"));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });

  it("renders hint text when provided", () => {
    render(<Autocomplete label="Fruit" options={options} hint="Start typing to search" />);
    expect(screen.getByText("Start typing to search")).toBeInTheDocument();
  });

  it("renders optional indicator when showOptional is true", () => {
    render(<Autocomplete label="Fruit" options={options} showOptional />);
    expect(screen.getByText(/optional/i)).toBeInTheDocument();
  });

  it("renders required indicator when required", () => {
    render(<Autocomplete label="Fruit" options={options} required />);
    // The "*" required span is inside the label element
    const labelEl = document.querySelector("label");
    expect(labelEl).toHaveTextContent("*");
  });

  it("has combobox role on input", () => {
    render(<Autocomplete label="Fruit" options={options} />);
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("controlled: respects value prop", () => {
    render(<Autocomplete label="Fruit" options={options} value="Banana" onChange={vi.fn()} />);
    expect(screen.getByLabelText("Fruit")).toHaveValue("Banana");
  });

  it("ArrowUp wraps from first to last option", async () => {
    const twoOptions = [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ];
    render(<Autocomplete label="Fruit" options={twoOptions} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "a");
    await user.keyboard("{ArrowDown}");
    // active = 0 (Alpha)
    await waitFor(() => {
      const opt = screen.getByText("Alpha").closest("[role='option']");
      expect(opt).toHaveAttribute("aria-selected", "true");
    });
    // ArrowUp wraps to last (Beta)
    await user.keyboard("{ArrowUp}");
    await waitFor(() => {
      const lastOpt = screen.getByText("Beta").closest("[role='option']");
      expect(lastOpt).toHaveAttribute("aria-selected", "true");
    });
  });

  it("shows listbox when input is focused with existing value", async () => {
    render(<Autocomplete label="Fruit" options={options} value="App" onChange={vi.fn()} />);
    const input = screen.getByLabelText("Fruit");
    act(() => {
      input.focus();
    });
    // onFocus triggers setIsOpen(true) when inputValue is truthy
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });
  });

  it("does not emit 'undefined' in wrapper className", () => {
    const { container } = render(<Autocomplete options={options} />);
    expect(container.firstElementChild?.className).not.toMatch(/undefined/);
  });

  it("memoizes filtered options and skips recomputation on unrelated re-renders", () => {
    const filterSpy = vi.spyOn(options, "filter");
    const { rerender } = render(<Autocomplete label="Fruit" options={options} className="a" />);
    const callsAfterMount = filterSpy.mock.calls.length;
    // Re-render with the same options/value but an unrelated prop change.
    rerender(<Autocomplete label="Fruit" options={options} className="b" />);
    expect(filterSpy.mock.calls.length).toBe(callsAfterMount);
    filterSpy.mockRestore();
  });
});

describe("Autocomplete — ARIA semantics audit", () => {
  it("names the listbox from the visible label", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    await user.type(screen.getByRole("combobox"), "a");
    expect(screen.getByRole("listbox", { name: "Fruit" })).toBeInTheDocument();
  });

  it("names the listbox from aria-label when no visible label is rendered", async () => {
    render(<Autocomplete aria-label="Fruit" options={options} />);
    await user.type(screen.getByRole("combobox"), "a");
    expect(screen.getByRole("listbox", { name: "Fruit" })).toBeInTheDocument();
  });

  it("clears aria-activedescendant when the listbox closes", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "a");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant");
    await user.keyboard("{Escape}");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("never points aria-activedescendant at a missing element when nothing matches", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "zzz");
    await user.keyboard("{ArrowDown}");
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("closes the listbox on Tab so it does not stay open after focus leaves", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "a");
    expect(input).toHaveAttribute("aria-expanded", "true");
    await user.tab();
    await waitFor(() => expect(input).toHaveAttribute("aria-expanded", "false"));
  });

  it("keeps the hint in aria-describedby alongside a consumer-supplied id", () => {
    render(
      <Autocomplete label="Fruit" hint="Pick one" aria-describedby="extra" options={options} />
    );
    const ids = (screen.getByRole("combobox").getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toHaveLength(2);
    expect(ids).toContain("extra");
    expect(document.getElementById(ids.find((i) => i !== "extra") as string)).toHaveTextContent(
      "Pick one"
    );
  });
});

describe("Autocomplete — caret keys", () => {
  it("leaves Home/End to the input while the list is open", async () => {
    render(<Autocomplete label="Fruit" options={options} />);
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "ap");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(fireEvent.keyDown(input, { key: "Home" })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "End" })).toBe(true);
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("lets Enter submit the surrounding form when the list is open with nothing highlighted", async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Autocomplete label="Fruit" options={options} />
      </form>
    );
    const input = screen.getByLabelText("Fruit");
    await user.type(input, "a");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  describe("validation / error state", () => {
    it("applies aria-invalid when error is true", () => {
      render(<Autocomplete label="Fruit" options={options} error />);
      expect(screen.getByLabelText("Fruit")).toHaveAttribute("aria-invalid", "true");
    });

    it("does not apply aria-invalid when error is false", () => {
      render(<Autocomplete label="Fruit" options={options} />);
      expect(screen.getByLabelText("Fruit")).not.toHaveAttribute("aria-invalid");
    });

    it("announces the error hint via an alert region associated with the input", () => {
      render(<Autocomplete label="Fruit" options={options} error hint="Pick a valid fruit" />);
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Pick a valid fruit");
      const input = screen.getByLabelText("Fruit");
      expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    });

    it("does not render an alert region for the plain (non-error) hint", () => {
      render(<Autocomplete label="Fruit" options={options} hint="Pick your favorite" />);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("result count live region", () => {
    it("announces matching result counts politely while open and clears on Escape", async () => {
      render(<Autocomplete label="Fruit" options={options} emptyText="No fruits found" />);
      const statusRegion = screen.getByRole("status");
      expect(statusRegion).toHaveAttribute("aria-live", "polite");
      expect(statusRegion).toHaveTextContent("");

      const input = screen.getByLabelText("Fruit");
      await user.type(input, "a");
      expect(statusRegion).toHaveTextContent("3 results available");

      await user.clear(input);
      await user.type(input, "ban");
      expect(statusRegion).toHaveTextContent("1 result available");

      await user.clear(input);
      await user.type(input, "xyz");
      expect(statusRegion).toHaveTextContent("0 results available");
      expect(screen.getByText("No fruits found")).toBeInTheDocument();

      await user.keyboard("{Escape}");
      expect(statusRegion).toHaveTextContent("");
    });
  });

  describe("disabledReason", () => {
    it("renders a lock icon and has no axe violations when disabled with disabledReason", async () => {
      const { container } = render(
        <Autocomplete
          label="Street"
          options={options}
          disabled
          disabledReason="Managed by venue profile"
        />
      );
      expect(screen.getByRole("combobox", { name: "Street" })).toBeDisabled();
      expect(container.querySelector('[class*="lockIcon"]')).toBeInTheDocument();
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });

    it("omits lock icon when not disabled or when disabledReason is omitted", () => {
      const { container, rerender } = render(
        <Autocomplete label="Street" options={options} disabledReason="Managed by venue profile" />
      );
      expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();

      rerender(<Autocomplete label="Street" options={options} disabled />);
      expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();
    });
  });
});

describe("Autocomplete caller event handlers", () => {
  const options = [{ value: "a", label: "Alpha" }];

  it("keeps keyboard selection when the caller passes onKeyDown and onFocus", () => {
    const onKeyDown = vi.fn();
    const onFocus = vi.fn();
    const onSelect = vi.fn();
    render(
      <Autocomplete
        label="Item"
        options={options}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onSelect={onSelect}
      />
    );
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onFocus).toHaveBeenCalled();
    expect(onKeyDown).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledWith(options[0]);
  });

  it("starts an uncontrolled field at defaultValue and keeps it editable", async () => {
    const onChange = vi.fn();
    render(
      <Autocomplete label="Fruit" options={options} defaultValue="Banana" onChange={onChange} />
    );
    const input = screen.getByRole("combobox");
    expect(input).toHaveValue("Banana");

    await user.type(input, "s");
    expect(input).toHaveValue("Bananas");
    expect(onChange).toHaveBeenLastCalledWith("Bananas");
  });

  it("lets a controlled value win over defaultValue", () => {
    render(<Autocomplete label="Fruit" options={options} value="Cherry" defaultValue="Banana" />);
    expect(screen.getByRole("combobox")).toHaveValue("Cherry");
  });
});
