import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Text: ({
    children,
    as: As = "span",
  }: {
    children: React.ReactNode;
    as?: React.ElementType;
    variant?: string;
    color?: string;
    className?: string;
  }) => <As>{children}</As>,
  Button: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    variant?: string;
    size?: string;
  }) => <button onClick={onClick}>{children}</button>,
  Card: ({ children }: { children: React.ReactNode; variant?: string; className?: string }) => (
    <div data-testid="card">{children}</div>
  ),
  Badge: ({ children }: { children: React.ReactNode; variant?: string; size?: string }) => (
    <span data-testid="badge">{children}</span>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode; className?: string }) => (
    <div data-testid="skeleton-group">{children}</div>
  ),
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading: string;
    description: string;
    variant?: string;
    action?: React.ReactNode;
  }) => (
    <div data-testid="empty-state">
      <div>{heading}</div>
      <div>{description}</div>
      {action}
    </div>
  ),
  ThemeToggle: ({ onToggle }: { onToggle: () => void; theme: string }) => (
    <button onClick={onToggle} data-testid="theme-toggle">
      Theme
    </button>
  ),
  Divider: () => <hr />,
}));

vi.mock("@json-render/react", () => ({
  JSONUIProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Renderer: () => <div data-testid="renderer" />,
}));

vi.mock("@mbe/rialto-catalog", () => ({
  materializeCatalogProps: (_name: string, props: unknown) => props,
  registry: {},
}));

vi.mock("../contexts/ThemeContext.js", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }),
}));

// Mock the single seam hook — no component test should mock client construction directly.
const mockRequest = vi.fn();
const mockClient = {
  request: mockRequest,
  get: mockRequest,
};

vi.mock("../hooks/useApi.js", () => ({
  useApi: () => mockClient,
}));

vi.mock("@mbe/api-client", () => {
  class MockApiClientError extends Error {
    statusCode: number;
    category: string;
    constructor(statusCode: number, message: string) {
      super(message);
      this.name = "ApiClientError";
      this.statusCode = statusCode;
      this.category = statusCode === 404 ? "notFound" : "serverError";
    }
  }
  return {
    ApiClientError: MockApiClientError,
  };
});

// Import MockApiClientError for use in tests — must match the class used in the mock
class MockApiClientError extends Error {
  statusCode: number;
  category: string;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.statusCode = statusCode;
    this.category = statusCode === 404 ? "notFound" : "serverError";
  }
}

import { SharedSpecPage } from "./SharedSpecPage.js";

