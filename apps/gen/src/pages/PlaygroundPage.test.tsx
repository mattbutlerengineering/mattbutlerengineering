import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import type { PlaygroundSession } from "./usePlaygroundSession.js";

const mockSend = vi.fn();
const mockStop = vi.fn();
const mockClear = vi.fn();
const mockSaveSpec = vi.fn().mockResolvedValue({ id: "saved-1" });
const mockToggleFavorite = vi.fn();
const mockDeleteSpec = vi.fn();
const mockToggleHistory = vi.fn();
const mockToggleInspector = vi.fn();
const mockCloseOverlays = vi.fn();
const mockSignOut = vi.fn();
const mockToast = vi.fn();
const mockToggleTheme = vi.fn();

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ signOut: mockSignOut, user: { name: "Test" }, accessToken: "t" }),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useToast: () => ({ toast: mockToast }),
  CommandPalette: () => null,
}));

vi.mock("@json-render/react", () => ({
  JSONUIProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Renderer: () => <div data-testid="renderer" />,
  // The session normalizes specs, which loads the catalog registry. The real
  // defineRegistry is not what this page test renders.
  defineRegistry: () => ({
    registry: {},
    handlers: () => ({}),
    executeAction: async () => undefined,
  }),
}));

let capturedOnComplete: ((spec: unknown, rawLines: string[]) => void) | undefined;

vi.mock("../hooks/useGenStream.js", () => ({
  useGenStream: (opts: { onComplete?: (spec: unknown, rawLines: string[]) => void }) => {
    capturedOnComplete = opts.onComplete;
    return {
      spec: null,
      isStreaming: false,
      error: null,
      rawLines: [],
      send: mockSend,
      stop: mockStop,
      clear: mockClear,
    };
  },
}));

vi.mock("../hooks/useSpecsApi.js", () => ({
  useSpecsApi: () => ({
    specs: [
      {
        id: "s1",
        prompt: "Dashboard",
        spec: {},
        rawLines: ["{}"],
        isFavorite: false,
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
      },
    ],
    isLoading: false,
    error: null,
    fetchSpecs: vi.fn(),
    saveSpec: mockSaveSpec,
    toggleFavorite: mockToggleFavorite,
    deleteSpec: mockDeleteSpec,
  }),
}));

vi.mock("../contexts/ThemeContext.js", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: mockToggleTheme }),
}));

