import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const qr = vi.hoisted(() => ({
  toDataURL: vi.fn(),
  toString: vi.fn(),
}));

vi.mock("qrcode", () => ({ default: qr }));

import { MenuQrDownload } from "./MenuQrDownload.js";

const URL_UNDER_TEST = "https://hospitality.example/menu/oak-table/dinner";

describe("MenuQrDownload", () => {
  let clicked: { href: string; download: string }[];

  beforeEach(() => {
    qr.toDataURL.mockReset().mockResolvedValue("data:image/png;base64,AAAA");
    qr.toString.mockReset().mockResolvedValue("<svg></svg>");
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push({ href: this.href, download: this.download });
    });
    Element.prototype.scrollIntoView = vi.fn();
    URL.createObjectURL = vi.fn(() => "blob:qr");
    URL.revokeObjectURL = vi.fn();
  });

  it("encodes the menu's public URL as a 512px PNG by default", async () => {
    render(<MenuQrDownload url={URL_UNDER_TEST} active menuSlug="dinner" />);

    await userEvent.click(screen.getByRole("button", { name: "Download QR" }));

    await waitFor(() => expect(qr.toDataURL).toHaveBeenCalledTimes(1));
    expect(qr.toDataURL).toHaveBeenCalledWith(URL_UNDER_TEST, { width: 512, margin: 2 });
    expect(clicked).toEqual([
      { href: "data:image/png;base64,AAAA", download: "dinner-qr-512.png" },
    ]);
  });

  it("downloads an SVG at the chosen size", async () => {
    render(<MenuQrDownload url={URL_UNDER_TEST} active menuSlug="dinner" />);

    await userEvent.click(screen.getByRole("combobox", { name: "Format" }));
    await userEvent.click(screen.getByRole("option", { name: "SVG" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Size" }));
    await userEvent.click(screen.getByRole("option", { name: "1024 px" }));
    await userEvent.click(screen.getByRole("button", { name: "Download QR" }));

    await waitFor(() => expect(qr.toString).toHaveBeenCalledTimes(1));
    expect(qr.toString).toHaveBeenCalledWith(URL_UNDER_TEST, {
      type: "svg",
      width: 1024,
      margin: 2,
    });
    expect(clicked).toEqual([{ href: "blob:qr", download: "dinner-qr-1024.svg" }]);
  });

  it("does not revoke the SVG object URL before the click has had a chance to start the download", async () => {
    // The browser's download manager reads the blob a moment after
    // `anchor.click()` returns, not before — revoking synchronously can
    // lose the only reference to the data and produce a broken file
    // (same race documented in docs/assembly-line/index.html). `toString`
    // is held open here so the test controls exactly when `save()` and the
    // revoke run, without racing real timers RTL/userEvent may use.
    let resolveToString!: (svg: string) => void;
    qr.toString.mockReset().mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveToString = resolve;
        })
    );
    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => queueMicrotask(resolve));
    };

    render(<MenuQrDownload url={URL_UNDER_TEST} active menuSlug="dinner" />);
    await userEvent.click(screen.getByRole("combobox", { name: "Format" }));
    await userEvent.click(screen.getByRole("option", { name: "SVG" }));
    await userEvent.click(screen.getByRole("button", { name: "Download QR" }));
    await waitFor(() => expect(qr.toString).toHaveBeenCalledTimes(1));

    // Runs save() (a state-updating `finally`) and schedules the revoke, but no macrotask yet.
    await act(async () => {
      resolveToString("<svg></svg>");
      await flushMicrotasks();
    });
    expect(clicked).toEqual([{ href: "blob:qr", download: "dinner-qr-512.svg" }]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 0)); // let the deferred macrotask run
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:qr");
  });

  it("shows an error when QR generation fails", async () => {
    qr.toDataURL.mockReset().mockRejectedValue(new Error("boom"));
    render(<MenuQrDownload url={URL_UNDER_TEST} active menuSlug="dinner" />);

    await userEvent.click(screen.getByRole("button", { name: "Download QR" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t generate the QR code.");
    });
    expect(clicked).toEqual([]);
  });

  it("warns that the QR will not work until the menu is Active", () => {
    const { rerender } = render(
      <MenuQrDownload url={URL_UNDER_TEST} active={false} menuSlug="dinner" />
    );
    expect(screen.getByText(/won.t work until the menu is Active/)).toBeInTheDocument();

    rerender(<MenuQrDownload url={URL_UNDER_TEST} active menuSlug="dinner" />);
    expect(screen.queryByText(/won.t work until the menu is Active/)).not.toBeInTheDocument();
  });
});
