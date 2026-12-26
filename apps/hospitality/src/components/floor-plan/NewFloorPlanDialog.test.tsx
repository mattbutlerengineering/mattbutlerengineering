/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { roomTemplateById } from "./room-templates.js";
import { NewFloorPlanDialog } from "./NewFloorPlanDialog.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";

describe("NewFloorPlanDialog", () => {
  const defaultProps = {
    venueId: "venue-1",
    onCreated: vi.fn(),
    onClose: vi.fn(),
    onCreate: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders dialog with name input", () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("New Floor Plan")).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toBeInTheDocument();
  });

  it("has an accessible name matching the dialog heading", () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    expect(screen.getByRole("dialog", { name: "New Floor Plan" })).toBeInTheDocument();
  });

  it("shows error when submitting whitespace-only name via form", async () => {
    const { container } = render(<NewFloorPlanDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByText("Floor plan name is required.")).toBeInTheDocument();
    });
    expect(defaultProps.onCreate).not.toHaveBeenCalled();
  });

  it("announces the validation error to screen readers via role=alert", async () => {
    const { container } = render(<NewFloorPlanDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Floor plan name is required.");
    });
  });

  it("marks the name field required, matching its visible asterisk", () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    expect(screen.getByLabelText(/Name/)).toBeRequired();
  });

  it("marks the invalid field aria-invalid and describes it by the error message", async () => {
    const { container } = render(<NewFloorPlanDialog {...defaultProps} />);
    const input = screen.getByLabelText(/Name/);
    await userEvent.type(input, "  ");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent("Floor plan name is required.");
  });

  it("defaults to Blank at Cozy, so an untouched picker creates today's empty plan", async () => {
    const mockFloorPlan = { id: "fp-1", name: "Main Dining" };
    defaultProps.onCreate.mockResolvedValue(mockFloorPlan);

    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Main Dining");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(defaultProps.onCreate).toHaveBeenCalledWith({
        venueId: "venue-1",
        name: "Main Dining",
        layout: { width: 800, height: 600, tables: [], sections: [], walls: [] },
      });
      expect(defaultProps.onCreated).toHaveBeenCalledWith(mockFloorPlan);
    });
  });

  it("ignores duplicate submissions while creating a floor plan is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<never>((_, reject) => {
      rejectFirst = reject;
    });
    const onCreate = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce({ id: "fp-1", name: "Main Dining" });
    render(<NewFloorPlanDialog {...defaultProps} onCreate={onCreate} />);

    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Main Dining" } });
    const button = screen.getByRole("button", { name: "Create" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(onCreate).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
  });

  it("offers the room templates and sizes", () => {
    render(<NewFloorPlanDialog {...defaultProps} />);

    expect(screen.getByRole("radiogroup", { name: "Room template" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Room size" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Banquet Hall/ })).toBeInTheDocument();
  });

  it("creates the plan from the picked template at the picked size", async () => {
    defaultProps.onCreate.mockResolvedValue({ id: "fp-2", name: "Bar Floor" });

    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Bar Floor");
    await userEvent.click(screen.getByRole("radio", { name: /Bar & Lounge/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Spacious/ }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(defaultProps.onCreate).toHaveBeenCalledWith({
        venueId: "venue-1",
        name: "Bar Floor",
        layout: roomTemplateById("bar-lounge").build(1600, 1000),
      });
    });
  });

  it("shows error when onCreate rejects", async () => {
    defaultProps.onCreate.mockRejectedValue(
      new Error("POST /api/v1/floor-plans failed: 500 Internal Server Error")
    );

    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Test Plan");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
    });
    expect(screen.queryByText(/POST .* failed/i)).not.toBeInTheDocument();
    await waitFor(() => {});
  });

  it("shows generic error for non-Error rejections", async () => {
    defaultProps.onCreate.mockRejectedValue("unknown");

    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Test");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
    });
  });

  it("disables inputs while submitting", async () => {
    let resolveCreate: (v: any) => void;
    defaultProps.onCreate.mockReturnValue(new Promise((r) => (resolveCreate = r)));

    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Test");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.getByLabelText(/Name/)).toBeDisabled();
    expect(screen.getByText("Creating...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Banquet Hall/ })).toBeDisabled();

    resolveCreate!({ id: "fp-1", name: "Test" });
    await waitFor(() => {
      expect(defaultProps.onCreated).toHaveBeenCalled();
    });
  });

  it("calls onClose when cancel button clicked", async () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose when close button clicked", async () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose on Escape key", async () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.keyboard("{Escape}");
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("calls onClose when the backdrop is clicked", async () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    const backdrop = screen.getByRole("dialog").parentElement!;
    await userEvent.click(backdrop);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("ignores Escape, backdrop and close while submitting", async () => {
    defaultProps.onCreate.mockReturnValue(new Promise(() => {}));
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Test");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("button", { name: /Creating|Adding/ });

    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("dialog").parentElement!);
    await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("keeps the dialog open after a failed submit", async () => {
    defaultProps.onCreate.mockRejectedValue(new Error("nope"));
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.type(screen.getByLabelText(/Name/), "Test");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("trims whitespace-only name", async () => {
    render(<NewFloorPlanDialog {...defaultProps} />);
    await userEvent.clear(screen.getByLabelText(/Name/));
    await userEvent.type(screen.getByLabelText(/Name/), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByText("Floor plan name is required.")).toBeDefined();
  });
});
