import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TextAreaPage } from "./TextAreaPage";

const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");

afterEach(() => {
  if (originalScrollHeight) {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
  }
});

vi.mock("../components/PropsTable", () => ({
  PropsTable: () => null,
}));

describe("TextAreaPage character limit", () => {
  it("counts an emoji as one character in the character-limit demo", () => {
    render(<TextAreaPage />);

    fireEvent.change(screen.getByRole("textbox", { name: "With character limit" }), {
      target: { value: "😀".repeat(100) },
    });

    expect(screen.getByText("100/140")).toBeInTheDocument();
  });
});

describe("TextAreaPage usage example", () => {
  it("clears both debrief fields and the character counter on Discard", async () => {
    const user = userEvent.setup();
    render(<TextAreaPage />);

    const feedback = screen.getByRole("textbox", { name: "Driver Feedback" });
    const notes = screen.getByRole("textbox", { name: "Engineer Notes" });

    await user.type(feedback, "Rear locked under braking");
    await user.type(notes, "Front wing +1");

    expect(feedback).toHaveValue("Rear locked under braking");
    expect(notes).toHaveValue("Front wing +1");
    expect(screen.getByText("25/500")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(feedback).toHaveValue("");
    expect(notes).toHaveValue("");
    expect(screen.getByText("0/500")).toBeInTheDocument();
  });

  it("clears the debrief fields when Discard is activated with Enter or Space", async () => {
    const user = userEvent.setup();
    render(<TextAreaPage />);

    const feedback = screen.getByRole("textbox", { name: "Driver Feedback" });
    const notes = screen.getByRole("textbox", { name: "Engineer Notes" });
    const discard = screen.getByRole("button", { name: "Discard" });

    await user.type(feedback, "Understeer");
    await user.type(notes, "Check pressures");
    discard.focus();
    await user.keyboard("{Enter}");

    expect(feedback).toHaveValue("");
    expect(notes).toHaveValue("");

    await user.type(feedback, "Oversteer");
    discard.focus();
    await user.keyboard(" ");

    expect(feedback).toHaveValue("");
    expect(notes).toHaveValue("");
  });
});

describe("TextAreaPage playground auto resize", () => {
  it("grows Session Notes to the existing content when Auto resize is turned on", async () => {
    const user = userEvent.setup();
    render(<TextAreaPage />);

    const notes = screen.getByRole("textbox", { name: "Session Notes" });
    fireEvent.change(notes, {
      target: {
        value: ["Line 1", "Line 2", "Line 3", "Line 4", "Line 5", "Line 6", "Line 7"].join("\n"),
      },
    });
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return 196;
      },
    });

    expect(notes.style.height).toBe("");

    await user.click(screen.getByRole("checkbox", { name: "Auto resize" }));

    expect(notes.style.height).toBe("196px");
  });
});
