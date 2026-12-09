import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { AuthFlowPage } from "./AuthFlowPage.js";
import { ERROR_STEP, HAPPY_PATH } from "./authFlowMachine.js";

// jsdom has no matchMedia; rialto's device context and framer-motion both read it.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function renderPage() {
  return render(
    <RialtoProvider theme="dark">
      <AuthFlowPage />
    </RialtoProvider>
  );
}

/** The stable step marker — SplitFlap animates, so assertions key off this. */
function stepId(container: HTMLElement): string | null {
  return container.querySelector("[data-step-id]")?.getAttribute("data-step-id") ?? null;
}

/** The `Handshake` instrument's root — the one `role="img"` inside the panel. */
function handshakeEl(container: HTMLElement): Element | null {
  return container.querySelector('section[aria-label="OIDC flow diagram"] [role="img"]');
}

/** Mirrors `STEP_INTERVAL_MS` in AuthFlowPage — one autoplay tick. */
const AUTOPLAY_STEP_MS = 2800;

/** One tick per `act`, the way the 2.8s interval actually fires. */
async function advanceAutoplayToEnd() {
  for (let i = 0; i < HAPPY_PATH.length - 1; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    });
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AuthFlowPage", () => {
  it("renders all three stations", () => {
    renderPage();

    expect(screen.getByRole("group", { name: /browser/i })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /identity/i })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /^api station$/i })).toBeInTheDocument();
  });

  it("shows an idle handshake on the first step, negotiating lane 0 after one Next", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    expect(handshakeEl(container)).toHaveAttribute("data-state", "idle");

    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(handshakeEl(container)).toHaveAttribute("data-state", "negotiating");
    expect(handshakeEl(container)).toHaveAttribute("data-lane", "0");
  });

  it("starts at the first step and advances on Next", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    expect(stepId(container)).toBe(HAPPY_PATH[0]?.id);
    expect(screen.getByText(HAPPY_PATH[0]!.caption)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(stepId(container)).toBe(HAPPY_PATH[1]?.id);
    expect(screen.getByText(HAPPY_PATH[1]!.caption)).toBeInTheDocument();
  });

  it("play/pause toggles the control label", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /play/i }));
    expect(screen.getByRole("button", { name: /pause/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /pause/i }));
    expect(screen.getByRole("button", { name: /play/i })).toBeInTheDocument();
  });

  it("the error toggle replays the callback as a rejected state with a danger LED", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(screen.getByRole("switch", { name: /tampered state/i }));

    expect(stepId(container)).toBe(ERROR_STEP.id);
    expect(screen.getByText(ERROR_STEP.caption)).toBeInTheDocument();

    const handshake = handshakeEl(container);
    expect(handshake).toHaveAttribute("data-state", "failed");
    expect(handshake?.querySelector('[data-station="Browser"]')).toHaveAttribute(
      "data-variant",
      "danger"
    );

    // The flow is halted — Next cannot move past the rejected callback.
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(stepId(container)).toBe(ERROR_STEP.id);
  });

  it("keeps keyboard focus on Next until the final step, then moves it to Reset", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    expect(next).toHaveFocus();

    // Stop one step short of the end. Next is still an enabled control, so
    // Enter must leave focus on it — the handoff only happens when it disables.
    for (let i = 1; i < HAPPY_PATH.length - 1; i++) {
      await user.keyboard("{Enter}");
      expect(stepId(container)).toBe(HAPPY_PATH[i]?.id);
      expect(next).toBeEnabled();
      expect(next).toHaveFocus();
    }

    await user.keyboard("{Enter}");

    expect(stepId(container)).toBe(HAPPY_PATH.at(-1)?.id);
    expect(next).toBeDisabled();
    const reset = screen.getByRole("button", { name: /^reset$/i });
    expect(reset).toHaveFocus();

    // The next Tab continues through the controls. Shift+Tab skips the
    // disabled Next and lands on Play, instead of restarting at the page top.
    await user.tab();
    expect(screen.getByRole("switch", { name: /tampered state/i })).toHaveFocus();
    await user.tab({ shift: true });
    expect(reset).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: /^play$/i })).toHaveFocus();

    // Reset, now holding the moved focus, still restarts the walkthrough.
    reset.focus();
    await user.keyboard("{Enter}");
    expect(stepId(container)).toBe(HAPPY_PATH[0]?.id);
    expect(next).toBeEnabled();
  });

  it("does not steal focus when autoplay reaches the final step from Play", async () => {
    vi.useFakeTimers();
    const { container } = renderPage();

    const play = screen.getByRole("button", { name: /^play$/i });
    play.focus();
    fireEvent.click(play);

    const pause = screen.getByRole("button", { name: /^pause$/i });
    expect(pause).toHaveFocus();

    await advanceAutoplayToEnd();

    expect(stepId(container)).toBe(HAPPY_PATH.at(-1)?.id);
    expect(screen.getByRole("button", { name: /^next$/i })).toBeDisabled();
    expect(pause).toHaveFocus();
  });

  it("moves focus to Reset when autoplay disables a focused Next", async () => {
    vi.useFakeTimers();
    const { container } = renderPage();

    fireEvent.click(screen.getByRole("button", { name: /^play$/i }));
    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();

    await advanceAutoplayToEnd();

    expect(stepId(container)).toBe(HAPPY_PATH.at(-1)?.id);
    expect(next).toBeDisabled();
    expect(screen.getByRole("button", { name: /^reset$/i })).toHaveFocus();
  });

  it("disables Next on the final step without stopping Play, Reset, or the tamper switch", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    for (let i = 1; i < HAPPY_PATH.length; i++) {
      await user.click(screen.getByRole("button", { name: /^next$/i }));
      expect(stepId(container)).toBe(HAPPY_PATH[i]?.id);
    }

    expect(stepId(container)).toBe("refresh");
    expect(screen.getByRole("button", { name: /^next$/i })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /^play$/i }));
    expect(screen.getByRole("button", { name: /^pause$/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^pause$/i }));

    await user.click(screen.getByRole("switch", { name: /tampered state/i }));
    expect(stepId(container)).toBe(ERROR_STEP.id);
    expect(screen.getByRole("button", { name: /^next$/i })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: /^reset$/i }));
    expect(stepId(container)).toBe(HAPPY_PATH[0]?.id);
    expect(screen.getByRole("button", { name: /^next$/i })).toBeEnabled();
  });

  it("reset returns to the first step", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(screen.getByRole("button", { name: /next/i }));
    await user.click(screen.getByRole("button", { name: /reset/i }));

    expect(stepId(container)).toBe(HAPPY_PATH[0]?.id);
  });

  it("pauses when the document becomes hidden", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /play/i }));
    expect(screen.getByRole("button", { name: /pause/i })).toBeInTheDocument();

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(screen.getByRole("button", { name: /play/i })).toBeInTheDocument();
  });
});
