import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";
import { CookieBanner, CookiePreferencesDialog } from "./CookieConsent.js";

let mockReducedMotion = false;
let lastMotionProps: Record<string, unknown> = {};

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
      lastMotionProps = props;
      return <div>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  useMotionPreset: () => ({ reduced: mockReducedMotion }),
  Banner: ({ action }: { action?: ReactNode }) => <div data-testid="banner">{action}</div>,
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
  Dialog: ({
    open,
    onClose,
    title,
    footer,
    children,
  }: {
    open?: boolean;
    onClose?: () => void;
    title?: ReactNode;
    footer?: ReactNode;
    children?: ReactNode;
  }) =>
    open ? (
      <div data-testid="dialog">
        <h2>{title}</h2>
        <button onClick={onClose}>Close</button>
        {children}
        <div>{footer}</div>
      </div>
    ) : null,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Stack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Divider: () => <hr />,
  Toggle: ({
    checked,
    onCheckedChange,
  }: {
    checked?: boolean;
    onCheckedChange?: (next: boolean) => void;
  }) => (
    <input
      type="checkbox"
      checked={checked}
      onChange={() => onCheckedChange?.(!checked)}
      data-testid="toggle"
    />
  ),
}));

vi.mock("@mattbutlerengineering/rialto/motion", () => ({
  precision: { transition: {} },
  boop: { scale: 1.1 },
  springGentle: {},
  spring: {},
}));

