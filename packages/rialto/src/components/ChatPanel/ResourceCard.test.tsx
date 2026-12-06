import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { describe, it, expect } from "vitest";
import { ResourceCard } from "./ResourceCard.js";
import type { FieldDescriptor } from "./useChatStream.js";

const FIELDS: FieldDescriptor[] = [
  { field: "guestName", kind: "text", label: "Guest", value: "Ada" },
  { field: "notes", kind: "longText", label: "Notes" },
];

describe("ResourceCard", () => {
  it("renders the fields read-only under its title", () => {
    render(<ResourceCard title="Reservation" fields={FIELDS} />);
    expect(screen.getByRole("region", { name: "Reservation" })).toBeInTheDocument();
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders with and without an icon", () => {
    const { rerender } = render(
      <ResourceCard title="Reservation" fields={FIELDS} icon={<svg data-testid="sticker" />} />
    );
    expect(screen.getByTestId("sticker")).toBeInTheDocument();
    rerender(<ResourceCard title="Reservation" fields={FIELDS} />);
    expect(screen.queryByTestId("sticker")).not.toBeInTheDocument();
  });

  it("renders no empty list when there are no fields", () => {
    const { container } = render(<ResourceCard title="Reservation" fields={[]} />);
    expect(container.querySelector("dl")).toBeNull();
  });

  it("has no axe violations", async () => {
    const { container } = render(<ResourceCard title="Reservation" fields={FIELDS} />);
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});
