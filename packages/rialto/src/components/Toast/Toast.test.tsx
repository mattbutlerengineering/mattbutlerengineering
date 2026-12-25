import { useContext } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { ToastProvider } from "./Toast";
import { ToastContext, useToast } from "./ToastContext";

// Helper component to trigger toasts in tests
function ToastTrigger({
  title,
  variant,
  description,
  duration,
  action,
}: {
  title: string;
  variant?: "default" | "success" | "error" | "accent";
  description?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
}) {
  const { toast } = useToast();
  return (
    <button onClick={() => toast({ title, variant, description, duration, action })}>
      Show Toast
    </button>
  );
}

describe("ToastProvider", () => {
  describe("rendering", () => {
    it("renders children", () => {
      render(
        <ToastProvider>
          <p>App content</p>
        </ToastProvider>
      );
      expect(screen.getByText("App content")).toBeInTheDocument();
    });

    it("renders notification region", () => {
      render(
        <ToastProvider>
          <p>Content</p>
        </ToastProvider>
      );
      expect(screen.getByRole("region", { name: "Notifications" })).toBeInTheDocument();
    });

    it("anchors bottom-end by default and top-end on request", () => {
      const { rerender } = render(
        <ToastProvider>
          <p>Content</p>
        </ToastProvider>
      );
      const region = screen.getByRole("region", { name: "Notifications" });
      expect(region).toHaveAttribute("data-placement", "bottom-end");
      rerender(
        <ToastProvider placement="top-end">
          <p>Content</p>
        </ToastProvider>
      );
      expect(region).toHaveAttribute("data-placement", "top-end");
    });

    it("keeps the toast/dismiss context value referentially stable across unrelated re-renders", () => {
      const seen: unknown[] = [];
      function Capture() {
        seen.push(useContext(ToastContext));
        return null;
      }
      const { rerender } = render(
        <ToastProvider>
          <Capture />
        </ToastProvider>
      );
      rerender(
        <ToastProvider>
          <Capture />
        </ToastProvider>
      );
      expect(seen).toHaveLength(2);
      expect(seen[1]).toBe(seen[0]);
    });
  });

  describe("toast creation", () => {
    it("shows toast when toast() is called", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="File saved!" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("File saved!")).toBeInTheDocument(), {
        timeout: 3000,
      });
    });

    it("shows toast with description", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Saved" description="Changes saved successfully." duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(
        () => {
          expect(screen.getByText("Saved")).toBeInTheDocument();
          expect(screen.getByText("Changes saved successfully.")).toBeInTheDocument();
        },
        { timeout: 3000 }
      );
    });

    it("shows multiple toasts", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="First toast" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(
        () => {
          expect(screen.getAllByText("First toast")).toHaveLength(2);
        },
        { timeout: 3000 }
      );
    });
  });

  describe("keyboard focus", () => {
    it("names the dismiss control Dismiss notification", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Saved" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      expect(
        await screen.findByRole("button", { name: "Dismiss notification" })
      ).toBeInTheDocument();
    });

    it("returns focus to the trigger after keyboard dismiss", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Telemetry uploaded" variant="success" duration={0} />
        </ToastProvider>
      );
      const trigger = screen.getByRole("button", { name: "Show Toast" });
      trigger.focus();
      await user.keyboard("{Enter}");
      const dismiss = await screen.findByRole("button", { name: /dismiss/i });
      await user.tab();
      expect(dismiss).toHaveFocus();

      await user.keyboard("{Enter}");
      expect(trigger).toHaveFocus();
    });

    it("moves focus to the next toast's dismiss button when others remain", async () => {
      const user = userEvent.setup();
      function ShowTwo() {
        const { toast } = useToast();
        return (
          <button
            type="button"
            onClick={() => {
              toast({ title: "First", duration: 0 });
              toast({ title: "Second", duration: 0 });
            }}
          >
            Show Two
          </button>
        );
      }
      render(
        <ToastProvider>
          <ShowTwo />
        </ToastProvider>
      );
      const trigger = screen.getByRole("button", { name: "Show Two" });
      trigger.focus();
      await user.keyboard("{Enter}");
      const [firstDismiss, secondDismiss] = await screen.findAllByRole("button", {
        name: /dismiss/i,
      });
      await user.tab();
      expect(firstDismiss).toHaveFocus();

      await user.keyboard("{Enter}");
      expect(secondDismiss).toHaveFocus();
      expect(screen.getByText("Second")).toBeInTheDocument();
    });

    it("returns to the previous toast when the last one is dismissed", async () => {
      const user = userEvent.setup();
      function ShowTwo() {
        const { toast } = useToast();
        return (
          <button
            type="button"
            onClick={() => {
              toast({ title: "First", duration: 0 });
              toast({ title: "Second", duration: 0 });
            }}
          >
            Show Two
          </button>
        );
      }
      render(
        <ToastProvider>
          <ShowTwo />
        </ToastProvider>
      );
      const trigger = screen.getByRole("button", { name: "Show Two" });
      await user.click(trigger);
      const [, secondDismiss] = await screen.findAllByRole("button", { name: /dismiss/i });
      act(() => {
        secondDismiss!.focus();
      });
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: /dismiss/i })).toHaveFocus();
      expect(screen.getByText("First")).toBeInTheDocument();
    });

    it("moves focus from a polite toast to a later error toast", async () => {
      const user = userEvent.setup();
      function ShowMixed() {
        const { toast } = useToast();
        return (
          <button
            type="button"
            onClick={() => {
              toast({ title: "Saved", variant: "success", duration: 0 });
              toast({ title: "Failed", variant: "error", duration: 0 });
            }}
          >
            Show Mixed
          </button>
        );
      }
      render(
        <ToastProvider>
          <ShowMixed />
        </ToastProvider>
      );
      const trigger = screen.getByRole("button", { name: "Show Mixed" });
      trigger.focus();
      await user.keyboard("{Enter}");
      const [successDismiss, errorDismiss] = await screen.findAllByRole("button", {
        name: /dismiss/i,
      });
      await user.tab();
      expect(successDismiss).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(errorDismiss).toHaveFocus();
      expect(screen.getByText("Failed")).toBeInTheDocument();
    });

    it("leaves focus alone when a toast is dismissed from outside", async () => {
      const user = userEvent.setup();
      render(
        <>
          <ToastProvider>
            <ToastTrigger title="Saved" duration={0} />
          </ToastProvider>
          <button type="button">Elsewhere</button>
        </>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      const dismiss = await screen.findByRole("button", { name: /dismiss/i });
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
      elsewhere.focus();
      fireEvent.click(dismiss);
      await waitFor(() => expect(screen.queryByText("Saved")).not.toBeInTheDocument());
      expect(elsewhere).toHaveFocus();
    });
  });

  describe("toast dismissal", () => {
    it("dismisses toast when dismiss button is clicked", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Dismissible toast" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("Dismissible toast")).toBeInTheDocument(), {
        timeout: 3000,
      });
      await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
      await waitFor(() => expect(screen.queryByText("Dismissible toast")).not.toBeInTheDocument(), {
        timeout: 3000,
      });
    });
  });

  describe("toast action", () => {
    it("renders an action button and invokes its onClick", async () => {
      const user = userEvent.setup();
      const onUndo = vi.fn();
      render(
        <ToastProvider>
          <ToastTrigger
            title="Driver removed"
            duration={0}
            action={{ label: "Undo", onClick: onUndo }}
          />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      const undoButton = await screen.findByRole("button", { name: "Undo" });
      await user.click(undoButton);
      expect(onUndo).toHaveBeenCalledTimes(1);
    });

    it("dismisses the toast once its action is invoked", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger
            title="Driver removed"
            duration={0}
            action={{ label: "Undo", onClick: vi.fn() }}
          />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await user.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() => expect(screen.queryByText("Driver removed")).not.toBeInTheDocument());
    });

    it("renders no action button when none is provided", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Plain toast" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("Plain toast")).toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    });
  });

  describe("useToast hook", () => {
    it("throws when used outside ToastProvider", () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(() => {
        render(<ToastTrigger title="Outside" />);
      }).toThrow("useToast must be used within <ToastProvider>");
      consoleSpy.mockRestore();
    });
  });

  describe("variants", () => {
    it("renders success variant toast", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Success message" variant="success" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("Success message")).toBeInTheDocument(), {
        timeout: 3000,
      });
    });

    it("renders error variant toast", async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <ToastTrigger title="Error message" variant="error" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("Error message")).toBeInTheDocument(), {
        timeout: 3000,
      });
    });
  });

  describe("accessibility", () => {
    it("passes axe without any toasts", async () => {
      const { container } = render(
        <ToastProvider>
          <p>Content</p>
        </ToastProvider>
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });

    it("passes axe with a toast visible", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <ToastProvider>
          <ToastTrigger title="Saved!" variant="success" duration={0} />
        </ToastProvider>
      );
      await user.click(screen.getByRole("button", { name: "Show Toast" }));
      await waitFor(() => expect(screen.getByText("Saved!")).toBeInTheDocument(), {
        timeout: 3000,
      });
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });

    it("hides decorative toast SVG icons from assistive tech", async () => {
      const user = userEvent.setup();
      for (const variant of ["success", "error", "accent"] as const) {
        const { unmount } = render(
          <ToastProvider>
            <ToastTrigger title={`Toast ${variant}`} variant={variant} duration={0} />
          </ToastProvider>
        );
        await user.click(screen.getByRole("button", { name: "Show Toast" }));
        const dismiss = await screen.findByRole("button", { name: "Dismiss notification" });
        const toastEl = dismiss.closest("[data-toast-id]") as HTMLElement;
        const svgs = [...toastEl.querySelectorAll("svg")];
        expect(svgs).toHaveLength(2);
        for (const svg of svgs) {
          expect(svg).toHaveAttribute("aria-hidden", "true");
          expect(svg).toHaveAttribute("focusable", "false");
        }
        unmount();
      }
    });
  });

  describe("pause on hover and focus", () => {
    beforeAll(async () => {
      // Preload the lazy ToastAnimated module so fake-timer tests mount it deterministically.
      await import("./ToastAnimated");
    });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function showToast(props: React.ComponentProps<typeof ToastTrigger>) {
      const { unmount } = render(
        <>
          <ToastProvider>
            <ToastTrigger {...props} />
          </ToastProvider>
          <button type="button">Outside</button>
        </>
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Show Toast" }));
        await Promise.resolve();
        await Promise.resolve();
      });
      const dismiss = screen.getByRole("button", { name: "Dismiss notification" });
      const toastEl = dismiss.closest("[data-toast-id]") as HTMLElement;
      expect(toastEl).not.toBeNull();
      return {
        toastEl,
        dismiss,
        outside: screen.getByRole("button", { name: "Outside" }),
        unmount,
      };
    }

    it("auto-dismisses after duration when neither hovered nor focused", async () => {
      await showToast({ title: "Leaving soon", duration: 2000 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(screen.getByText("Leaving soon")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Leaving soon")).not.toBeInTheDocument();
    });

    it("pauses on hover, sets data-paused, and resumes only the remaining time", async () => {
      const { toastEl } = await showToast({ title: "Hover me", duration: 4000 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });

      fireEvent.mouseEnter(toastEl);
      expect(toastEl).toHaveAttribute("data-paused", "true");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(screen.getByText("Hover me")).toBeInTheDocument();

      fireEvent.mouseLeave(toastEl);
      expect(toastEl).not.toHaveAttribute("data-paused");

      // Only 2500ms should remain (4000 - 1500).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2499);
      });
      expect(screen.getByText("Hover me")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Hover me")).not.toBeInTheDocument();
    });

    it("pauses while focus is inside the toast, stays paused when moving between controls, and resumes on blur", async () => {
      const { toastEl, dismiss, outside } = await showToast({
        title: "Focus me",
        duration: 4000,
        action: { label: "Undo", onClick: vi.fn() },
      });
      const actionBtn = screen.getByRole("button", { name: "Undo" });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      fireEvent.focus(actionBtn);
      expect(toastEl).toHaveAttribute("data-paused", "true");

      // Moving focus inside the same toast keeps it paused.
      fireEvent.blur(actionBtn, { relatedTarget: dismiss });
      fireEvent.focus(dismiss);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(toastEl).toHaveAttribute("data-paused", "true");
      expect(screen.getByText("Focus me")).toBeInTheDocument();

      // Leaving the toast resumes the remaining 3000ms.
      fireEvent.blur(dismiss, { relatedTarget: outside });
      expect(toastEl).not.toHaveAttribute("data-paused");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2999);
      });
      expect(screen.getByText("Focus me")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Focus me")).not.toBeInTheDocument();
    });

    it("stays paused until both hover and focus have left", async () => {
      const { toastEl, dismiss, outside } = await showToast({
        title: "Both active",
        duration: 3000,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      fireEvent.mouseEnter(toastEl);
      fireEvent.focus(dismiss);
      fireEvent.mouseLeave(toastEl);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(toastEl).toHaveAttribute("data-paused", "true");
      expect(screen.getByText("Both active")).toBeInTheDocument();

      fireEvent.blur(dismiss, { relatedTarget: outside });
      expect(toastEl).not.toHaveAttribute("data-paused");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(screen.getByText("Both active")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Both active")).not.toBeInTheDocument();
    });

    it("defaults error toasts to 8000ms and non-error toasts to 4000ms", async () => {
      const errorToast = await showToast({ title: "Save error", variant: "error" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(screen.getByText("Save error")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3999);
      });
      expect(screen.getByText("Save error")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Save error")).not.toBeInTheDocument();
      errorToast.unmount();

      await showToast({ title: "Saved ok", variant: "success" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3999);
      });
      expect(screen.getByText("Saved ok")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.queryByText("Saved ok")).not.toBeInTheDocument();
    });

    it("respects explicit duration overrides on error toasts", async () => {
      const shortToast = await showToast({
        title: "Short error",
        variant: "error",
        duration: 2000,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.queryByText("Short error")).not.toBeInTheDocument();
      shortToast.unmount();

      await showToast({ title: "Sticky error", variant: "error", duration: 0 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15000);
      });
      expect(screen.getByText("Sticky error")).toBeInTheDocument();
    });

    it("falls back to the variant default on negative or non-finite durations", async () => {
      for (const badDuration of [-500, Number.NaN, Number.POSITIVE_INFINITY]) {
        const { unmount } = await (async () => {
          const result = render(
            <ToastProvider>
              <ToastTrigger title="Bad default" duration={badDuration} />
            </ToastProvider>
          );
          await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Show Toast" }));
            await Promise.resolve();
            await Promise.resolve();
          });
          return result;
        })();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4000);
        });
        expect(screen.queryByText("Bad default")).not.toBeInTheDocument();
        unmount();

        const errorResult = render(
          <ToastProvider>
            <ToastTrigger title="Bad error" variant="error" duration={badDuration} />
          </ToastProvider>
        );
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Show Toast" }));
          await Promise.resolve();
          await Promise.resolve();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4000);
        });
        expect(screen.getByText("Bad error")).toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4000);
        });
        expect(screen.queryByText("Bad error")).not.toBeInTheDocument();
        errorResult.unmount();
      }
    });
  });
});