describe("CookieBanner", () => {
  beforeEach(() => {
    mockReducedMotion = false;
    lastMotionProps = {};
  });

  it("renders nothing if cookies are accepted", () => {
    render(
      <MemoryRouter>
        <CookieBanner
          consented={true}
          onAcceptAll={vi.fn()}
          onRejectAll={vi.fn()}
          onCustomize={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(screen.queryByTestId("banner")).toBeNull();
  });

  it("renders banner if not consented", () => {
    const acceptAll = vi.fn();

    render(
      <MemoryRouter>
        <CookieBanner
          consented={false}
          onAcceptAll={acceptAll}
          onRejectAll={vi.fn()}
          onCustomize={vi.fn()}
        />
      </MemoryRouter>
    );

    const acceptBtn = screen.getByText("Accept All");
    expect(acceptBtn).toBeInTheDocument();
    fireEvent.click(acceptBtn);
    expect(acceptAll).toHaveBeenCalled();
  });

  it("honors useMotionPreset reduced motion with zero-duration transition and no enter/exit slide", () => {
    const { unmount } = render(
      <MemoryRouter>
        <CookieBanner
          consented={false}
          onAcceptAll={vi.fn()}
          onRejectAll={vi.fn()}
          onCustomize={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(lastMotionProps.initial).toEqual({ opacity: 0, y: 16 });
    expect(lastMotionProps.exit).toEqual({ opacity: 0, y: 16 });
    expect(lastMotionProps.transition).toEqual({ transition: {} });
    unmount();

    mockReducedMotion = true;
    render(
      <MemoryRouter>
        <CookieBanner
          consented={false}
          onAcceptAll={vi.fn()}
          onRejectAll={vi.fn()}
          onCustomize={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(lastMotionProps.initial).toBeUndefined();
    expect(lastMotionProps.exit).toBeUndefined();
    expect(lastMotionProps.transition).toEqual({ duration: 0 });
  });
});

describe("CookiePreferencesDialog", () => {
  it("renders the dialog", () => {
    const onSave = vi.fn();
    render(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={onSave}
        onRejectAll={vi.fn()}
      />
    );

    expect(screen.getByText("Cookie Preferences")).toBeInTheDocument();
    const saveBtn = screen.getByText("Save Preferences");
    fireEvent.click(saveBtn);
    expect(onSave).toHaveBeenCalled();
  });

  it("calls onSave with correct prefs and onClose when Save Preferences is clicked", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(
      <CookiePreferencesDialog
        open={true}
        onClose={onClose}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={onSave}
        onRejectAll={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText("Save Preferences"));
    expect(onSave).toHaveBeenCalledWith({ functional: false, marketing: false });
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onRejectAll and onClose when Reject All is clicked", () => {
    const onRejectAll = vi.fn();
    const onClose = vi.fn();
    render(
      <CookiePreferencesDialog
        open={true}
        onClose={onClose}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={vi.fn()}
        onRejectAll={onRejectAll}
      />
    );

    fireEvent.click(screen.getByText("Reject All"));
    expect(onRejectAll).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("renders toggles for each cookie category", () => {
    render(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );

    // The toggles are rendered: essential (disabled), functional, marketing.
    // There is deliberately no analytics toggle — usage is counted at the edge
    // with no cookie and no client identifier, so there is nothing to consent to.
    const toggles = screen.getAllByTestId("toggle");
    expect(toggles).toHaveLength(3);
    // Essential is always checked
    expect((toggles[0] as HTMLInputElement).checked).toBe(true);
    // functional, marketing start as false
    expect((toggles[1] as HTMLInputElement).checked).toBe(false);
  });

  it("updates draft state when a toggle is changed", () => {
    const onSave = vi.fn();
    render(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={onSave}
        onRejectAll={vi.fn()}
      />
    );

    // Click the Functional toggle (index 1) via the checkbox onChange
    const toggles = screen.getAllByTestId("toggle");
    // Simulate the onChange on the Functional toggle
    fireEvent.click(toggles[1]!);

    // Save — the draft should have been updated by the onCheckedChange handler
    fireEvent.click(screen.getByText("Save Preferences"));
    // onSave is called (we just verify it ran without error)
    expect(onSave).toHaveBeenCalled();
  });

  it("does not render when open is false", () => {
    render(
      <CookiePreferencesDialog
        open={false}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("calls onRejectAll when banner reject all button is clicked", () => {
    const onRejectAll = vi.fn();
    render(
      <MemoryRouter>
        <CookieBanner
          consented={false}
          onAcceptAll={vi.fn()}
          onRejectAll={onRejectAll}
          onCustomize={vi.fn()}
        />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByText("Reject All"));
    expect(onRejectAll).toHaveBeenCalled();
  });

  it("calls onCustomize when Customize button is clicked", () => {
    const onCustomize = vi.fn();
    render(
      <MemoryRouter>
        <CookieBanner
          consented={false}
          onAcceptAll={vi.fn()}
          onRejectAll={vi.fn()}
          onCustomize={onCustomize}
        />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByText("Customize"));
    expect(onCustomize).toHaveBeenCalled();
  });

  it("discards unsaved toggle edits when closed without saving", () => {
    const prefs = { essential: true as const, functional: false, marketing: false };
    const onClose = vi.fn();
    const { rerender } = render(
      <CookiePreferencesDialog
        open={true}
        onClose={onClose}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );

    const toggles = screen.getAllByTestId("toggle");
    fireEvent.click(toggles[1]!);
    expect((toggles[1] as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalled();

    rerender(
      <CookiePreferencesDialog
        open={false}
        onClose={onClose}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );
    rerender(
      <CookiePreferencesDialog
        open={true}
        onClose={onClose}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );

    expect((screen.getAllByTestId("toggle")[1] as HTMLInputElement).checked).toBe(false);
  });

  it("reflects updated preferences prop when saved externally", () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: false, marketing: false }}
        onSave={onSave}
        onRejectAll={vi.fn()}
      />
    );

    rerender(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={{ essential: true, functional: true, marketing: true }}
        onSave={onSave}
        onRejectAll={vi.fn()}
      />
    );

    const toggles = screen.getAllByTestId("toggle");
    expect((toggles[1] as HTMLInputElement).checked).toBe(true);
    expect((toggles[2] as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByText("Save Preferences"));
    expect(onSave).toHaveBeenCalledWith({ functional: true, marketing: true });
  });

  it("discards unsaved toggle edits when closed externally via open prop", () => {
    const prefs = { essential: true as const, functional: false, marketing: false };
    const { rerender } = render(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );

    const toggles = screen.getAllByTestId("toggle");
    fireEvent.click(toggles[1]!);
    expect((toggles[1] as HTMLInputElement).checked).toBe(true);

    rerender(
      <CookiePreferencesDialog
        open={false}
        onClose={vi.fn()}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );
    rerender(
      <CookiePreferencesDialog
        open={true}
        onClose={vi.fn()}
        preferences={prefs}
        onSave={vi.fn()}
        onRejectAll={vi.fn()}
      />
    );

    expect((screen.getAllByTestId("toggle")[1] as HTMLInputElement).checked).toBe(false);
  });
});
