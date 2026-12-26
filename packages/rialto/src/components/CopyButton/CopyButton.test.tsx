import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { CopyButton } from "./CopyButton";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { enGB } from "../../i18n/locales/en-GB";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";

const TOOLTIP_WAIT_MS = 450;
// Matches Tooltip's own default `delay` prop (Tooltip.tsx) — the hover delay
// the tooltip-open assertions below fast-forward through via fake timers.
const TOOLTIP_OPEN_DELAY_MS = 400;

function mockClipboard(impl?: (text: string) => Promise<void>) {
  const writeText = vi.fn(impl ?? (async () => {}));
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function removeClipboard() {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: undefined,
  });
}

describe("CopyButton", () => {
  beforeEach(() => {
    mockClipboard();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("rendering and composition", () => {
    it("renders an icon-only ghost IconButton by default with localized aria-label", () => {
      render(<CopyButton value="RES-4821" />);
      const button = screen.getByRole("button", { name: "Copy" });
      expect(button).toHaveAttribute("type", "button");
      expect(button).toHaveAttribute("data-status", "idle");
      expect(button.className).toMatch(/\biconButton\b/);
      expect(button.className).toMatch(/\bghost\b/);
      expect(button.className).toMatch(/\bbutton\b/);
    });

    it("renders the two-overlapping-sheets copy SVG matching Rialto's 1.5px stroke pattern", () => {
      render(<CopyButton value="RES-4821" />);
      const svg = screen.getByRole("button").querySelector("svg");
      expect(svg).toBeInTheDocument();
      expect(svg).toHaveAttribute("fill", "none");
      expect(svg).toHaveAttribute("stroke", "currentColor");
      expect(svg).toHaveAttribute("stroke-width", "1.5");
      expect(svg).toHaveAttribute("stroke-linecap", "round");
      expect(svg).toHaveAttribute("stroke-linejoin", "round");
      expect(svg).toHaveAttribute("aria-hidden", "true");
    });

    it("uses custom label as accessible name and forwards variant, size, className, type, and ref", () => {
      const ref = { current: null as HTMLButtonElement | null };
      render(
        <CopyButton
          ref={ref}
          value="RES-4821"
          label="Copy confirmation code"
          variant="secondary"
          size="lg"
          type="button"
          className="custom-copy"
        />
      );
      const button = screen.getByRole("button", { name: "Copy confirmation code" });
      expect(button.className).toMatch(/\bsecondary\b/);
      expect(button.className).toMatch(/\blg\b/);
      expect(button.className).toMatch(/\bcustom-copy\b/);
      expect(ref.current).toBe(button);
    });

    it("renders a labeled Button when children are provided", () => {
      render(<CopyButton value="RES-4821">Copy code</CopyButton>);
      const button = screen.getByRole("button", { name: "Copy code" });
      expect(button.className).toMatch(/\bbutton\b/);
      expect(button.className).not.toMatch(/\biconButton\b/);
    });

    it("exposes a polite aria-live status region", () => {
      render(<CopyButton value="RES-4821" />);
      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(status).toHaveAttribute("aria-atomic", "true");
      expect(status).toBeEmptyDOMElement();
    });
  });

  describe("clipboard behavior and state transitions", () => {
    it("copies a static string value, calls onCopy, updates status, and announces politely", async () => {
      const user = userEvent.setup();
      const writeText = mockClipboard();
      const onCopy = vi.fn();
      const onClick = vi.fn();

      render(<CopyButton value="RES-4821" onCopy={onCopy} onClick={onClick} />);
      const button = screen.getByRole("button", { name: "Copy" });

      await user.click(button);

      await waitFor(() => expect(writeText).toHaveBeenCalledWith("RES-4821"));
      expect(onCopy).toHaveBeenCalledWith("RES-4821");
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(button).toHaveAttribute("data-status", "copied");
      expect(screen.getByRole("status")).toHaveTextContent("Copied");
    });

    it("supports keyboard activation with Enter and Space", async () => {
      const user = userEvent.setup();
      const writeText = mockClipboard();

      render(<CopyButton value="KEY-99" />);
      const button = screen.getByRole("button", { name: "Copy" });
      button.focus();

      await user.keyboard("{Enter}");
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(writeText).toHaveBeenLastCalledWith("KEY-99");

      await user.keyboard(" ");
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    });

    it("copies values returned by sync and async getter functions", async () => {
      const user = userEvent.setup();
      const writeText = mockClipboard();
      const syncGetter = vi.fn(() => "sync-value");
      const asyncGetter = vi.fn(async () => "async-value");

      const { rerender } = render(<CopyButton value={syncGetter} />);
      await user.click(screen.getByRole("button"));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("sync-value"));

      rerender(<CopyButton value={asyncGetter} />);
      await user.click(screen.getByRole("button"));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("async-value"));
    });

    it("swaps visible text in labeled mode and restores it after resetDelay", async () => {
      vi.useFakeTimers();
      mockClipboard();

      render(
        <CopyButton value="https://example.com" copiedLabel="Link copied" resetDelay={1500}>
          Copy link
        </CopyButton>
      );
      const button = screen.getByRole("button", { name: "Copy link" });

      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });

      expect(button).toHaveTextContent("Link copied");
      expect(screen.getByRole("status")).toHaveTextContent("Link copied");

      act(() => {
        vi.advanceTimersByTime(1500);
      });

      expect(button).toHaveTextContent("Copy link");
      expect(button).toHaveAttribute("data-status", "idle");
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("resets back to idle after default 2000ms resetDelay", async () => {
      vi.useFakeTimers();
      mockClipboard();

      render(<CopyButton value="ABC" />);
      const button = screen.getByRole("button");

      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });

      expect(button).toHaveAttribute("data-status", "copied");

      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(button).toHaveAttribute("data-status", "copied");

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(button).toHaveAttribute("data-status", "idle");
    });

    it("resets the resetDelay timer on rapid double-click instead of flipping back early", async () => {
      vi.useFakeTimers();
      mockClipboard();

      render(<CopyButton value="ABC" resetDelay={1000} />);
      const button = screen.getByRole("button");

      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });
      expect(button).toHaveAttribute("data-status", "copied");

      act(() => {
        vi.advanceTimersByTime(700);
      });

      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });

      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(button).toHaveAttribute("data-status", "copied");

      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(button).toHaveAttribute("data-status", "idle");
    });

    it("clears pending timeout on unmount without warnings", async () => {
      vi.useFakeTimers();
      const clearSpy = vi.spyOn(globalThis, "clearTimeout");
      mockClipboard();

      const { unmount } = render(<CopyButton value="ABC" resetDelay={2000} />);
      await act(async () => {
        fireEvent.click(screen.getByRole("button"));
        await Promise.resolve();
      });

      const callsBefore = clearSpy.mock.calls.length;
      unmount();
      expect(clearSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    });

    it("does nothing when disabled", async () => {
      const writeText = mockClipboard();
      const onCopy = vi.fn();
      const user = userEvent.setup();

      render(<CopyButton value="ABC" disabled onCopy={onCopy} />);
      const button = screen.getByRole("button");
      expect(button).toBeDisabled();
      await user.click(button);
      expect(writeText).not.toHaveBeenCalled();
      expect(onCopy).not.toHaveBeenCalled();
    });
  });

  describe("error handling", () => {
    it("enters error state, calls onError, and announces failure when clipboard writeText rejects", async () => {
      const err = new Error("Permission denied");
      const onError = vi.fn();
      const onCopy = vi.fn();
      const user = userEvent.setup();
      mockClipboard(async () => {
        throw err;
      });

      render(<CopyButton value="SECRET" onCopy={onCopy} onError={onError} />);
      const button = screen.getByRole("button");

      await user.click(button);

      await waitFor(() => expect(button).toHaveAttribute("data-status", "error"));
      expect(onError).toHaveBeenCalledWith(err);
      expect(onCopy).not.toHaveBeenCalled();
      expect(screen.getByRole("status")).toHaveTextContent("Copy failed");
    });

    it("handles missing navigator.clipboard gracefully without crashing", async () => {
      const onError = vi.fn();
      const user = userEvent.setup();
      removeClipboard();

      render(<CopyButton value="SECRET" onError={onError} />);
      const button = screen.getByRole("button");

      await user.click(button);

      await waitFor(() => expect(button).toHaveAttribute("data-status", "error"));
      expect(onError).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status")).toHaveTextContent("Copy failed");
    });

    it("handles rejected async value thunk without unhandled rejection", async () => {
      const err = new Error("Fetch failed");
      const onError = vi.fn();
      const user = userEvent.setup();
      const writeText = mockClipboard();

      render(
        <CopyButton
          value={async () => {
            throw err;
          }}
          onError={onError}
        />
      );
      const button = screen.getByRole("button");

      await user.click(button);

      await waitFor(() => expect(button).toHaveAttribute("data-status", "error"));
      expect(writeText).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith(err);
      expect(screen.getByRole("status")).toHaveTextContent("Copy failed");
    });
  });

  describe("tooltip", () => {
    it("shows tooltip by default in icon-only mode and updates from Copy to Copied", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<CopyButton value="RES-1" />);
      const button = screen.getByRole("button");

      await user.hover(button);
      act(() => {
        vi.advanceTimersByTime(TOOLTIP_OPEN_DELAY_MS);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent("Copy");

      await user.click(button);
      await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Copied"));
    });

    it("disables tooltip by default when visible label children are shown", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<CopyButton value="RES-1">Copy link</CopyButton>);
      await user.hover(screen.getByRole("button"));
      act(() => {
        vi.advanceTimersByTime(TOOLTIP_WAIT_MS);
      });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("allows disabling tooltip or supplying custom tooltip content", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { rerender } = render(<CopyButton value="RES-1" tooltip={false} />);
      await user.hover(screen.getByRole("button"));
      act(() => {
        vi.advanceTimersByTime(TOOLTIP_WAIT_MS);
      });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

      rerender(<CopyButton value="RES-1" tooltip="Copy invite URL" />);
      await user.hover(screen.getByRole("button"));
      act(() => {
        vi.advanceTimersByTime(TOOLTIP_OPEN_DELAY_MS);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent("Copy invite URL");
    });
  });

  describe("localization", () => {
    it.each([
      ["en-GB", enGB, enGB.copy, enGB.copied, enGB.copyFailed],
      ["es-MX", esMX, esMX.copy, esMX.copied, esMX.copyFailed],
      ["fr-CA", frCA, frCA.copy, frCA.copied, frCA.copyFailed],
    ])(
      "uses %s messages for idle, copied, and error states",
      async (tag, messages, copy, copied, failed) => {
        const user = userEvent.setup();
        mockClipboard();

        const { unmount } = render(
          <RialtoLocaleProvider locale={tag} messages={messages}>
            <CopyButton value="RES-9" />
          </RialtoLocaleProvider>
        );
        const button = screen.getByRole("button", { name: copy });
        await user.click(button);
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(copied));
        unmount();

        removeClipboard();
        render(
          <RialtoLocaleProvider locale={tag} messages={messages}>
            <CopyButton value="RES-9" />
          </RialtoLocaleProvider>
        );
        await user.click(screen.getByRole("button", { name: copy }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(failed));
      }
    );
  });

  describe("accessibility", () => {
    it("has no axe violations in light and dark themes", async () => {
      const { container, rerender } = render(
        <div data-theme="light">
          <CopyButton value="RES-4821" label="Copy reservation code" />
        </div>
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();

      rerender(
        <div data-theme="dark">
          <CopyButton value="RES-4821">Copy reservation code</CopyButton>
        </div>
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });
});
