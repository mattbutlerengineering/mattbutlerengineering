import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { InvitePage } from "./InvitePage.js";

const mockDownload = vi.fn();
const mockBuildIcs = vi.fn();
vi.mock("../utils/ics.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    buildReservationIcs: (...args: unknown[]) => {
      mockBuildIcs(...args);
      return (actual.buildReservationIcs as (...a: unknown[]) => string)(...args);
    },
    downloadIcsFile: (...args: unknown[]) => mockDownload(...args),
  };
});

const mockParams: { token?: string } = {};
const mockSearchParams = new URLSearchParams();
vi.mock("react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useParams: () => mockParams,
  useSearchParams: () => [mockSearchParams, vi.fn()],
}));

const mockFetch = vi.fn();
/** The venue's published menus, read on their own so they never shift the invite's call order. */
const mockMenusFetch = vi.fn();
const routedFetch = (url: string, ...rest: unknown[]) =>
  url.includes("/menus") ? mockMenusFetch(url) : mockFetch(url, ...rest);
vi.stubGlobal("fetch", routedFetch);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const invite = {
  venue: { name: "The Oak Table", slug: "the-oak-table" },
  date: "2026-06-15",
  time: "19:00",
  partySize: 4,
  rsvps: [
    { firstName: "Sam", status: "IN" },
    { firstName: "Alex", status: "OUT" },
  ],
  status: "CONFIRMED",
};

function renderPage() {
  // The app turns focus rereads off by default; this page turns its own on.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InvitePage />
    </QueryClientProvider>
  );
}

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
      onchange: null,
    }))
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockFetch.mockReset();
  mockMenusFetch.mockReset().mockImplementation(async () => json(200, { data: [] }));
  mockParams.token = "venue_1.secret";
  for (const k of [...mockSearchParams.keys()]) mockSearchParams.delete(k);
  mockReducedMotion(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", routedFetch);
});

