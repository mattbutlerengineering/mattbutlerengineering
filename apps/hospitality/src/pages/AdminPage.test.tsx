/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { AdminPage } from "./AdminPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";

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
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockApiClient = {
  users: {
    me: vi.fn(),
    update: vi.fn(),
    updatePreferences: vi.fn(),
    list: vi.fn(),
  },
};

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => mockApiClient),
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title }: any) => <div data-testid="page-header">{title}</div>,
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  Avatar: ({ name }: any) => <div data-testid="avatar">{name}</div>,
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
  Button: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
  Card: ({ children }: any) => <div data-testid="card">{children}</div>,
  Divider: () => <hr />,
  EmptyState: ({ description }: any) => <div data-testid="empty-state">{description}</div>,
  Input: (props: any) => (
    <input
      data-testid="search-input"
      placeholder={props.placeholder}
      value={props.value}
      onChange={props.onChange}
      aria-label={props["aria-label"]}
    />
  ),
  Pagination: ({ total, page }: any) => (
    <div data-testid="pagination">
      {page}/{total}
    </div>
  ),
  SegmentedControl: ({ segments, value: _value, onChange }: any) => (
    <div data-testid="segmented-control">
      {segments?.map((s: any) => (
        <button key={s.id} data-testid={`segment-${s.id}`} onClick={() => onChange?.(s.id)}>
          {s.label}
        </button>
      ))}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: any) => <div data-testid="skeleton-group">{children}</div>,
  Stat: ({ label, value }: any) => (
    <div data-testid="stat">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  ),
  Text: ({ children }: any) => <span>{children}</span>,
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({
    title,
    error,
    onRetry,
  }: {
    title?: string;
    error: string;
    onRetry: () => void;
  }) => (
    <div data-testid="error-retry-banner">
      <strong>{title}</strong>
      <span>{error}</span>
      <button data-testid="retry-button" onClick={onRetry}>
        Retry
      </button>
    </div>
  ),
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <AdminPage />
    </Wrapper>
  );
}

const defaultUsers = [
  {
    id: "u1",
    name: "Admin User",
    email: "admin@example.com",
    emailVerified: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    preferences: { theme: "dark" },
  },
  {
    id: "u2",
    name: "Regular User",
    email: "user@example.com",
    emailVerified: false,
    createdAt: "2026-03-15T00:00:00Z",
    updatedAt: "2026-03-15T00:00:00Z",
    preferences: {},
  },
];

