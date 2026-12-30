import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddTableDialog } from "./AddTableDialog.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";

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

  it("shows an error and does not submit when capacity is cleared", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.clear(screen.getByLabelText(/Capacity/));
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Capacity must be at least 1.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("shows an error and does not submit when min covers is cleared", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.clear(screen.getByLabelText(/Min Covers/));
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Min covers must be at least 1.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("shows an error and does not submit when capacity is a decimal", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    const capacityInput = screen.getByLabelText("Capacity");
    await userEvent.clear(capacityInput);
    await userEvent.type(capacityInput, "2.5");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Capacity must be at least 1.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("shows an error and does not submit when capacity is scientific notation", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    const capacityInput = screen.getByLabelText("Capacity");
    await userEvent.clear(capacityInput);
    await userEvent.type(capacityInput, "1e2");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Capacity must be at least 1.")).toBeInTheDocument();
    });
    expect(defaultProps.onSubmit).not.toHaveBeenCalled();
  });

  it("shows an error and does not submit when min covers is a decimal", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    const minCoversInput = screen.getByLabelText("Min Covers");
    await userEvent.clear(minCoversInput);
    await userEvent.type(minCoversInput, "1.5");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => {
      expect(screen.getByText("Min covers must be at least 1.")).toBeInTheDocument();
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

  it("marks the table name field required, matching its visible asterisk", () => {
    render(<AddTableDialog {...defaultProps} />);
    expect(screen.getByLabelText(/Table Name/)).toBeRequired();
  });

  it("marks the invalid field aria-invalid and describes it by the error message", async () => {
    const { container } = render(<AddTableDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Table Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent("Table name is required.");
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

  it("ignores duplicate submissions while adding a table is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onSubmit = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce(undefined);
    render(<AddTableDialog {...defaultProps} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByLabelText(/Table Name/), { target: { value: "Table 1" } });
    const button = screen.getByRole("button", { name: "Add Table" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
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
    defaultProps.onSubmit.mockRejectedValue(
      new Error("POST /api/v1/tables failed: 500 Internal Server Error")
    );

    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
    });
    expect(screen.queryByText(/POST .* failed/i)).not.toBeInTheDocument();
    await waitFor(() => {});
  });

  it("shows generic error for non-Error rejections", async () => {
    defaultProps.onSubmit.mockRejectedValue("unknown");

    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "T1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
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

  it("calls onClose on Escape key", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.keyboard("{Escape}");
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose when the backdrop is clicked", async () => {
    render(<AddTableDialog {...defaultProps} />);
    const backdrop = screen.getByRole("dialog").parentElement!;
    await userEvent.click(backdrop);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("ignores Escape, backdrop and close while submitting", async () => {
    defaultProps.onSubmit.mockReturnValue(new Promise<void>(() => {}));
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    await screen.findByRole("button", { name: /Creating|Adding/ });

    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("dialog").parentElement!);
    await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("keeps the dialog open after a failed submit", async () => {
    defaultProps.onSubmit.mockRejectedValue(new Error("nope"));
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Table Name/), "Table 1");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    expect(await screen.findByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("trims whitespace-only name", async () => {
    render(<AddTableDialog {...defaultProps} />);
    await userEvent.clear(screen.getByLabelText(/Table Name/));
    await userEvent.type(screen.getByLabelText(/Table Name/), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Add Table" }));
    expect(screen.getByText("Table name is required.")).toBeDefined();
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
