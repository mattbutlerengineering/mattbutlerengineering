import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TextAreaPage } from "./TextAreaPage";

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