describe("InvitePage", () => {
  it("renders the invitation card from the GET payload", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();

    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());
    const calledUrl = mockFetch.mock.calls[0]![0] as string;
    expect(new URL(calledUrl, "http://localhost").pathname).toBe(
      "/public/v1/invites/venue_1.secret"
    );
    expect(screen.getByText(/Monday, June 15, 2026/)).toBeDefined();
    expect(screen.getByText(/7:00\s?PM/)).toBeDefined();
    expect(screen.getByText(/4 guests/)).toBeDefined();
    expect(document.title).toContain("The Oak Table");
  });

  it("offers the menu and a table of their own below the reply (#15400)", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    mockMenusFetch.mockResolvedValueOnce(
      json(200, {
        data: [{ id: "m1", name: "Dinner", slug: "dinner", description: null, displayOrder: 0 }],
      })
    );
    renderPage();

    const menu = await screen.findByRole("link", { name: "View menu" });
    expect(menu).toHaveAttribute("href", "/menu/the-oak-table");
    const book = screen.getByRole("link", { name: "Book your own table" });
    expect(book).toHaveAttribute("href", "/book/the-oak-table");
    const reply = screen.getByRole("button", { name: "I'm in" });
    expect(reply.compareDocumentPosition(menu)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("leaves out only the menu link when the venue has no menu or it can't be read", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    mockMenusFetch.mockImplementation(async () => json(500, {}));
    renderPage();

    expect(await screen.findByRole("link", { name: "Book your own table" })).toBeVisible();
    await waitFor(() => expect(mockMenusFetch).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: "View menu" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lists RSVPs with first names only", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Sam")).toBeDefined());
    expect(screen.getByText("Alex")).toBeDefined();
  });

  it("POSTs an IN RSVP with the first name and adds it to the list", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });
    mockFetch.mockResolvedValueOnce(json(201, { data: { ok: true } }));
    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));

    await waitFor(() => expect(screen.getByText("Jo")).toBeDefined());
    const [url, options] = mockFetch.mock.calls[1]!;
    expect(new URL(url as string, "http://localhost").pathname).toBe(
      "/public/v1/invites/venue_1.secret/rsvp"
    );
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body as string)).toEqual({ firstName: "Jo", status: "IN" });
  });

  it("says the name is the problem when the server refuses it (#15475)", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: invite }))
      .mockResolvedValueOnce(json(400, { title: "Bad Request", status: 400 }));
    renderPage();

    fireEvent.change(await screen.findByLabelText(/first name/i), { target: { value: "Sam 2" } });
    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));

    expect(await screen.findByText(/letters only/i)).toBeInTheDocument();
  });

  it("POSTs an OUT RSVP for Can't make it", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });
    mockFetch.mockResolvedValueOnce(json(201, { data: { ok: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Can't make it" }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(mockFetch.mock.calls[1]![1].body as string)).toEqual({
      firstName: "Jo",
      status: "OUT",
    });
  });

  describe("a changed answer (#14679)", () => {
    const answer = async (name: string, button: string) => {
      fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: name } });
      const sent = mockFetch.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: button }));
      await waitFor(() => expect(mockFetch.mock.calls.length).toBe(sent + 1));
      await waitFor(() => expect(screen.getByLabelText(/first name/i)).toHaveValue(""));
      return JSON.parse(mockFetch.mock.calls[sent]![1].body as string) as unknown;
    };
    const open = async () => {
      mockFetch.mockResolvedValueOnce(json(200, { data: { ...invite, rsvps: [] } }));
      const view = renderPage();
      await waitFor(() => expect(screen.getByText("The Oak Table")).toBeInTheDocument());
      return view;
    };
    const saved = (replyId: string) =>
      mockFetch.mockResolvedValueOnce(json(201, { data: { ok: true, replyId } }));

    it("changes this device's reply for the same name, also after a reload", async () => {
      const first = await open();
      saved("reply-1");
      expect(await answer("Ana", "I'm in")).toEqual({ firstName: "Ana", status: "IN" });
      first.unmount();

      mockFetch.mockResolvedValueOnce(
        json(200, { data: { ...invite, rsvps: [{ firstName: "Ana", status: "IN" }] } })
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("Ana")).toBeInTheDocument());
      saved("reply-1");
      expect(await answer(" ana ", "Can't make it")).toEqual({
        firstName: "ana",
        status: "OUT",
        replyId: "reply-1",
      });
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByRole("listitem")).toHaveTextContent(/can't make it/i);
    });

    it("changes the reply given on another link of the same booking", async () => {
      const first = await open();
      saved("reply-1");
      await answer("Ana", "I'm in");
      first.unmount();

      mockParams.token = "venue_1.second-link";
      await open();
      saved("reply-1");
      expect(await answer("Ana", "Can't make it")).toMatchObject({ replyId: "reply-1" });
    });

    it("still finds the reply after the booking moved to another time", async () => {
      const first = await open();
      saved("reply-1");
      await answer("Ana", "I'm in");
      first.unmount();

      mockFetch.mockResolvedValueOnce(json(200, { data: { ...invite, time: "20:00", rsvps: [] } }));
      renderPage();
      await waitFor(() => expect(screen.getByText("The Oak Table")).toBeInTheDocument());
      saved("reply-1");
      expect(await answer("Ana", "Can't make it")).toMatchObject({ replyId: "reply-1" });
    });

    it("starts afresh for another booking", async () => {
      const first = await open();
      saved("reply-1");
      await answer("Ana", "I'm in");
      first.unmount();

      mockParams.token = "venue_1.other-booking";
      mockFetch.mockResolvedValueOnce(
        json(200, { data: { ...invite, date: "2026-07-01", rsvps: [] } })
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("The Oak Table")).toBeInTheDocument());
      saved("reply-2");
      expect(await answer("Ana", "I'm in")).toEqual({ firstName: "Ana", status: "IN" });
    });

    it("adds a reply for each other name on the same phone", async () => {
      await open();
      saved("reply-1");
      await answer("Ana", "I'm in");
      saved("reply-2");
      expect(await answer("Ben", "I'm in")).toEqual({ firstName: "Ben", status: "IN" });
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
    });

    it("still replies when the browser blocks storage", async () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      await open();
      saved("reply-1");
      expect(await answer("Ana", "I'm in")).toEqual({ firstName: "Ana", status: "IN" });
      expect(screen.getByText("Ana")).toBeInTheDocument();
    });
  });

  it("does not POST without a first name", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toBeDefined();
  });

  it("shows a full message on 409", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });
    mockFetch.mockResolvedValueOnce(
      json(409, { type: "about:blank", title: "Invitation Full", status: 409 })
    );
    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/no spots left/i));
  });

  it("shows a message when the invite is gone by the time the guest RSVPs", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });
    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404 })
    );
    // The onError handler invalidates the invite query, which refetches it.
    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404 })
    );
    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/no longer available/i)
    );
  });

  it("rereads on return and says when the booking is over (#14978)", async () => {
    const comeBack = async () => {
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
    };
    mockFetch.mockImplementation(async () => json(200, { data: invite }));
    renderPage();
    expect(await screen.findByText(/7:00/)).toBeDefined();
    try {
      mockFetch.mockImplementation(async () => json(200, { data: { ...invite, time: "20:30" } }));
      await comeBack();
      expect(await screen.findByText(/8:30/)).toBeDefined();

      mockFetch.mockImplementation(async () =>
        json(410, { type: "about:blank", title: "Invitation Ended", status: 410 })
      );
      await comeBack();
      expect(await screen.findByText("This invitation has ended")).toBeDefined();
      expect(screen.queryByRole("button", { name: "I'm in" })).toBeNull();

      // Final: a later read that fails in passing must not bring the old invitation back.
      const reads = mockFetch.mock.calls.length;
      await comeBack();
      expect(mockFetch).toHaveBeenCalledTimes(reads);
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it("renders the ended state on 410", async () => {
    mockFetch.mockResolvedValueOnce(
      json(410, { type: "about:blank", title: "Invitation Ended", status: 410 })
    );
    renderPage();

    await waitFor(() => expect(screen.getByText("This invitation has ended")).toBeDefined());
    expect(screen.queryByRole("button", { name: "I'm in" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("has a level-one heading while the invitation loads", async () => {
    mockFetch.mockReturnValueOnce(new Promise(() => {}));
    renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Loading invitation..." })).toBeDefined();
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("renders the not-found state for an unknown token", async () => {
    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404 })
    );
    renderPage();

    await waitFor(() => expect(screen.getByText("Invitation not found")).toBeDefined());
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/ask the person who invited you/i)).toBeDefined();
  });

  it.each([408, 429])(
    "says the house is busy, not that the link is bad, on a %i",
    async (code) => {
      mockFetch.mockImplementation(async () =>
        json(code, { type: "about:blank", title: "x", status: code })
      );
      renderPage();

      await screen.findByRole("heading", { name: "We're slammed right now." }, { timeout: 15_000 });
      expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
    },
    20_000
  );

  it("renders a retryable error state for a server error, not not-found", async () => {
    mockFetch.mockResolvedValueOnce(
      json(500, { type: "about:blank", title: "Internal Server Error", status: 500 })
    );
    renderPage();

    await waitFor(() => expect(screen.getByText("Something went wrong")).toBeDefined());
    expect(screen.queryByText("Invitation not found")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });

  it("reloads the invitation when Retry is clicked after a server error", async () => {
    mockFetch.mockResolvedValueOnce(
      json(500, { type: "about:blank", title: "Internal Server Error", status: 500 })
    );
    renderPage();
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeDefined());

    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());
  });

  it("downloads an .ics built without a cancellation URL", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: "Apple or other calendar" }));

    expect(mockBuildIcs).toHaveBeenCalledTimes(1);
    const opts = mockBuildIcs.mock.calls[0]![2] as { cancellationUrl?: string } | undefined;
    expect(opts?.cancellationUrl).toBeUndefined();
    expect(mockDownload).toHaveBeenCalledTimes(1);
    const ics = mockDownload.mock.calls[0]![0] as string;
    expect(ics).toContain("DTSTART:20260615T190000");
    expect(ics).toContain("DTEND:20260615T210000");
    expect(ics).toContain("The Oak Table");
    expect(ics).not.toContain("/reservations/manage");
  });

  it("says where the venue is, on the page and in the calendar entry (#15152)", async () => {
    const address = {
      line1: "1 Market St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    mockFetch.mockResolvedValueOnce(
      json(200, {
        data: { ...invite, venue: { ...invite.venue, address }, durationMinutes: 90 },
      })
    );
    renderPage();

    expect(await screen.findByText("1 Market St, Portland, OR 97201")).toBeDefined();
    const directions = screen.getByRole("link", { name: /Get directions to The Oak Table/ });
    expect(new URL(directions.getAttribute("href")!).searchParams.get("query")).toBe(
      "The Oak Table, 1 Market St, Portland, OR 97201, US"
    );

    fireEvent.click(screen.getByRole("button", { name: "Apple or other calendar" }));
    const ics = (mockDownload.mock.calls[0]![0] as string).replace(/\r\n /g, "");
    expect(ics).toContain("LOCATION:The Oak Table\\, 1 Market St\\, Portland\\, OR 97201\\, US");
    expect(ics).toContain("DTEND:20260615T203000");
  });

  it("plays the reveal animation by default", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    expect(screen.getByTestId("invite-card").getAttribute("data-reveal")).toBe("animated");
  });

  it("disables the reveal animation under prefers-reduced-motion", async () => {
    mockReducedMotion(true);
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    expect(screen.getByTestId("invite-card").getAttribute("data-reveal")).toBe("static");
  });

  it("preserves the ref=invite attribution param on the page", async () => {
    mockSearchParams.set("ref", "invite");
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    expect(screen.getByRole("main").getAttribute("data-ref")).toBe("invite");
  });

  it("ignores synchronous double-tap while submitting an RSVP", async () => {
    const resolvers: Array<(value: Response) => void> = [];
    mockFetch.mockResolvedValueOnce(json(200, { data: invite }));
    mockFetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderPage();
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });
    const btn = screen.getByRole("button", { name: "I'm in" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    await Promise.resolve();
    await Promise.resolve();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolvers[0]!(json(201, { data: { ok: true } }));
    });
    expect(await screen.findByText("Jo")).toBeDefined();

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Pat" } });
    fireEvent.click(screen.getByRole("button", { name: "I'm in" }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
  });

  it("resets firstName and message when the invite token changes", async () => {
    mockFetch.mockImplementation(async () => json(200, { data: invite }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <InvitePage />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByText("The Oak Table")).toBeDefined());

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: "Jo" } });

    mockParams.token = "venue_2.other";
    rerender(
      <QueryClientProvider client={qc}>
        <InvitePage />
      </QueryClientProvider>
    );

    expect(await screen.findByLabelText(/first name/i)).toHaveValue("");
  });
});