function renderWithRoute(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/gen/s/${id}`]}>
      <Routes>
        <Route path="/gen/s/:id" element={<SharedSpecPage />} />
        <Route path="/gen/" element={<div>Playground</div>} />
      </Routes>
    </MemoryRouter>
  );
}

const MOCK_SPEC = {
  id: "abc-123",
  userId: "user-1",
  prompt: "Build a dashboard",
  spec: {
    root: "stack",
    elements: { stack: { type: "Stack", props: {}, children: [] } },
  },
  rawLines: ["{}"],
  isFavorite: false,
  createdAt: "2026-05-01T00:00:00Z",
  updatedAt: "2026-05-01T00:00:00Z",
};

describe("SharedSpecPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it("shows loading skeletons initially", () => {
    mockRequest.mockReturnValue(new Promise(() => {}));
    renderWithRoute("abc-123");
    expect(screen.getByTestId("skeleton-group")).toBeDefined();
  });

  it("uses @mbe/api-client (not raw fetch) to load the spec", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByText("Build a dashboard")).toBeDefined();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      "/api/gen/specs/abc-123",
      expect.objectContaining({ method: "GET", signal: expect.any(AbortSignal) })
    );
  });

  it("shows spec after successful fetch via api-client", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByText("Build a dashboard")).toBeDefined();
    });
    expect(screen.getByTestId("renderer")).toBeDefined();
  });

  it("opens this spec, not an empty playground, from Open in Playground", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");
    const link = await screen.findByRole("link", { name: "Open in Playground" });
    expect(link.getAttribute("href")).toBe("/?spec=abc-123");
  });

  it("shows an invalid-format message when the stored spec is malformed", async () => {
    mockRequest.mockResolvedValue({
      data: { ...MOCK_SPEC, spec: { type: "Stack", children: [] } },
    });
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByText(/can.t be displayed/)).toBeDefined();
    });
    expect(screen.queryByTestId("renderer")).toBeNull();
    expect(screen.queryByText("Spec not found")).toBeNull();
  });

  it("shows error state when spec not found (404) via api-client", async () => {
    mockRequest.mockRejectedValue(new MockApiClientError(404, "Not Found"));
    renderWithRoute("nonexistent");
    await waitFor(() => {
      expect(screen.getByTestId("empty-state")).toBeDefined();
    });
    expect(screen.getByText("Spec not found")).toBeDefined();
  });

  it("shows error state when fetch fails (network error)", async () => {
    mockRequest.mockRejectedValue(new Error("Network error"));
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByTestId("empty-state")).toBeDefined();
    });
    expect(screen.getByText("Network error")).toBeDefined();
  });

  it("shows error when api-client throws non-404 error", async () => {
    mockRequest.mockRejectedValue(new MockApiClientError(500, "Internal Server Error"));
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByTestId("empty-state")).toBeDefined();
    });
  });

  it("renders copy link button and copies to clipboard (success)", async () => {
    const mockWriteText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: mockWriteText } });

    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");

    await waitFor(() => {
      expect(screen.getByText("Copy Link")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Copy Link"));
    await waitFor(() => {
      expect(mockWriteText).toHaveBeenCalled();
    });
  });

  it("shows clipboard failure feedback when copy returns false", async () => {
    const mockWriteText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.assign(navigator, { clipboard: { writeText: mockWriteText } });
    vi.spyOn(window, "prompt").mockReturnValue(null);

    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");

    await waitFor(() => {
      expect(screen.getByText("Copy Link")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Copy Link"));
    await waitFor(() => {
      expect(screen.getByText("Copy failed")).toBeDefined();
    });
    vi.restoreAllMocks();
  });

  it("renders theme toggle", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByText("Build a dashboard")).toBeDefined();
    });
    expect(screen.getByTestId("theme-toggle")).toBeDefined();
  });

  it("links back to /gen under the app basename, not /gen/gen", async () => {
    mockRequest.mockRejectedValue(new MockApiClientError(404, "Not Found"));
    render(
      <MemoryRouter basename="/gen" initialEntries={["/gen/s/missing"]}>
        <Routes>
          <Route path="s/:id" element={<SharedSpecPage />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Back to Gen Playground" })).toBeDefined();
    });
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs).toEqual(hrefs.map(() => "/gen"));
  });

  it("renders Generated with AI badge on success", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("abc-123");
    await waitFor(() => {
      expect(screen.getByTestId("badge")).toBeDefined();
    });
  });

  it("resets to loading and ignores stale aborted response when route id changes", async () => {
    const signals = new Map<string, AbortSignal>();
    let resolveSpec2: ((value: { data: typeof MOCK_SPEC }) => void) | undefined;

    mockRequest.mockImplementation((url: string, init?: { signal?: AbortSignal }) => {
      if (init?.signal) signals.set(url, init.signal);
      if (url === "/api/gen/specs/spec-1") {
        return Promise.resolve({ data: { ...MOCK_SPEC, id: "spec-1", prompt: "First spec" } });
      }
      if (url === "/api/gen/specs/spec-2") {
        return new Promise((resolve) => {
          resolveSpec2 = resolve;
        });
      }
      return Promise.resolve({ data: { ...MOCK_SPEC, id: "spec-3", prompt: "Third spec" } });
    });

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <button onClick={() => navigate("/gen/s/spec-2")}>Go 2</button>
          <button onClick={() => navigate("/gen/s/spec-3")}>Go 3</button>
          <Routes>
            <Route path="/gen/s/:id" element={<SharedSpecPage />} />
          </Routes>
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={["/gen/s/spec-1"]}>
        <Harness />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("First spec")).toBeDefined();
    });

    fireEvent.click(screen.getByText("Go 2"));
    expect(screen.queryByText("First spec")).toBeNull();
    expect(screen.getByTestId("skeleton-group")).toBeDefined();

    fireEvent.click(screen.getByText("Go 3"));
    expect(signals.get("/api/gen/specs/spec-2")?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.getByText("Third spec")).toBeDefined();
    });

    await act(async () => {
      resolveSpec2?.({ data: { ...MOCK_SPEC, id: "spec-2", prompt: "Stale second spec" } });
      await Promise.resolve();
    });

    expect(screen.getByText("Third spec")).toBeDefined();
    expect(screen.queryByText("Stale second spec")).toBeNull();
  });

  it("URL-encodes the spec id in the API request path", async () => {
    mockRequest.mockResolvedValue({ data: MOCK_SPEC });
    renderWithRoute("spec%20with%20space");
    await waitFor(() => {
      expect(screen.getByText("Build a dashboard")).toBeDefined();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      "/api/gen/specs/spec%20with%20space",
      expect.objectContaining({ method: "GET", signal: expect.any(AbortSignal) })
    );
  });

  it("formats slight future clock-skew dates as Today and far-future dates without negative days", async () => {
    const slightFuture = new Date(Date.now() + 60_000).toISOString();
    mockRequest.mockResolvedValue({ data: { ...MOCK_SPEC, createdAt: slightFuture } });
    const { unmount } = renderWithRoute("future-soon");
    await waitFor(() => {
      expect(screen.getByText("Today")).toBeDefined();
    });
    expect(screen.queryByText(/-?\d+ days ago/)).toBeNull();
    unmount();

    const farFutureDate = new Date(Date.now() + 30 * 86_400_000);
    const expectedFormatted = farFutureDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    mockRequest.mockResolvedValue({
      data: { ...MOCK_SPEC, createdAt: farFutureDate.toISOString() },
    });
    renderWithRoute("future-far");
    await waitFor(() => {
      expect(screen.getByText(expectedFormatted)).toBeDefined();
    });
    expect(screen.queryByText(/days ago/)).toBeNull();
  });

  it.each([
    ["last night", new Date(2026, 5, 9, 23, 0), "Yesterday"],
    ["two evenings ago", new Date(2026, 5, 8, 23, 0), "2 days ago"],
    ["early this morning", new Date(2026, 5, 10, 0, 5), "Today"],
  ])("dates a spec made %s by calendar day", async (_label, createdAt, expected) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 10, 8, 0) });
    try {
      mockRequest.mockResolvedValue({
        data: { ...MOCK_SPEC, createdAt: createdAt.toISOString() },
      });
      renderWithRoute("calendar-day");
      await waitFor(() => {
        expect(screen.getByText(expected)).toBeDefined();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
