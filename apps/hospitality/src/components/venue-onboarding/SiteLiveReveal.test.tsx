import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { SiteLiveReveal } from "./SiteLiveReveal";

const URL_ = "https://example.test/v/grand-cafe";

function setClipboard(writeText: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});

describe("SiteLiveReveal", () => {
  it("shows the URL and an open-in-new-tab link", () => {
    render(<SiteLiveReveal url={URL_} onContinue={vi.fn()} />);
    expect(screen.getByText(URL_)).toBeTruthy();
    const link = screen.getByRole("link", { name: /open/i });
    expect(link.getAttribute("href")).toBe(URL_);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("copies the URL and announces confirmation in a live region", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    render(<SiteLiveReveal url={URL_} onContinue={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /copy/i }));
    });
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(screen.getByRole("status").textContent).toMatch(/copied/i);
  });

  it("keeps the URL visible and says so when the clipboard is unavailable or rejects", async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    render(<SiteLiveReveal url={URL_} onContinue={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /copy/i }));
    });
    expect(screen.getByText(URL_)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/select/i);
  });

  it("moves focus to the heading on mount", () => {
    render(<SiteLiveReveal url={URL_} onContinue={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole("heading"));
  });

  it("calls onContinue once even on a double click", () => {
    const onContinue = vi.fn();
    render(<SiteLiveReveal url={URL_} onContinue={onContinue} />);
    const btn = screen.getByRole("button", { name: /continue/i });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onContinue).toHaveBeenCalledOnce();
  });
});