// AppShell now owns panel toggle state and exposes it via context. The mock
// provides the compound children and the useAppShellPanels hook the page reads.
vi.mock("../components/AppShell.js", () => {
  function AppShell({
    children,
    onSignOut,
    onLogoClick,
    onTemplatesOpen,
  }: {
    children: React.ReactNode;
    onSignOut?: () => void;
    onLogoClick?: () => void;
    onTemplatesOpen?: () => void;
  }) {
    return (
      <div data-testid="app-shell">
        {onSignOut && <button onClick={onSignOut}>Sign Out</button>}
        {onLogoClick && <button onClick={onLogoClick}>Logo</button>}
        {onTemplatesOpen && <button onClick={onTemplatesOpen}>Templates</button>}
        {children}
      </div>
    );
  }
  function HistoryRegion({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  function InspectorRegion({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  function CommandPalette() {
    return null;
  }
  AppShell.HistoryRegion = HistoryRegion;
  AppShell.InspectorRegion = InspectorRegion;
  AppShell.CommandPalette = CommandPalette;
  return {
    AppShell,
    useAppShellPanels: () => ({
      historyVisible: true,
      inspectorVisible: true,
      breakpoint: "desktop",
      toggleHistory: mockToggleHistory,
      toggleInspector: mockToggleInspector,
      closeOverlays: mockCloseOverlays,
      openPalette: vi.fn(),
      closePalette: vi.fn(),
    }),
  };
});

vi.mock("../components/HistoryPanel.js", () => ({
  HistoryPanel: ({
    onSelect,
    onReplay,
    onToggleFavorite,
    onDelete,
  }: {
    onSelect: (id: string) => void;
    onReplay: (id: string) => void;
    onToggleFavorite: (id: string) => void;
    onDelete: (id: string) => void;
  }) => (
    <div data-testid="history-panel">
      <button onClick={() => onSelect("s1")}>Select s1</button>
      <button onClick={() => onReplay("s1")}>Replay s1</button>
      <button onClick={() => onToggleFavorite("s1")}>Fav s1</button>
      <button onClick={() => onDelete("s1")}>Delete s1</button>
    </div>
  ),
}));

vi.mock("../components/PreviewPane.js", () => ({
  PreviewPane: ({
    onRetry,
    onRefine,
    onToggleFullscreen,
    onShare,
    activeSpecId,
  }: {
    activeSpecId?: string | null;
    onRetry?: () => void;
    onRefine?: () => void;
    onToggleFullscreen?: () => void;
    onShare?: (id: string) => void;
  }) => (
    <div data-testid="preview-pane" data-spec-id={activeSpecId ?? ""}>
      {onRetry && <button onClick={onRetry}>Retry</button>}
      {onRefine && <button onClick={onRefine}>Refine</button>}
      {onToggleFullscreen && <button onClick={onToggleFullscreen}>Fullscreen</button>}
      {onShare && <button onClick={() => onShare("s1")}>Share</button>}
    </div>
  ),
}));

vi.mock("../components/JsonInspector.js", () => ({
  JsonInspector: () => <div data-testid="json-inspector" />,
}));

vi.mock("../components/PromptBar.js", () => ({
  PromptBar: ({
    onSubmit,
    onStop,
    onExitRefinement,
    failedPrompt,
  }: {
    onSubmit: (p: string) => void;
    onStop: () => void;
    onExitRefinement?: () => void;
    failedPrompt?: string | null;
  }) => (
    <div data-testid="prompt-bar" data-failed-prompt={failedPrompt ?? ""}>
      <button onClick={() => onSubmit("test prompt")}>Submit</button>
      <button onClick={onStop}>Stop</button>
      {onExitRefinement && <button onClick={onExitRefinement}>Exit Refine</button>}
    </div>
  ),
}));

// Rendered as a stub, but one that reflects `open` — this page test's job is
// the wiring (Templates button → session.openGallery → the gallery's `open`
// prop), and a flat `() => null` made that unobservable, which is why
// "opens templates gallery" below could assert nothing. The gallery's own
// behaviour is covered by TemplateGallery.test.tsx.
vi.mock("../components/TemplateGallery.js", () => ({
  TemplateGallery: ({ open, onSelect }: { open: boolean; onSelect: (p: string) => void }) =>
    open ? (
      <div data-testid="template-gallery">
        <button onClick={() => onSelect("template prompt")}>Use template</button>
      </div>
    ) : null,
}));

vi.mock("../components/KeyboardShortcuts.js", () => ({
  KeyboardShortcuts: () => null,
  HelpButton: () => null,
}));

import { PlaygroundPage, PlaygroundBody } from "./PlaygroundPage.js";

function makeSession(overrides: Partial<PlaygroundSession> = {}): PlaygroundSession {
  return {
    mode: "generate",
    isFullscreen: false,
    galleryOpen: false,
    shortcutsOpen: false,
    toggleFullscreen: vi.fn(),
    openGallery: vi.fn(),
    closeGallery: vi.fn(),
    toggleGallery: vi.fn(),
    openShortcuts: vi.fn(),
    closeShortcuts: vi.fn(),
    toggleShortcuts: vi.fn(),
    exitRefinement: vi.fn(),
    specs: [],
    isLoading: false,
    historyError: null,
    retryHistory: vi.fn(),
    filter: "all",
    setFilter: vi.fn(),
    isStreaming: false,
    error: null,
    displaySpec: null,
    displayRawLines: [],
    displayError: null,
    activeSpecId: null,
    actionableSpecId: null,
    failedPrompt: null,
    interruptedPrompt: null,
    submit: mockSend,
    refine: vi.fn(),
    refineNode: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    canUndo: false,
    canRedo: false,
    lastChange: null,
    replay: vi.fn(),
    retry: vi.fn(),
    canRetry: true,
    selectHistory: vi.fn(),
    toggleFavorite: mockToggleFavorite,
    deleteSpec: mockDeleteSpec,
    reset: vi.fn(),
    stop: mockStop,
    ...overrides,
  };
}

describe("PlaygroundBody — session-object interface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders with a single { session, onSignOut, toggleTheme } props shape", () => {
    render(
      <PlaygroundBody
        session={makeSession()}
        onSignOut={mockSignOut}
        toggleTheme={mockToggleTheme}
      />
    );
    expect(screen.getByTestId("prompt-bar")).toBeDefined();
    expect(screen.getByTestId("preview-pane")).toBeDefined();
    expect(screen.getByTestId("json-inspector")).toBeDefined();
  });

  it("delegates prompt submission directly to session.submit — no local choreography", () => {
    const session = makeSession();
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.click(screen.getByText("Submit"));
    expect(session.submit).toHaveBeenCalledWith("test prompt");
  });

  it("generates a picked template afresh instead of refining the current UI", () => {
    const session = makeSession({ mode: "refine", galleryOpen: true });
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.click(screen.getByText("Use template"));
    expect(session.submit).toHaveBeenCalledWith("template prompt", { fresh: true });
  });

  it("delegates retry/refine to the session verbs", () => {
    const session = makeSession();
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.click(screen.getByText("Retry"));
    expect(session.retry).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Refine"));
    expect(session.refine).toHaveBeenCalled();
  });

  it("stops generation on Escape while streaming", () => {
    const session = makeSession({ isStreaming: true });
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(session.stop).toHaveBeenCalledTimes(1);
  });

  it("does not stop on Escape when idle or while a dialog is open", () => {
    const idle = makeSession();
    const { unmount } = render(
      <PlaygroundBody session={idle} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(idle.stop).not.toHaveBeenCalled();
    unmount();

    const dialog = makeSession({ isStreaming: true, galleryOpen: true });
    render(
      <PlaygroundBody session={dialog} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog.stop).not.toHaveBeenCalled();
  });

  it("wires the table shortcuts to the session verbs", () => {
    const session = makeSession();
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    fireEvent.keyDown(document, { altKey: true, shiftKey: true, code: "KeyF", key: "Dead" });
    expect(session.toggleFullscreen).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { altKey: true, shiftKey: true, code: "KeyN", key: "Dead" });
    expect(session.reset).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { altKey: true, shiftKey: true, code: "KeyT", key: "Dead" });
    expect(session.toggleGallery).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "?" });
    expect(session.toggleShortcuts).toHaveBeenCalledTimes(1);
  });

  it("forwards the failing prompt to PromptBar so it can be restored for editing", () => {
    const session = makeSession({
      failedPrompt: "draw a broken form",
      displayError: new Error("boom"),
    });
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    expect(screen.getByTestId("prompt-bar").dataset.failedPrompt).toBe("draw a broken form");
  });

  it("gives PreviewPane no spec to act on when the selected entry has none", () => {
    const session = makeSession({ activeSpecId: "f1", actionableSpecId: null });
    render(
      <PlaygroundBody session={session} onSignOut={mockSignOut} toggleTheme={mockToggleTheme} />
    );
    expect(screen.getByTestId("preview-pane").dataset.specId).toBe("");
  });
});

