import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { MarkNoShowDialog } from "./MarkNoShowDialog.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

/** A 409 with the reason code the app words it from. */
const conflict = (code: string) =>
  new ApiClientError(
    { type: "about:blank", title: "Conflict", status: 409, detail: "Seated.", code } as never,
    "PATCH",
    "/api/v1/reservations/res-123"
  );

// Mock scrollIntoView for JSDOM (the focus trap scrolls its first target).
window.HTMLElement.prototype.scrollIntoView = vi.fn();

describe("MarkNoShowDialog", () => {
  const defaultProps = {
    guestName: "Jane Doe",
    onConfirm: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks again when the party is on record as seated, then marks it anyway (#15086)", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(conflict("party-was-seated"))
      .mockResolvedValueOnce(undefined);
    render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/shows this party sat down/i);
    expect(onConfirm).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: "They Never Sat, Mark No-Show" }));
    await waitFor(() => expect(onConfirm).toHaveBeenLastCalledWith(true));
  });

  describe("while a save is in flight (#8029)", () => {
    const failure = serverError("PATCH", "/api/v1/reservations/res-123");

    function renderMidSave() {
      let fail: (error: unknown) => void = () => undefined;
      const onConfirm = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            fail = reject;
          })
      );
      render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));
      return { fail: (error: unknown) => fail(error) };
    }

    it("Escape does not close the dialog, so a failure still shows", async () => {
      const { fail } = renderMidSave();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(defaultProps.onClose).not.toHaveBeenCalled();

      fail(failure);
      expect(await screen.findByRole("alert")).toBeDefined();
    });

    it("a click on the backdrop does not close the dialog", () => {
      renderMidSave();

      fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);

      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });

    it("Escape closes it again once the save has failed", async () => {
      const { fail } = renderMidSave();
      fail(failure);
      await screen.findByRole("alert");

      fireEvent.keyDown(document, { key: "Escape" });

      expect(defaultProps.onClose).toHaveBeenCalledOnce();
    });
  });

  it("labels the dialog with a semantic heading", () => {
    render(<MarkNoShowDialog {...defaultProps} />);
    const titleId = screen.getByRole("dialog").getAttribute("aria-labelledby");
    const title = document.getElementById(titleId ?? "");
    expect(title?.tagName).toMatch(/^H[1-6]$/);
  });
  it("renders the guest name and the no-show fee warning", () => {
    render(<MarkNoShowDialog {...defaultProps} />);
    expect(screen.getByText(/jane doe/i)).toBeDefined();
    expect(screen.getByText(/no-show fee/i)).toBeDefined();
  });

  it("does not assert a deposit will be captured — the dialog has no way to know one exists (#5719 item 8)", () => {
    // The frontend has no visibility into whether this reservation even has a
    // deposit (StaffDepositSection is unwired, no GET /deposits?reservationId=
    // route — #5719 item 7, tracked separately). Stating "captures the held
    // deposit" unconditionally is false whenever there is no deposit at all.
    render(<MarkNoShowDialog {...defaultProps} />);
    expect(screen.queryByText(/captures the held deposit/i)).toBeNull();
  });

  it("uses the default guest name when guestName is null", () => {
    render(<MarkNoShowDialog {...defaultProps} guestName={null} />);
    expect(screen.getByText("Guest")).toBeDefined();
  });

  it("calls onConfirm when Mark No-Show is clicked", async () => {
    render(<MarkNoShowDialog {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));
    await waitFor(() => {
      expect(defaultProps.onConfirm).toHaveBeenCalledTimes(1);
    });
  });

  it("disables buttons while onConfirm is pending", async () => {
    let resolveConfirm: (value: void | PromiseLike<void>) => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        })
    );
    render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));

    await waitFor(() => {
      expect(screen.getByText("Marking…")).toBeDefined();
    });
    expect(screen.getByRole("button", { name: "Keep Reservation" })).toBeDisabled();

    await waitFor(() => {
      resolveConfirm!(undefined);
    });
  });

  it("ignores duplicate clicks while mark-no-show is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onConfirm = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce(undefined);
    render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);

    const button = screen.getByRole("button", { name: "Mark No-Show" });
    act(() => {
      button.click();
      button.click();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });
  });

  describe("owns its failure (dialog contracts)", () => {
    const failure = serverError("PATCH", "/api/v1/reservations/res-123");

    it("renders 'Reservation not marked as no-show.' and stays open", async () => {
      const onConfirm = vi.fn().mockRejectedValue(failure);
      render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);

      fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));

      const alert = await screen.findByRole("alert");
      expect(
        alert.textContent?.startsWith(
          `Reservation not marked as no-show.${ERROR_COPY.serverError.detail}`
        )
      ).toBe(true);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });

    it("returns the buttons to rest and leaves focus on Mark No-Show so pressing again is the retry", async () => {
      const onConfirm = vi.fn().mockRejectedValue(failure);
      render(<MarkNoShowDialog {...defaultProps} onConfirm={onConfirm} />);

      fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));

      await screen.findByRole("alert");
      expect(screen.getByRole("button", { name: "Mark No-Show" })).not.toBeDisabled();
      expect(screen.queryByText("Marking…")).toBeNull();
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Mark No-Show" })).toHaveFocus();
      });
    });
  });

  describe("closing", () => {
    it.each([
      [
        "Keep Reservation",
        () => fireEvent.click(screen.getByRole("button", { name: "Keep Reservation" })),
      ],
      ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
      [
        "backdrop click",
        () => fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement),
      ],
    ])("closing via %s calls onClose", (_label, close) => {
      render(<MarkNoShowDialog {...defaultProps} />);
      close();
      expect(defaultProps.onClose).toHaveBeenCalledOnce();
    });
  });
});
