import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { axe } from "vitest-axe";
import { PinInput } from "./PinInput";

function getInputs(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLInputElement>("input"));
}

describe("PinInput", () => {
  describe("rendering", () => {
    it("renders input cells matching value length", () => {
      const { container } = render(<PinInput value="1234" length={4} onChange={vi.fn()} />);
      expect(getInputs(container)).toHaveLength(4);
    });

    it("renders custom length", () => {
      render(<PinInput length={6} value="123456" onChange={() => {}} />);
      const cells = screen.getAllByLabelText(/Digit \d of 6/);
      expect(cells.length).toBe(6);
    });

    it("renders exactly `length` cells when value is empty", () => {
      render(<PinInput value="" length={6} onChange={vi.fn()} />);
      expect(screen.getAllByRole("textbox")).toHaveLength(6);
    });

    it("renders `length` cells for a partial value, filling only the leading cells", () => {
      const { container } = render(<PinInput value="12" length={6} onChange={vi.fn()} />);
      const inputs = getInputs(container);
      expect(inputs).toHaveLength(6);
      expect(inputs[0]!.value).toBe("1");
      expect(inputs[1]!.value).toBe("2");
      expect(inputs[2]!.value).toBe("");
      expect(inputs[3]!.value).toBe("");
      expect(inputs[4]!.value).toBe("");
      expect(inputs[5]!.value).toBe("");
    });

    it("renders label when provided", () => {
      render(<PinInput label="Enter code" value="1" onChange={vi.fn()} />);
      expect(screen.getByText("Enter code")).toBeInTheDocument();
    });

    it("renders hint when provided", () => {
      render(<PinInput hint="Check your email" value="1" onChange={vi.fn()} />);
      expect(screen.getByText("Check your email")).toBeInTheDocument();
    });

    it("displays value in cells", () => {
      const { container } = render(<PinInput value="1234" length={4} onChange={vi.fn()} />);
      const inputs = getInputs(container);
      expect(inputs[0]!.value).toBe("1");
      expect(inputs[1]!.value).toBe("2");
      expect(inputs[2]!.value).toBe("3");
      expect(inputs[3]!.value).toBe("4");
    });

    it("renders as password inputs when mask=true", () => {
      const { container } = render(<PinInput value="12" mask onChange={vi.fn()} />);
      const passwordInputs = container.querySelectorAll("input[type='password']");
      expect(passwordInputs.length).toBeGreaterThan(0);
    });

    it("renders disabled state", () => {
      const { container } = render(<PinInput value="1234" disabled onChange={vi.fn()} />);
      for (const input of getInputs(container)) {
        expect(input).toBeDisabled();
      }
    });
  });

  describe("interactions", () => {
    it("shows typed digits when value and onChange are omitted", () => {
      const { container } = render(<PinInput label="4-digit (default)" />);
      const inputs = getInputs(container);
      inputs[0]!.focus();
      fireEvent.change(inputs[0]!, { target: { value: "1" } });
      fireEvent.change(inputs[1]!, { target: { value: "2" } });
      const next = getInputs(container);
      expect(next[0]!.value).toBe("1");
      expect(next[1]!.value).toBe("2");
      expect(next[2]!.value).toBe("");
      expect(next[3]!.value).toBe("");
      expect(document.activeElement).toBe(next[2]);
    });

    it("keeps a provided value when the parent does not update it", () => {
      const { container } = render(<PinInput label="With value" value="42" />);
      const inputs = getInputs(container);
      fireEvent.change(inputs[0]!, { target: { value: "9" } });
      const next = getInputs(container);
      expect(next[0]!.value).toBe("4");
      expect(next[1]!.value).toBe("2");
    });

    it("calls onChange when digit entered", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="1" length={4} onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.change(inputs[0]!, { target: { value: "5" } });
      expect(onChange).toHaveBeenCalledWith("5");
    });

    it("calls onChange with full value when last cell filled", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="1234" length={4} onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.change(inputs[3]!, { target: { value: "9" } });
      expect(onChange).toHaveBeenCalledWith("1239");
    });

    it("handles backspace to clear current cell", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="12" length={4} onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.keyDown(inputs[1]!, { key: "Backspace" });
      expect(onChange).toHaveBeenCalled();
    });

    it("handles backspace on empty cell focuses previous", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="10" length={4} onChange={onChange} />);
      const inputs = getInputs(container);
      inputs[1]!.focus();
      fireEvent.keyDown(inputs[1]!, { key: "Backspace" });
      expect(onChange).toHaveBeenCalled();
    });

    it("handles arrow key navigation", () => {
      const { container } = render(<PinInput value="1234" length={4} onChange={vi.fn()} />);
      const inputs = getInputs(container);
      inputs[0]!.focus();
      fireEvent.keyDown(inputs[0]!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(inputs[1]);

      fireEvent.keyDown(inputs[1]!, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(inputs[0]);
    });

    it("handles paste", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="1" length={4} onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.paste(inputs[0]!, {
        clipboardData: { getData: () => "5678" },
      });
      expect(onChange).toHaveBeenCalled();
      const call = onChange.mock.calls[0]![0];
      expect(call).toContain("5");
    });

    it("rejects non-numeric chars in numeric mode", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="1" type="numeric" onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.change(inputs[0]!, { target: { value: "a" } });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("accepts alphanumeric chars in alphanumeric mode", () => {
      const onChange = vi.fn();
      const { container } = render(<PinInput value="A" type="alphanumeric" onChange={onChange} />);
      const inputs = getInputs(container);
      fireEvent.change(inputs[0]!, { target: { value: "B" } });
      expect(onChange).toHaveBeenCalled();
    });
  });

  describe("styling and attributes", () => {
    it("applies sm size class", () => {
      const { container } = render(<PinInput value="1" size="sm" onChange={vi.fn()} />);
      expect(container.querySelector("[class*='sm']")).toBeTruthy();
    });

    it("applies error class", () => {
      const { container } = render(<PinInput value="1" error onChange={vi.fn()} />);
      expect(container.querySelector("[class*='error']")).toBeTruthy();
    });

    it("has role=group on the cells container", () => {
      render(<PinInput label="Code" />);
      expect(screen.getByRole("group")).toBeInTheDocument();
    });

    it("has aria-label on each cell", () => {
      const { container } = render(<PinInput value="1234" length={4} onChange={vi.fn()} />);
      const inputs = getInputs(container);
      expect(inputs[0]!.getAttribute("aria-label")).toBe("Digit 1 of 4");
      expect(inputs[3]!.getAttribute("aria-label")).toBe("Digit 4 of 4");
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<PinInput ref={ref} value="1" onChange={vi.fn()} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("accessibility", () => {
    it("passes axe with value set", async () => {
      const { container } = render(
        <PinInput label="Verification code" length={4} value="1234" onChange={() => {}} />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });

  it("does not emit 'undefined' in wrapper className", () => {
    const { container } = render(<PinInput />);
    expect(container.firstElementChild?.className).not.toMatch(/undefined/);
  });
});

describe("PinInput — required marker + aria-live announcements", () => {
  it("renders the required marker when required", () => {
    render(<PinInput label="Code" required value="12" onChange={() => {}} />);
    expect(screen.getByText("*", { exact: false })).toBeInTheDocument();
  });

  it("renders the optional marker only when showOptional is true and required is false", () => {
    const { rerender } = render(<PinInput label="Door PIN" showOptional />);
    expect(screen.getByText("(optional)")).toBeInTheDocument();

    rerender(<PinInput label="Door PIN" showOptional required />);
    expect(screen.queryByText("(optional)")).not.toBeInTheDocument();
    expect(screen.getByText("*", { exact: false })).toBeInTheDocument();
  });

  it("passes axe with showOptional", async () => {
    const { container } = render(<PinInput label="Door PIN" showOptional />);
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("announces completion via a polite status region when all cells are filled", () => {
    render(<PinInput label="Code" length={4} value="1234" onChange={() => {}} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Code complete");
  });

  // role="alert" on a freshly-mounted node is spec-reliable for insertion-
  // with-content, unlike the old always-mounted echo region. See #4833.
  it("announces the error hint via an alert region", () => {
    render(
      <PinInput label="Code" length={4} error hint="Code expired" value="12" onChange={() => {}} />
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Code expired");
  });

  it("does not duplicate the error message into a separate hidden echo node", () => {
    render(
      <PinInput label="Code" length={4} error hint="Code expired" value="12" onChange={() => {}} />
    );
    expect(screen.getAllByText("Code expired")).toHaveLength(1);
  });
});

describe("PinInput — onComplete", () => {
  it("calls onComplete exactly once with the full value when the final digit is typed", () => {
    const onComplete = vi.fn();
    const { container } = render(
      <PinInput value="123" length={4} onChange={() => {}} onComplete={onComplete} />
    );
    const inputs = getInputs(container);
    fireEvent.change(inputs[3]!, { target: { value: "4" } });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("1234");
  });

  it("does not call onComplete while the value is shorter than length", () => {
    const onComplete = vi.fn();
    const { container } = render(
      <PinInput value="1" length={4} onChange={() => {}} onComplete={onComplete} />
    );
    const inputs = getInputs(container);
    fireEvent.change(inputs[1]!, { target: { value: "2" } });
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe("PinInput — error and required semantics", () => {
  it("marks every cell aria-invalid when error is true", () => {
    render(<PinInput value="" length={4} error hint="Code expired" onChange={vi.fn()} />);
    for (const cell of screen.getAllByLabelText(/Digit \d of 4/)) {
      expect(cell).toHaveAttribute("aria-invalid", "true");
    }
  });

  it("does not set aria-invalid when there is no error", () => {
    render(<PinInput value="" length={4} onChange={vi.fn()} />);
    for (const cell of screen.getAllByLabelText(/Digit \d of 4/)) {
      expect(cell).not.toHaveAttribute("aria-invalid");
    }
  });

  it("marks every cell aria-required when required", () => {
    render(<PinInput value="" length={4} required label="Code" onChange={vi.fn()} />);
    for (const cell of screen.getAllByLabelText(/Digit \d of 4/)) {
      expect(cell).toHaveAttribute("aria-required", "true");
    }
  });

  it("keeps the group's aria-describedby pointing at a rendered element in error state", () => {
    render(<PinInput value="" length={4} error hint="Code expired" onChange={vi.fn()} />);
    const group = screen.getByRole("group");
    const id = group.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id as string)).toHaveTextContent("Code expired");
  });
});

describe("PinInput — OTP autofill, paste, disabled, and length guards", () => {
  it("spreads multi-character one-time-code autofill across cells and fires onComplete", () => {
    const onChange = vi.fn();
    const onComplete = vi.fn();
    const { container } = render(
      <PinInput length={6} onChange={onChange} onComplete={onComplete} />
    );
    const inputs = getInputs(container);
    expect(inputs[0]).not.toHaveAttribute("maxLength", "1");

    fireEvent.change(inputs[0]!, { target: { value: "123-456" } });
    expect(onChange).toHaveBeenCalledWith("123456");
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("123456");
    const next = getInputs(container);
    expect(next.map((el) => el.value)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(document.activeElement).toBe(next[5]);
  });

  it("replaces a filled cell when a single new digit is typed without clearing first", () => {
    const onChange = vi.fn();
    const { container } = render(<PinInput value="12" length={4} onChange={onChange} />);
    const inputs = getInputs(container);
    fireEvent.change(inputs[0]!, { target: { value: "15" } });
    expect(onChange).toHaveBeenCalledWith("52");
  });

  it("does not emit onChange when pasted text has no valid characters", () => {
    const onChange = vi.fn();
    const { container } = render(
      <PinInput value="1" length={4} type="numeric" onChange={onChange} />
    );
    const inputs = getInputs(container);
    fireEvent.paste(inputs[0]!, {
      clipboardData: { getData: () => "abcd" },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores change, keyDown, and paste events when disabled", () => {
    const onChange = vi.fn();
    const onComplete = vi.fn();
    const { container } = render(
      <PinInput value="12" length={4} disabled onChange={onChange} onComplete={onComplete} />
    );
    const inputs = getInputs(container);
    fireEvent.change(inputs[2]!, { target: { value: "3" } });
    fireEvent.keyDown(inputs[1]!, { key: "Backspace" });
    fireEvent.paste(inputs[0]!, {
      clipboardData: { getData: () => "9999" },
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("normalizes non-positive length to 1 without falsely announcing completion", () => {
    const { container } = render(<PinInput length={0} value="" onChange={vi.fn()} />);
    expect(getInputs(container)).toHaveLength(1);
    expect(screen.getByRole("status")).not.toHaveTextContent("Code complete");
  });
});

describe("PinInput correcting one cell", () => {
  it.each([
    ["uncontrolled", false],
    ["controlled", true],
  ])("keeps later digits in place when an earlier one is deleted (%s)", (_name, controlled) => {
    const onComplete = vi.fn();
    function Harness() {
      const [value, setValue] = useState("");
      return (
        <PinInput onComplete={onComplete} {...(controlled ? { value, onChange: setValue } : {})} />
      );
    }
    const { container } = render(<Harness />);
    const inputs = getInputs(container);
    fireEvent.paste(inputs[0]!, { clipboardData: { getData: () => "1234" } });
    onComplete.mockClear();

    fireEvent.keyDown(inputs[1]!, { key: "Backspace" });
    expect(inputs.map((i) => i.value)).toEqual(["1", "", "3", "4"]);
    expect(onComplete).not.toHaveBeenCalled();

    fireEvent.change(inputs[1]!, { target: { value: "5" } });
    expect(inputs.map((i) => i.value)).toEqual(["1", "5", "3", "4"]);
    expect(onComplete).toHaveBeenCalledWith("1534");
  });

  it("drops the gap when the parent sets a new value", () => {
    const { container, rerender } = render(<PinInput value="1234" onChange={vi.fn()} />);
    const inputs = getInputs(container);
    fireEvent.keyDown(inputs[1]!, { key: "Backspace" });
    rerender(<PinInput value="" onChange={vi.fn()} />);
    expect(inputs.map((i) => i.value)).toEqual(["", "", "", ""]);
  });
});

describe("PinInput retyping a digit a cell already holds", () => {
  it("advances focus, so a re-entered code is not shifted left", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<PinInput onChange={onChange} />);
    const inputs = getInputs(container);
    await user.click(inputs[0]!);
    await user.keyboard("1111");

    await user.click(inputs[0]!);
    await user.keyboard("1234");

    expect(inputs.map((i) => i.value)).toEqual(["1", "2", "3", "4"]);
    expect(onChange).toHaveBeenLastCalledWith("1234");
  });
});