describe("AdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockApiClient.users.list.mockResolvedValue({
      data: defaultUsers,
      pagination: { total: 2, totalPages: 1, page: 1, limit: 10, hasNext: false },
      stats: { total: 2, verified: 1, newThisMonth: 1 },
    });
  });

  it("renders the admin page header", async () => {
    renderPage();
    expect(screen.getByTestId("page-header")).toHaveTextContent("Users");
  });

  it("renders user list after loading", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getAllByText("Admin User").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("Regular User").length).toBeGreaterThan(0);
  });

  it("renders status filter segments", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("segmented-control")).toBeDefined();
    });
    expect(screen.getByTestId("segment-all")).toBeDefined();
    expect(screen.getByTestId("segment-verified")).toBeDefined();
    expect(screen.getByTestId("segment-unverified")).toBeDefined();
  });

  it("renders search input", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("search-input")).toBeDefined();
    });
  });

  it("exposes an accessible name for the search input", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByLabelText("Search by name or email")).toBeDefined();
    });
  });

  it("renders user stats", async () => {
    renderPage();
    await waitFor(() => {
      const stats = screen.getAllByTestId("stat");
      expect(stats.length).toBeGreaterThan(0);
    });
  });

  it("renders verified and newThisMonth from the server aggregate, not the loaded page", async () => {
    // A venue with far more users than fit on one page: the loaded page
    // (10 rows, all verified) must not stand in for the true counts.
    mockApiClient.users.list.mockResolvedValue({
      data: Array.from({ length: 10 }, (_, i) => ({
        id: `u${i}`,
        name: `User ${i}`,
        email: `u${i}@example.com`,
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        preferences: {},
      })),
      pagination: { total: 237, totalPages: 24, page: 1, limit: 10, hasNext: true },
      stats: { total: 237, verified: 7, newThisMonth: 3 },
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("237").length).toBeGreaterThan(0);
    });
    expect(screen.getByText("7")).toBeDefined();
    expect(screen.getByText("3")).toBeDefined();
    // The buggy page-local count (10, from the loaded page's rows) must not appear.
    expect(screen.queryByText("10")).toBeNull();
  });

  it("shows loading skeleton while fetching", () => {
    mockApiClient.users.list.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
  });

  it("shows ErrorRetryBanner when fetch fails", async () => {
    mockApiClient.users.list.mockRejectedValue(serverError("GET", "/api/v1/users?page=1&limit=10"));
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("error-retry-banner")).toBeDefined();
    });
    expect(screen.getByText("Couldn't load users.")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    expect(screen.queryByText(/failed: 500/)).toBeNull();
  });

  it("keeps the users on screen when a later refresh fails (#14862)", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A new element each time: React skips one it has already drawn.
    const page = () => (
      <QueryClientProvider client={queryClient}>
        <AdminPage />
      </QueryClientProvider>
    );
    const { rerender } = render(page());
    await waitFor(() => expect(screen.getAllByText("Admin User").length).toBeGreaterThan(0));

    mockApiClient.users.list.mockRejectedValue(new Error("Network error"));
    await act(() => queryClient.refetchQueries());
    // The cache tells the page on a later tick; drawing it again reads the failure now.
    rerender(page());

    expect(screen.getAllByText("Admin User").length).toBeGreaterThan(0);
    expect(screen.getByTestId("error-retry-banner")).toHaveTextContent("may be out of date");
  });

  it("retries fetch when retry button is clicked after error", async () => {
    mockApiClient.users.list.mockRejectedValueOnce(new Error("Network error")).mockResolvedValue({
      data: defaultUsers,
      pagination: { total: 2, totalPages: 1, page: 1, limit: 10, hasNext: false },
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("error-retry-banner")).toBeDefined();
    });

    // Click retry
    screen.getByTestId("retry-button").click();

    // After retry succeeds, error banner should disappear
    await waitFor(() => {
      expect(screen.queryByTestId("error-retry-banner")).toBeNull();
      expect(screen.getAllByText("Admin User").length).toBeGreaterThan(0);
    });
  });

  describe("filtering beyond the loaded page", () => {
    const pageOneUsers = Array.from({ length: 10 }, (_, i) => ({
      id: `page1-${i}`,
      name: `Page One User ${i}`,
      email: `page1-${i}@example.com`,
      emailVerified: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      preferences: {},
    }));

    const allUsers = [
      ...pageOneUsers,
      {
        id: "hidden",
        name: "Hidden User",
        email: "hidden@example.com",
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        preferences: {},
      },
    ];

    beforeEach(() => {
      mockApiClient.users.list.mockImplementation((page: number, limit: number) => {
        if (limit === 10) {
          return Promise.resolve({
            data: pageOneUsers,
            pagination: { total: 11, totalPages: 2, page, limit, hasNext: page < 2 },
          });
        }
        return Promise.resolve({
          data: allUsers,
          pagination: { total: 11, totalPages: 1, page: 1, limit, hasNext: false },
        });
      });
    });

    it("widens the fetched page while a search query is active", async () => {
      renderPage();
      const searchInput = await screen.findByTestId("search-input");
      await waitFor(() => {
        expect(mockApiClient.users.list).toHaveBeenCalledWith(1, 10);
      });

      fireEvent.change(searchInput, { target: { value: "Hidden" } });

      await waitFor(() => {
        expect(mockApiClient.users.list).toHaveBeenCalledWith(1, 100);
      });
    });

    it("finds a user outside the first loaded page when searching", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getAllByText("Page One User 0").length).toBeGreaterThan(0);
      });

      fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Hidden" } });

      await waitFor(() => {
        expect(screen.getAllByText("Hidden User").length).toBeGreaterThan(0);
      });
    });

    it("ignores accents when searching", async () => {
      renderPage();

      fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Hiddén" } });

      await waitFor(() => {
        expect(screen.getAllByText("Hidden User").length).toBeGreaterThan(0);
      });
    });

    it("widens the fetched page while a status filter is active", async () => {
      renderPage();
      const segment = await screen.findByTestId("segment-unverified");
      await waitFor(() => {
        expect(mockApiClient.users.list).toHaveBeenCalledWith(1, 10);
      });

      fireEvent.click(segment);

      await waitFor(() => {
        expect(mockApiClient.users.list).toHaveBeenCalledWith(1, 100);
      });
    });
  });

  describe("pagination while filtering", () => {
    const pageOneUsers = Array.from({ length: 10 }, (_, i) => ({
      id: `page1-${i}`,
      name: `Page One User ${i}`,
      email: `page1-${i}@example.com`,
      emailVerified: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      preferences: {},
    }));

    const allUsers = [
      ...pageOneUsers,
      {
        id: "hidden",
        name: "Hidden User",
        email: "hidden@example.com",
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        preferences: {},
      },
    ];

    beforeEach(() => {
      mockApiClient.users.list.mockImplementation((page: number, limit: number) => {
        if (limit === 10) {
          return Promise.resolve({
            data: pageOneUsers,
            pagination: { total: 150, totalPages: 15, page, limit, hasNext: true },
          });
        }
        // The widened fetch used while filtering (limit 100) still reports
        // more pages than it fetched when the venue has over 100 users —
        // paging through filtered results isn't supported at all.
        return Promise.resolve({
          data: allUsers,
          pagination: { total: 150, totalPages: 2, page: 1, limit, hasNext: true },
        });
      });
    });

    it("hides the pagination control once a filter widens the fetch", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("pagination")).toBeDefined();
      });

      fireEvent.change(await screen.findByTestId("search-input"), {
        target: { value: "Hidden" },
      });

      // Confirms the widened, filtered data has actually rendered before
      // checking for the control — not just that the fetch was called.
      await waitFor(() => {
        expect(screen.getAllByText("Hidden User").length).toBeGreaterThan(0);
      });
      expect(screen.queryByTestId("pagination")).toBeNull();
    });
  });

  describe("row semantics and expand/collapse", () => {
    it("preserves native row role on table rows (header + one per user)", async () => {
      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("Admin User").length).toBeGreaterThan(0);
      });

      // If a <tr> carries role="button" it stops being exposed as a "row" —
      // this only resolves to 3 (1 header + 2 users) once the rows are
      // plain <tr> elements again.
      expect(screen.getAllByRole("row")).toHaveLength(3);
    });

    it("exposes a per-row activation control distinct from the row itself", async () => {
      renderPage();

      const expandButton = await screen.findByRole("button", {
        name: "Expand details for Admin User",
      });
      expect(expandButton.tagName).toBe("BUTTON");
      expect(expandButton.closest("tr")).not.toBeNull();
    });

    it("expands user details when clicking the row's activation control", async () => {
      renderPage();

      const expandButton = await screen.findByRole("button", {
        name: "Expand details for Admin User",
      });
      fireEvent.click(expandButton);

      await waitFor(() => {
        expect(screen.getByText("User ID")).toBeDefined();
      });
      expect(screen.getByRole("button", { name: "Collapse details for Admin User" })).toBeDefined();
    });

    it("expands user details on Enter from the row's activation control", async () => {
      renderPage();

      const expandButton = await screen.findByRole("button", {
        name: "Expand details for Admin User",
      });
      fireEvent.keyDown(expandButton, { key: "Enter" });

      await waitFor(() => {
        expect(screen.getByText("User ID")).toBeDefined();
      });
    });
  });
});
