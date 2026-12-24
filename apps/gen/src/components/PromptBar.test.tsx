import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PromptBar } from "./PromptBar.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...props
  }: {
    children?: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    [key: string]: unknown;
  }) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}
    >
      {children}
    </button>
  ),
}));

vi.mock("./PromptBar.module.css", () => ({
  default: {
    bar: "bar",
    inputRow: "inputRow",
    inputWrapper: "inputWrapper",
    input: "input",
    charCount: "charCount",
    charCountWarn: "charCountWarn",
    errorNote: "errorNote",
    hints: "hints",
  },
}));

describe("PromptBar", () => {
  const defaultProps = {
    onSubmit: vi.fn(),
    onStop: vi.fn(),
    isStreaming: false,
    disabled: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the textarea prompt input", () => {
    render(<PromptBar {...defaultProps} />);
    expect(screen.getByRole("textbox", { name: /prompt input/i })).toBeDefined();
  });

  it("renders the Generate button when not streaming", () => {
    render(<PromptBar {...defaultProps} />);
    expect(screen.getByRole("button", { name: /generate/i })).toBeDefined();
  });

  // F26: the hints line stays mounted (CSS :focus-within shows it) so focus changes
  // never resize the bar under the pointer.
  it("keeps the hints line mounted while the textarea is unfocused", () => {
    const { container } = render(<PromptBar {...defaultProps} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    expect(document.activeElement).not.toBe(textarea);
    expect(container.querySelector(".hints")).not.toBeNull();
    fireEvent.focus(textarea);
    fireEvent.blur(textarea);
    expect(container.querySelector(".hints")).not.toBeNull();
  });

  it("renders Stop button when isStreaming is true", () => {
    render(<PromptBar {...defaultProps} isStreaming={true} />);
    expect(screen.getByRole("button", { name: /stop/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /generate/i })).toBeNull();
  });

  it("calls onStop when Stop button is clicked", () => {
    const onStop = vi.fn();
    render(<PromptBar {...defaultProps} isStreaming={true} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("stops a generation clicked within 500ms of page load when no submit was recorded", () => {
    const onStop = vi.fn();
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(100);
    render(<PromptBar {...defaultProps} isStreaming={true} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it("does not abort when the second click of a double-click lands on Stop", () => {
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(5_000);
    function Harness() {
      const [streaming, setStreaming] = useState(false);
      return (
        <PromptBar
          {...defaultProps}
          isStreaming={streaming}
          onSubmit={(prompt) => {
            onSubmit(prompt);
            setStreaming(true);
          }}
          onStop={() => {
            onStop();
            setStreaming(false);
          }}
        />
      );
    }
    render(<Harness />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "a 500-row table of users" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    // The first click has already swapped Generate for Stop under the pointer.
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("a 500-row table of users");
    expect(onStop).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /stop/i })).toBeDefined();
    now.mockRestore();
  });

  it("stops a generation after the double-click window", () => {
    const onStop = vi.fn();
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(5_000);
    const { rerender } = render(
      <PromptBar {...defaultProps} isStreaming={false} onSubmit={vi.fn()} onStop={onStop} />
    );
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "dashboard" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    now.mockReturnValue(5_200);
    rerender(<PromptBar {...defaultProps} isStreaming={true} onSubmit={vi.fn()} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onStop).not.toHaveBeenCalled();

    now.mockReturnValue(5_600);
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it("calls onSubmit with trimmed prompt text when Generate is clicked", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "  Build a dashboard  " } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    expect(onSubmit).toHaveBeenCalledWith("Build a dashboard");
  });

  it("does not call onSubmit when input is empty", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("clears input after submit", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "Build a form" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    expect((textarea as HTMLTextAreaElement).value).toBe("");
  });

  it("disables the textarea when disabled prop is true", () => {
    render(<PromptBar {...defaultProps} disabled={true} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    expect((textarea as HTMLTextAreaElement).disabled).toBe(true);
  });

  it("truncates a paste past 2000 characters and keeps the counter in sync", () => {
    render(<PromptBar {...defaultProps} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "x".repeat(2500) } });
    expect((textarea as HTMLTextAreaElement).value).toHaveLength(2000);
    expect(screen.getByText("2000 / 2000")).toBeDefined();
  });

  it("seeds the input from a prompt restored after an interrupted generation", () => {
    render(<PromptBar {...defaultProps} initialPrompt="pricing page with three tiers" />);
    expect(
      (screen.getByRole("textbox", { name: /prompt input/i }) as HTMLTextAreaElement).value
    ).toBe("pricing page with three tiers");
  });

  it("shows character count", () => {
    render(<PromptBar {...defaultProps} />);
    expect(screen.getByText("0 / 2000")).toBeDefined();
  });

  it("updates character count as user types", () => {
    render(<PromptBar {...defaultProps} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "Hello" } });
    expect(screen.getByText("5 / 2000")).toBeDefined();
  });

  it("submits on Enter key press", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "Build a chart" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Build a chart");
  });

  it("does not submit on Shift+Enter", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "Build a chart" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit on Enter when isStreaming is true", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} isStreaming={true} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "Build something" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows Refine button label in refine mode", () => {
    render(<PromptBar {...defaultProps} mode="refine" />);
    expect(screen.getByRole("button", { name: /refine/i })).toBeDefined();
  });

  it("shows placeholder for refine mode", () => {
    render(<PromptBar {...defaultProps} mode="refine" />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    expect((textarea as HTMLTextAreaElement).placeholder).toBe("Refine this UI...");
  });

  it("shows New button in refine mode when onExitRefinement is provided", () => {
    const onExitRefinement = vi.fn();
    render(<PromptBar {...defaultProps} mode="refine" onExitRefinement={onExitRefinement} />);
    expect(screen.getByRole("button", { name: /new/i })).toBeDefined();
  });

  it("calls onExitRefinement when New button is clicked", () => {
    const onExitRefinement = vi.fn();
    render(<PromptBar {...defaultProps} mode="refine" onExitRefinement={onExitRefinement} />);
    fireEvent.click(screen.getByRole("button", { name: /new/i }));
    expect(onExitRefinement).toHaveBeenCalledTimes(1);
  });

  it("recalls previous prompt with ArrowUp when input is empty", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });

    // Submit a prompt to build history
    fireEvent.change(textarea, { target: { value: "First prompt" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Input is now cleared; press ArrowUp to recall
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect((textarea as HTMLTextAreaElement).value).toBe("First prompt");
  });

  it("navigates history down to clear with ArrowDown", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });

    // Build history
    fireEvent.change(textarea, { target: { value: "First prompt" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Navigate up then back down
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect((textarea as HTMLTextAreaElement).value).toBe("");
  });

  it("restores the failing prompt into the input for editing when a generation fails", () => {
    render(
      <PromptBar
        {...defaultProps}
        failedPrompt="draw a broken form"
        failedError={new Error("boom")}
      />
    );
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    expect((textarea as HTMLTextAreaElement).value).toBe("draw a broken form");
  });

  it("does not touch the input when there is no failure", () => {
    render(<PromptBar {...defaultProps} failedPrompt={null} failedError={null} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    expect((textarea as HTMLTextAreaElement).value).toBe("");
  });

  it("re-seeds the input on a second failure even if the prompt text repeats", () => {
    const { rerender } = render(
      <PromptBar {...defaultProps} failedPrompt="same prompt" failedError={new Error("first")} />
    );
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "edited away" } });

    rerender(
      <PromptBar {...defaultProps} failedPrompt="same prompt" failedError={new Error("second")} />
    );

    expect((textarea as HTMLTextAreaElement).value).toBe("same prompt");
  });

  it("shows the failure reason in the prompt panel itself, not just elsewhere on screen (#7463)", () => {
    render(
      <PromptBar
        {...defaultProps}
        failedPrompt="draw a broken form"
        failedError={new Error("boom")}
      />
    );
    expect(screen.getByText("boom")).toBeDefined();
    // PreviewPane's error Alert already announces the same message; a second
    // live alert here would make assistive tech read it twice.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows no error affordance when there is no failure", () => {
    render(<PromptBar {...defaultProps} failedPrompt={null} failedError={null} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not re-seed on an unrelated re-render when the same error persists", () => {
    const err = new Error("same error");
    const { rerender } = render(
      <PromptBar {...defaultProps} failedPrompt="original" failedError={err} />
    );
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "user is editing" } });

    // Re-render with the identical error object (e.g. the parent re-rendered
    // for an unrelated reason) — must not clobber the in-progress edit.
    rerender(<PromptBar {...defaultProps} failedPrompt="original" failedError={err} />);

    expect((textarea as HTMLTextAreaElement).value).toBe("user is editing");
  });

  it("does not re-seed a live failure's prompt after a promptless failure was shown in between", () => {
    // Live failure E1 → a selected failed history entry (no prompt to restore)
    // → back to live with E1 still set. The user's draft must survive.
    const liveError = new Error("live failure");
    const entryError = new Error("This generation failed");
    const { rerender } = render(
      <PromptBar {...defaultProps} failedPrompt="A" failedError={liveError} />
    );
    rerender(<PromptBar {...defaultProps} failedPrompt={null} failedError={entryError} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });
    fireEvent.change(textarea, { target: { value: "B draft" } });

    rerender(<PromptBar {...defaultProps} failedPrompt="A" failedError={liveError} />);

    expect((textarea as HTMLTextAreaElement).value).toBe("B draft");
  });

  it("steps backward and forward through multiple history entries with ArrowUp and ArrowDown", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i }) as HTMLTextAreaElement;

    for (const prompt of ["First prompt", "Second prompt", "Third prompt"]) {
      fireEvent.change(textarea, { target: { value: prompt } });
      fireEvent.keyDown(textarea, { key: "Enter" });
    }

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("Third prompt");

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("Second prompt");

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("First prompt");

    // Clamped at oldest entry.
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("First prompt");

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("Second prompt");

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("Third prompt");

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("");
  });

  it("exits history recall after editing so ArrowUp does not clobber the user's draft", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i }) as HTMLTextAreaElement;

    for (const prompt of ["First", "Second"]) {
      fireEvent.change(textarea, { target: { value: prompt } });
      fireEvent.keyDown(textarea, { key: "Enter" });
    }

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("Second");

    fireEvent.change(textarea, { target: { value: "Second edited" } });
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("Second edited");
  });

  it("does not submit or cancel Enter during IME composition", () => {
    const onSubmit = vi.fn();
    render(<PromptBar {...defaultProps} onSubmit={onSubmit} />);
    const textarea = screen.getByRole("textbox", { name: /prompt input/i });

    fireEvent.change(textarea, { target: { value: "にほん" } });
    const notCanceled = fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });

    expect(notCanceled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
