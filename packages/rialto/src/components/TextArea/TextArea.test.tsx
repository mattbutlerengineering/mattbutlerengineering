/**
 * Unit tests for TextArea — focused on accessibility attributes for
 * readOnly / disabled / error states.
 */
import { describe, it, expect, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { TextArea } from "./TextArea";

describe("TextArea — readOnly + aria-disabled anti-pattern", () => {
  it("does not set aria-disabled when readOnly is true and disabled is false", () => {
    render(<TextArea label="Notes" readOnly />);
    const textarea = screen.getByLabelText("Notes");
    expect(textarea).not.toHaveAttribute("aria-disabled");
    expect(textarea).toHaveAttribute("readonly");
    expect(textarea).not.toBeDisabled();
  });

  it("uses native disabled (not aria-disabled) when disabled is true", () => {
    render(<TextArea label="Notes" disabled />);
    const textarea = screen.getByLabelText("Notes");
    expect(textarea).toBeDisabled();
    expect(textarea).not.toHaveAttribute("aria-disabled");
  });

  it("does not force readOnly when only disabled is true", () => {
    render(<TextArea label="Notes" disabled />);
    const textarea = screen.getByLabelText("Notes");
    expect(textarea).not.toHaveAttribute("readonly");
  });
});

describe("TextArea — accessible name", () => {
  it("supports an accessible name via aria-label without a visible label", () => {
    render(<TextArea aria-label="Bio" />);
    expect(screen.getByRole("textbox", { name: "Bio" })).toBeInTheDocument();
  });
});

describe("TextArea — required marker + aria-live announcements", () => {
  it("renders the required marker when required", () => {
    render(<TextArea label="Bio" required />);
    expect(screen.getByText("*", { exact: false })).toBeInTheDocument();
  });

  it("announces the character count via a polite status region", () => {
    render(<TextArea label="Bio" maxLength={200} value="hello" onChange={() => {}} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("5 of 200 characters");
  });

  // role="alert" on a freshly-mounted node is spec-reliable for insertion-
  // with-content, unlike the old always-mounted echo region. See #4833.
  it("announces the error hint via an alert region", () => {
    render(<TextArea label="Bio" error hint="Too long" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Too long");
  });

  it("does not duplicate the error message into a separate hidden echo node", () => {
    render(<TextArea label="Bio" error hint="Too long" />);
    expect(screen.getAllByText("Too long")).toHaveLength(1);
  });
});

describe("TextArea — aria-invalid when over the character limit", () => {
  it("sets aria-invalid when the value exceeds maxLength, even without the error prop", () => {
    render(<TextArea label="Bio" maxLength={10} value="12345678901" onChange={() => {}} />);
    expect(screen.getByLabelText("Bio")).toHaveAttribute("aria-invalid", "true");
  });

  it("does not set aria-invalid when under the character limit", () => {
    render(<TextArea label="Bio" maxLength={10} value="hello" onChange={() => {}} />);
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("aria-invalid");
  });

  it("stays aria-invalid when error is explicitly true and under the limit", () => {
    render(<TextArea label="Bio" error maxLength={10} value="hello" onChange={() => {}} />);
    expect(screen.getByLabelText("Bio")).toHaveAttribute("aria-invalid", "true");
  });

  it("describes the textarea by the character counter", () => {
    render(<TextArea label="Bio" maxLength={10} value="hello" onChange={() => {}} />);
    const textarea = screen.getByLabelText("Bio");
    const describedBy = textarea.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const counter = document.getElementById(describedBy!.split(" ")[0]!);
    expect(counter).toHaveTextContent("5/10");
  });

  it("describes an over-limit textarea by the counter that shows the overflow", () => {
    render(<TextArea label="Bio" maxLength={500} value={"x".repeat(2000)} onChange={() => {}} />);
    const textarea = screen.getByLabelText("Bio");
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    const describedBy = textarea.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const ids = describedBy!.split(" ");
    const describedText = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(describedText).toMatch(/2000\/500/);
  });

  it("keeps the hint in aria-describedby alongside the counter", () => {
    render(
      <TextArea
        label="Bio"
        hint="Brief career summary"
        maxLength={500}
        value="hello"
        onChange={() => {}}
      />
    );
    const textarea = screen.getByLabelText("Bio");
    const describedBy = textarea.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const ids = describedBy!.split(" ");
    const describedText = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(describedText).toMatch(/Brief career summary/);
    expect(describedText).toMatch(/5\/500/);
  });
});

describe("TextArea — character count", () => {
  const counter = (text: string) => screen.getByText(text, { selector: "span" });

  it("counts plain ASCII the same in the counter, status text, and validity", () => {
    render(<TextArea label="Bio" maxLength={140} value="hello" onChange={() => {}} />);
    expect(counter("5/140")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("5 of 140 characters");
    expect(screen.getByRole("status")).not.toHaveTextContent("over limit");
    const textarea = screen.getByLabelText("Bio");
    expect(textarea).not.toHaveAttribute("aria-invalid");
    expect(textarea).not.toHaveAttribute("maxlength");
  });

  it("counts UTF-16 code units by default, matching String.length limits", () => {
    render(<TextArea label="Bio" maxLength={140} value={"😀".repeat(100)} onChange={() => {}} />);
    expect(counter("200/140")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("200 of 140 characters, over limit");
    expect(screen.getByLabelText("Bio")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("maxlength");
  });

  it("counts 100 emoji as 100 of 140 when countGraphemes is set", () => {
    render(
      <TextArea
        label="Bio"
        maxLength={140}
        countGraphemes
        value={"😀".repeat(100)}
        onChange={() => {}}
      />
    );
    expect(counter("100/140")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("100 of 140 characters");
    expect(screen.getByRole("status")).not.toHaveTextContent("over limit");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("aria-invalid");
  });

  it("counts a combined family emoji as one character when countGraphemes is set", () => {
    render(<TextArea label="Bio" maxLength={140} countGraphemes value="👨‍👩‍👧" onChange={() => {}} />);
    expect(counter("1/140")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 140 characters");
    expect(screen.getByRole("status")).not.toHaveTextContent("over limit");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("aria-invalid");
  });

  it("marks over limit only after the grapheme count passes maxLength", () => {
    const { rerender } = render(
      <TextArea
        label="Bio"
        maxLength={2}
        countGraphemes
        value={"😀".repeat(2)}
        onChange={() => {}}
      />
    );
    expect(counter("2/2")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2 characters");
    expect(screen.getByRole("status")).not.toHaveTextContent("over limit");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("aria-invalid");

    rerender(
      <TextArea
        label="Bio"
        maxLength={2}
        countGraphemes
        value={"😀".repeat(3)}
        onChange={() => {}}
      />
    );
    expect(counter("3/2")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("3 of 2 characters, over limit");
    expect(screen.getByLabelText("Bio")).toHaveAttribute("aria-invalid", "true");
  });

  it("counts graphemes while typing in an uncontrolled textarea", () => {
    render(<TextArea label="Bio" maxLength={140} countGraphemes />);
    fireEvent.change(screen.getByLabelText("Bio"), { target: { value: "👨‍👩‍👧😀" } });
    expect(counter("2/140")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("2 of 140 characters");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Bio")).not.toHaveAttribute("maxlength");
  });
});

describe("TextArea — auto resize", () => {
  const originalScrollHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollHeight"
  );

  afterEach(() => {
    if (originalScrollHeight) {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
    }
  });

  function stubScrollHeight(value: number) {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return value;
      },
    });
  }

  it("grows to fit existing content when autoResize turns on", () => {
    stubScrollHeight(196);
    const { rerender } = render(
      <TextArea label="Session Notes" value={"Line\n".repeat(7)} onChange={() => {}} rows={3} />
    );
    const textarea = screen.getByLabelText("Session Notes");

    rerender(
      <TextArea
        label="Session Notes"
        value={"Line\n".repeat(7)}
        onChange={() => {}}
        rows={3}
        autoResize
      />
    );

    expect(textarea.style.height).toBe("196px");
  });

  it("resizes when a controlled autoResize value is replaced", () => {
    stubScrollHeight(196);
    const { rerender } = render(
      <TextArea label="Session Notes" value={"Line\n".repeat(7)} onChange={() => {}} autoResize />
    );
    const textarea = screen.getByLabelText("Session Notes");
    expect(textarea.style.height).toBe("196px");

    stubScrollHeight(80);
    rerender(<TextArea label="Session Notes" value="" onChange={() => {}} autoResize />);
    expect(textarea.style.height).toBe("80px");
  });

  it("keeps a manual height when autoResize is off and the value changes", () => {
    const { rerender } = render(
      <TextArea label="Session Notes" value="hello" onChange={() => {}} rows={3} />
    );
    const textarea = screen.getByLabelText("Session Notes");
    textarea.style.height = "240px";

    rerender(<TextArea label="Session Notes" value="hello world" onChange={() => {}} rows={3} />);

    expect(textarea.style.height).toBe("240px");
  });

  it("keeps a manual height when autoResize is off and the user types", () => {
    render(<TextArea label="Session Notes" rows={3} />);
    const textarea = screen.getByLabelText("Session Notes");
    textarea.style.height = "240px";

    fireEvent.change(textarea, { target: { value: "typed" } });

    expect(textarea.style.height).toBe("240px");
  });

  it("clears the auto-resize height when autoResize turns off", () => {
    stubScrollHeight(196);
    const { rerender } = render(
      <TextArea
        label="Session Notes"
        value={"Line\n".repeat(7)}
        onChange={() => {}}
        rows={3}
        autoResize
      />
    );
    const textarea = screen.getByLabelText("Session Notes");
    expect(textarea.style.height).toBe("196px");

    rerender(
      <TextArea label="Session Notes" value={"Line\n".repeat(7)} onChange={() => {}} rows={3} />
    );

    expect(textarea.style.height).toBe("");
  });
});
