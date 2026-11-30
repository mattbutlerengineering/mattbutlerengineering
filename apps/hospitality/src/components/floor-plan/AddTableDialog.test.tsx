import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FOCUSABLE_SELECTOR } from "@mattbutlerengineering/rialto/hooks";
import { AddTableDialog } from "./AddTableDialog.js";

vi.mock("./AddTableDialog.module.css", () => ({
  default: {
    overlay: "overlay",
    dialog: "dialog",
    dialogHeader: "dialogHeader",
    dialogTitle: "dialogTitle",
    closeButton: "closeButton",
    errorBanner: "errorBanner",
    form: "form",
    fieldGroup: "fieldGroup",
    row: "row",
    label: "label",
    required: "required",
    input: "input",
    shapeSelector: "shapeSelector",
    shapeButton: "shapeButton",
    shapeButtonActive: "shapeButtonActive",
    shapeIcon: "shapeIcon",
    shapeLabel: "shapeLabel",
    dialogFooter: "dialogFooter",
    cancelButton: "cancelButton",
    submitButton: "submitButton",
  },
}));

describe("AddTableDialog", () => {
  const defaultProps = {
    venueId: "venue-1",
    floorPlanId: "fp-1",
    onSubmit: vi.fn(),
    onClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    defaultProps.onSubmit.mockResolvedValue(undefined);
  });

  it("renders dialog with form fields", () => {
    render(<AddTableDialog {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Add Table" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Table Name/)).toBeInTheDocument();
    expect(screen.getByLabelText("Capacity")).toBeInTheDocument();
    expect(screen.getByLabelText("Min Covers")).toBeInTheDocument();
  });

  it("has an accessible name matching the dialog heading", () => {
    render(<AddTableDialog {...defaultProps} />);
    expect(screen.getByRole("dialog", { name: "Add Table" })).toBeInTheDocument();
  });

  it("has default capacity of 4 and min covers of 1", () => {
    render(<AddTableDialog {...defaultProps} />);
    expect(screen.getByLabelText("Capacity")).toHaveValue(4);
    expect(screen.getByLabelText("Min Covers")).toHaveValue(1);
  });

  it("renders 3 shape buttons with rectangle selected by default", () => {
    render(<AddTableDialog {...defaultProps} />);
    const rectButton = screen.getByRole("button", { name: /Rectangle/i });
    const squareButton = screen.getByRole("button", { name: /Square/i });
    const circleButton = screen.getByRole("button", { name: /Circle/i });

    expect(rectButton).toHaveAttribute("aria-pressed", "true");
    expect(squareButton).toHaveAttribute("aria-pressed", "false");
    expect(circleButton).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles shape selection", async () => {
    render(<AddTableDialog {...defaultProps} />);
    const circleButton = screen.getByRole("button", { name: /Circle/i });
    await userEvent.click(circleButton);

    expect(circleButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Rectangle/i })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("shows error when submitting whitespace-only name via form", async () => {
    const { container } = render(<AddTableDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Table Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByText("Table name is required.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("shows error when min covers exceeds capacity", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    const capacityInput = screen.getByLabelText(/Capacity/);
    await userEvent.clear(capacityInput);
    await userEvent.type(capacityInput, "2");
    const minCoversInput = screen.getByLabelText(/Min Covers/);
    await userEvent.clear(minCoversInput);
    await userEvent.type(minCoversInput, "4");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Min covers cannot exceed capacity.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("announces the validation error to screen readers via role=alert", async () => {
    const { container } = render(<AddTableDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Table Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Table name is required.");
    });
  });

  it("submits with correct data for rectangle shape", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(defaultProps.onSubmit).toHaveBeenCalledWith({
        name: "Table 1",
        capacity: 4,
        minCovers: 1,
        venueId: "venue-1",
        floorPlanId: "fp-1",
        shapeMetadata: {
          shape: "rectangle",
          x: 400,
          y: 300,
          width: 80,
          height: 60,
        },
      });
    });
  });

  it("submits with circle shape dimensions", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Round Top");
    await userEvent.click(screen.getByRole("button", { name: /Circle/i }));
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(defaultProps.onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Round Top",
          shapeMetadata: expect.objectContaining({
            shape: "circle",
            width: 70,
            height: 70,
          }),
        })
      );
    });
  });

  it("shows error when onSubmit rejects", async () => {
    defaultProps.onSubmit.mockRejectedValue(new Error("API failure"));

    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(screen.getByText("API failure")).toBeInTheDocument();
    });
  });

  it("shows generic error for non-Error rejections", async () => {
    defaultProps.onSubmit.mockRejectedValue("unknown");

    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "T1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to create table.")).toBeInTheDocument();
    });
  });

  it("disables inputs while submitting", async () => {
    let resolveSubmit: () => void;
    defaultProps.onSubmit.mockReturnValue(new Promise<void>((r) => (resolveSubmit = r)));

    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    expect(screen.getByLabelText(/Table Name/)).toBeDisabled();
    expect(screen.getByLabelText("Capacity")).toBeDisabled();
    expect(screen.getByLabelText("Min Covers")).toBeDisabled();
    expect(screen.getByText("Adding...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    resolveSubmit!();
    await waitFor(() => {
      expect(screen.getByText("Add Table")).toBeInTheDocument();
    });
  });

  it("calls onClose when cancel clicked", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose when close button clicked", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose on Escape key", () => {
    const { container } = render(<AddTableDialog {...defaultProps} />);
    const overlay = container.firstChild as HTMLElement;
    fireEvent.keyDown(overlay, { key: "Escape" });
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("trims whitespace-only name", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.clear(screen.getByLabelText(/Table Name/));
    await userEvent.type(screen.getByLabelText(/Table Name/), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    expect(screen.getByText("Table name is required.")).toBeDefined();
  });

  describe("accessibility (focus trap + return focus)", () => {
    it("traps Tab focus within the dialog", () => {
      const { container } = render(<AddTableDialog {...defaultProps} />);
      const focusable = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      last.focus();
      fireEvent.keyDown(document.activeElement!, { key: "Tab" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(last);
    });

    it("returns focus to the trigger element when closed via Cancel", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      render(<AddTableDialog {...defaultProps} />);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(document.activeElement).toBe(trigger);
      document.body.removeChild(trigger);
    });

    it("returns focus to the trigger element on Escape", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      const { container } = render(<AddTableDialog {...defaultProps} />);
      const overlay = container.firstChild as HTMLElement;
      fireEvent.keyDown(overlay, { key: "Escape" });

      expect(defaultProps.onClose).toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
      document.body.removeChild(trigger);
    });

    it("returns focus when closed via backdrop click", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      const { container } = render(<AddTableDialog {...defaultProps} />);
      const overlay = container.firstChild as HTMLElement;
      fireEvent.click(overlay);

      expect(defaultProps.onClose).toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
      document.body.removeChild(trigger);
    });
  });

  it.each([
    [
      { width: 1200, height: 800 },
      { x: 600, y: 400 },
    ],
    [
      { width: 2000, height: 1200 },
      { x: 1000, y: 600 },
    ],
  ])("places the new table at the centre of a %o canvas", async (canvas, centre) => {
    const user = userEvent.setup();
    render(<AddTableDialog {...defaultProps} canvas={canvas} />);
    await user.type(screen.getByLabelText(/Table Name/), "T1");
    await user.click(screen.getByRole("button", { name: /^add table$/i }));
    await waitFor(() => expect(defaultProps.onSubmit).toHaveBeenCalled());
    const sent = defaultProps.onSubmit.mock.calls[0]![0];
    expect(sent.shapeMetadata).toMatchObject(centre);
  });

  it("does not drop the new table onto an existing one", async () => {
    const user = userEvent.setup();
    render(
      <AddTableDialog
        {...defaultProps}
        canvas={{ width: 1200, height: 800 }}
        existingTables={[{ x: 600, y: 400, width: 80, height: 60 }]}
      />
    );
    await user.type(screen.getByLabelText(/Table Name/), "T1");
    await user.click(screen.getByRole("button", { name: /^add table$/i }));
    await waitFor(() => expect(defaultProps.onSubmit).toHaveBeenCalled());
    const { x, y } = defaultProps.onSubmit.mock.calls[0]![0].shapeMetadata;
    expect(Math.abs(x - 600) >= 80 || Math.abs(y - 400) >= 60).toBe(true);
  });
});