describe("PlaygroundPage — wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the three-column layout", () => {
    render(<PlaygroundPage />);
    expect(screen.getByTestId("app-shell")).toBeDefined();
    expect(screen.getByTestId("history-panel")).toBeDefined();
    expect(screen.getByTestId("preview-pane")).toBeDefined();
    expect(screen.getByTestId("json-inspector")).toBeDefined();
    expect(screen.getByTestId("prompt-bar")).toBeDefined();
  });

  it("submits a prompt via PromptBar through the session hook", () => {
    render(<PlaygroundPage />);
    fireEvent.click(screen.getByText("Submit"));
    expect(mockSend).toHaveBeenCalledWith("test prompt");
  });

  it("replays a history entry through the session hook", () => {
    render(<PlaygroundPage />);
    fireEvent.click(screen.getByText("Replay s1"));
    expect(mockSend).toHaveBeenCalledWith("Dashboard");
  });

  it("signs out via AppShell, resetting the session first", () => {
    render(<PlaygroundPage />);
    fireEvent.click(screen.getByText("Sign Out"));
    expect(mockSignOut).toHaveBeenCalled();
  });

  it("opens templates gallery", () => {
    render(<PlaygroundPage />);

    expect(screen.queryByTestId("template-gallery")).toBeNull();

    fireEvent.click(screen.getByText("Templates"));

    expect(screen.getByTestId("template-gallery")).toBeTruthy();
  });

  it("shows a completion toast when the generation stream completes", async () => {
    render(<PlaygroundPage />);
    await act(async () => {
      capturedOnComplete?.(
        { root: "t", elements: { t: { type: "Text", props: { text: "Hi" }, children: [] } } },
        ["{}"]
      );
    });
    expect(mockToast).toHaveBeenCalledWith({
      title: "Generation complete",
      variant: "success",
      duration: 3000,
    });
  });
});
