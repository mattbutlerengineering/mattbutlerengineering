import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiClientError } from "@mbe/api-client";
import { GuestExportButton } from "./GuestExportButton.js";

const mockExportCsv = vi.fn();

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ guests: { exportCsv: mockExportCsv } }),
}));

describe("GuestExportButton", () => {
  const createObjectURL = vi.fn(() => "blob:csv");
  const revokeObjectURL = vi.fn();
  let clicked: HTMLAnchorElement[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    clicked = [];
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("downloads the CSV for the venue when clicked", async () => {
    mockExportCsv.mockResolvedValue("name\r\nAda\r\n");
    const user = userEvent.setup();
    render(<GuestExportButton venueId="venue-1" />, { wrapper: ToastProvider });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(mockExportCsv).toHaveBeenCalledWith({ venueId: "venue-1" });
    expect(clicked[0]?.download).toBe("guests.csv");
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv"));
  });

  it("defers revoking the blob URL so the browser can still read it (#14161-style race)", async () => {
    // The browser's download manager reads the blob's bytes a moment after
    // `link.click()` returns, not before — revoking synchronously can lose
    // the only reference to the data and produce an empty/broken download.
    mockExportCsv.mockResolvedValue("name\r\nAda\r\n");
    vi.useFakeTimers();
    try {
      render(<GuestExportButton venueId="venue-1" />, { wrapper: ToastProvider });
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(clicked).toHaveLength(1);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      vi.runAllTimers();

      expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a loading state and ignores a second click while exporting", async () => {
    let finish: (csv: string) => void = () => undefined;
    mockExportCsv.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<GuestExportButton venueId="venue-1" />, { wrapper: ToastProvider });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(screen.getByRole("button", { name: "Exporting…" })).toBeDisabled();
    finish("name\r\n");
    await waitFor(() => expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled());
    expect(mockExportCsv).toHaveBeenCalledTimes(1);
  });

  it("toasts an error and downloads nothing when the export fails", async () => {
    mockExportCsv.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Forbidden", status: 403, detail: "Manager role required" },
        "GET",
        "/api/v1/guests/export"
      )
    );
    const user = userEvent.setup();
    render(<GuestExportButton venueId="venue-1" />, { wrapper: ToastProvider });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(await screen.findByText("Couldn't export guests.")).toBeInTheDocument();
    expect(clicked).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  });
});
