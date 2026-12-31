import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { ProposalPage } from "./ProposalPage.js";

const mockConfirmPayment = vi.fn();
const mockStripeElements = { submit: vi.fn() };
const capturedProposalElementsOptions = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children, options }: { children: React.ReactNode; options?: unknown }) => {
    capturedProposalElementsOptions.current = options;
    return <div data-testid="stripe-elements">{children}</div>;
  },
  PaymentElement: () => <div data-testid="payment-element" />,
  useStripe: () => ({ confirmPayment: mockConfirmPayment }),
  useElements: () => mockStripeElements,
}));

vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: vi.fn().mockResolvedValue({}),
}));

const mockParams: { token?: string } = {};
vi.mock("react-router", () => ({ useParams: () => mockParams }));

vi.mock("../components/floor-plan/index.js", () => ({
  FloorPlanCanvas: ({
    tables,
    readOnly,
  }: {
    tables: Array<{ id: string; name: string }>;
    readOnly?: boolean;
  }) => (
    <div data-testid="canvas" data-readonly={String(readOnly)}>
      {tables.map((t) => t.name).join(",")}
    </div>
  ),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const proposal = {
  venue: { name: "The Oak Table", slug: "the-oak-table", currencyCode: "USD" },
  date: "2027-01-15",
  startTime: "18:00",
  endTime: "22:00",
  status: "SENT",
  seatCount: 16,
  pricePerHeadCents: 9000,
  minimumSpendCents: 150000,
  depositCents: 50000,
  cancellation: { freeHours: 48, lateFeePercent: 50 },
  arrangement: { tableIds: ["t1", "t2"] },
  floorPlan: { id: "fp1", name: "Main", layoutJson: { width: 800, height: 600 } },
  tables: [
    { id: "t1", name: "T1", capacity: 8, floorPlanId: "fp1", shapeMetadata: null },
    { id: "t2", name: "T2", capacity: 8, floorPlanId: "fp1", shapeMetadata: null },
  ],
};

function renderPage() {
  // The app's own defaults turn focus rereads off (QueryProvider).
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProposalPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  mockParams.token = "A".repeat(43);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", mockFetch);
});

describe("ProposalPage", () => {
  it("renders the venue, date, seats, terms and a read-only canvas of the arrangement", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: proposal }));
    renderPage();

    await screen.findByRole("heading", { level: 1, name: /The Oak Table/ });
    const calledUrl = mockFetch.mock.calls[0]![0] as string;
    expect(new URL(calledUrl, "http://localhost").pathname).toBe(
      `/public/v1/proposals/${"A".repeat(43)}`
    );
    expect(screen.getByText(/Friday, January 15, 2027/)).toBeDefined();
    expect(screen.getByTestId("proposal-card")).toHaveTextContent("16 seats");
    const quote = screen.getByRole("region", { name: "Your quote" });
    expect(quote).toHaveTextContent("$90.00");
    expect(quote).toHaveTextContent("$1,500.00");
    expect(quote).toHaveTextContent("$500.00");
    const canvas = screen.getByTestId("canvas");
    expect(canvas.getAttribute("data-readonly")).toBe("true");
    expect(canvas.textContent).toBe("T1,T2");
  });

  it("leads with the venue and puts what is due today on the accept button", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: proposal }));
    renderPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Your event at The Oak Table" })
    ).toBeInTheDocument();
    const quote = screen.getByRole("region", { name: "Your quote" });
    expect(quote).toHaveTextContent("Price per guest$90.00");
    // seatCount is table capacity, not the billed party size: never multiply it into a total.
    expect(quote).not.toHaveTextContent("$1,440.00");
    expect(quote).toHaveTextContent("$1,500.00");
    expect(quote).toHaveTextContent("Deposit due today");
    expect(quote).toHaveTextContent("$500.00");
    expect(screen.getByRole("button", { name: "Accept & pay $500.00" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request changes or decline" })).toBeInTheDocument();
    // The tables being held are named, not only drawn.
    expect(screen.getByTestId("proposal-card")).toHaveTextContent("T1, T2");
  });

  it.each([
    [
      { freeHours: 48, lateFeePercent: 50 },
      "Cancel the whole event at least 48 hours before it starts and you get the deposit back in full. Cancel later and the venue may keep $250.00. If you don't come, it may keep the whole deposit.",
    ],
    [
      { freeHours: null, lateFeePercent: 0 },
      "Cancel the whole event before it starts and you get the deposit back in full. If you don't come, the venue may keep it.",
    ],
    [
      { freeHours: 24, lateFeePercent: 0 },
      "Cancel the whole event before it starts and you get the deposit back in full. If you don't come, the venue may keep it.",
    ],
    [
      { freeHours: 1, lateFeePercent: 100 },
      "Cancel the whole event at least 1 hour before it starts and you get the deposit back in full. Cancel later and the venue may keep $500.00. If you don't come, it may keep the whole deposit.",
    ],
  ])(
    "says whether the deposit comes back before the guest pays it (#15402): %o",
    async (cancellation, terms) => {
      mockFetch.mockResolvedValueOnce(json(200, { data: { ...proposal, cancellation } }));
      renderPage();
      await screen.findByRole("button", { name: "Accept & pay $500.00" });
      expect(screen.getByRole("region", { name: "Your quote" })).toHaveTextContent(terms);
    }
  );

  it("names the first six tables held and counts the rest", async () => {
    const tables = Array.from({ length: 8 }, (_, i) => ({
      id: `t${i + 1}`,
      name: `T${i + 1}`,
      capacity: 2,
      floorPlanId: "fp1",
      shapeMetadata: null,
    }));
    mockFetch.mockResolvedValueOnce(json(200, { data: { ...proposal, tables } }));
    renderPage();

    expect(await screen.findByTestId("proposal-card")).toHaveTextContent(
      "T1, T2, T3, T4, T5, T6 and 2 more"
    );
  });

  it("asks only to accept, with nothing due today, when the venue takes no deposit", async () => {
    mockFetch.mockResolvedValueOnce(
      json(200, { data: { ...proposal, depositCents: 0, pricePerHeadCents: null } })
    );
    renderPage();

    expect(await screen.findByRole("button", { name: "Accept proposal" })).toBeInTheDocument();
    const quote = screen.getByRole("region", { name: "Your quote" });
    expect(quote).not.toHaveTextContent("Deposit due today");
  });

  it("shows where the venue is, with directions, before and after the client accepts (#15172)", async () => {
    const venue = {
      ...proposal.venue,
      address: {
        line1: "120 Dock Street",
        city: "Brooklyn",
        region: "NY",
        postalCode: "11201",
        country: "US",
      },
    };
    for (const status of ["SENT", "ACCEPTED"]) {
      mockFetch.mockResolvedValue(json(200, { data: { ...proposal, venue, status } }));
      const { unmount } = renderPage();
      expect(await screen.findByText(/120 Dock Street, Brooklyn/)).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /directions to The Oak Table/i }).getAttribute("href")
      ).toContain("120+Dock+Street");
      unmount();
    }
  });

  it("offers a call to the venue before and after the client accepts, if it saved a phone (#15403)", async () => {
    const venue = { ...proposal.venue, phone: "555 0142" };
    for (const status of ["SENT", "ACCEPTED"]) {
      mockFetch.mockResolvedValue(json(200, { data: { ...proposal, venue, status } }));
      const { unmount } = renderPage();
      const call = await screen.findByRole("link", { name: "Call The Oak Table" });
      expect(call).toHaveAttribute("href", "tel:555 0142");
      unmount();
    }
    mockFetch.mockResolvedValue(json(200, { data: proposal }));
    renderPage();
    expect(await screen.findByTestId("proposal-card")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Call/ })).not.toBeInTheDocument();
  });

  it("offers no directions when the venue has saved no address (#15172)", async () => {
    mockFetch.mockResolvedValue(json(200, { data: proposal }));
    renderPage();
    expect(await screen.findByTestId("proposal-card")).toHaveTextContent("16 seats");
    expect(screen.queryByRole("link", { name: /directions/i })).not.toBeInTheDocument();
  });

  it("accepts with a POST to the accept route and reloads the proposal", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(json(200, { data: { status: "ACCEPTED" } }))
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));

    await screen.findByText(/this proposal has been accepted/i);
    const [url, init] = mockFetch.mock.calls[1]! as [string, RequestInit];
    expect(new URL(url, "http://localhost").pathname).toBe(
      `/public/v1/proposals/${"A".repeat(43)}/accept`
    );
    expect(init.method).toBe("POST");
  });

  it("shows the house sentence with Retry and the raw text only behind details on a server error", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(500, { type: "about:blank", title: "Boom", status: 500, detail: "pg pool exhausted" })
      )
      .mockResolvedValueOnce(json(200, { data: { status: "ACCEPTED" } }))
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toMatch(/500|POST \//);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await screen.findByText(/this proposal has been accepted/i);
  });

  it("tells the guest when a table was taken (409) and leaves the button usable", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(409, { type: "about:blank", title: "Conflict", status: 409, detail: "taken" })
      );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));

    await screen.findByText(/no longer available/i);
    expect(screen.getByRole("button", { name: /^accept & pay/i })).toBeDefined();
  });

  it("shows confirmation and no accept button once accepted", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    await screen.findByText(/this proposal has been accepted/i);
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
  });

  it("keeps accepted as a page state, announced politely and not as an alert (ADR-057 rule 6)", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    const description = await screen.findByText(/this proposal has been accepted/i);
    expect(description.closest('[role="status"]')).toHaveTextContent("Proposal accepted");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the expired copy and no accept button for an expired proposal", async () => {
    mockFetch.mockResolvedValueOnce(
      json(200, { data: { ...proposal, status: "EXPIRED", floorPlan: null, tables: [] } })
    );
    renderPage();

    await screen.findByText(/this proposal has expired/i);
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
    expect(screen.queryByTestId("canvas")).toBeNull();
  });

  it("shows the declined copy and no accept button for a declined proposal", async () => {
    mockFetch.mockResolvedValueOnce(
      json(200, { data: { ...proposal, status: "DECLINED", floorPlan: null, tables: [] } })
    );
    renderPage();

    await screen.findByText(/this proposal was declined/i);
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
  });

  it("rereads on return, and drops the terms once their link is replaced", async () => {
    const comeBack = async () => {
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
    };
    mockFetch.mockImplementation(async () => json(200, { data: proposal }));
    renderPage();
    expect(await screen.findByText("$90.00")).toBeDefined();
    try {
      mockFetch.mockImplementation(async () =>
        json(200, { data: { ...proposal, pricePerHeadCents: 9500 } })
      );
      await comeBack();
      expect(await screen.findByText("$95.00")).toBeDefined();

      mockFetch.mockImplementation(async () => json(404, { title: "Not Found", status: 404 }));
      await comeBack();
      expect(await screen.findByText("Proposal not found")).toBeDefined();
      expect(screen.queryByText("$95.00")).toBeNull();
      expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
      const reads = mockFetch.mock.calls.length;
      await comeBack();
      expect(mockFetch).toHaveBeenCalledTimes(reads);
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it.each([/^accept/i, /decline/i])(
    "shows that a replaced link is over when the guest answers it (%s)",
    async (answer) => {
      mockFetch.mockImplementation(async () => json(200, { data: proposal }));
      renderPage();
      const button = await screen.findByRole("button", { name: answer });
      mockFetch.mockImplementation(async () => json(404, { title: "Not Found", status: 404 }));
      fireEvent.click(button);
      const declineBtn = screen.queryByRole("button", { name: "Decline proposal" });
      if (declineBtn) {
        fireEvent.click(declineBtn);
        const dialog = screen.getByRole("alertdialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Yes, decline proposal" }));
      }
      expect(await screen.findByText("Proposal not found")).toBeDefined();
      expect(screen.queryByText("$90.00")).toBeNull();
    }
  );

  it("keeps the deposit form through a reread while the guest is paying", async () => {
    const comeBack = async () => {
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
    };
    mockFetch.mockImplementation(async (_url, init?: RequestInit) =>
      init?.method === "POST"
        ? json(200, {
            data: {
              status: "PAYMENT_REQUIRED",
              clientSecret: "pi_1_secret_x",
              amountCents: 50000,
              currency: "usd",
            },
          })
        : json(200, { data: proposal })
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /^accept/i }));
    const card = await screen.findByTestId("payment-element");
    try {
      const paying = mockFetch.mock.calls.length;
      await comeBack();
      expect(mockFetch.mock.calls.length).toBeGreaterThan(paying);
      expect(screen.getByTestId("payment-element")).toBe(card);

      const before = mockFetch.mock.calls.length;
      mockFetch.mockImplementation(async () => json(500, { title: "Server Error", status: 500 }));
      await comeBack();
      expect(mockFetch.mock.calls.length).toBeGreaterThan(before);
      expect(screen.getByTestId("payment-element")).toBe(card);
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it("shows a friendly not-found page for an unknown token", async () => {
    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404, detail: "nope" })
    );
    renderPage();

    await screen.findByText(/we couldn.t find this proposal/i);
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
  });

  it.each([408, 429])(
    "says the house is busy, not that the link is bad, on a %i",
    async (code) => {
      mockFetch.mockImplementation(async () => json(code, { title: "x", status: code }));
      renderPage();

      await screen.findByRole("heading", { name: "We're slammed right now." }, { timeout: 15_000 });
      expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
    },
    20_000
  );

  it("offers a retry on a server error", async () => {
    mockFetch.mockResolvedValueOnce(json(500, { title: "x", status: 500 }));
    renderPage();

    expect(await screen.findByRole("button", { name: /try again/i })).toBeDefined();
  });

  it("shows Back instead of Cancel on the decline panel and returns without submitting (#15549)", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: proposal }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    expect(screen.queryByRole("button", { name: /^cancel$/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^back$/i }));

    expect(screen.getByRole("button", { name: /request changes or decline/i })).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("confirms final proposal decline and changes nothing if dismissed (#15549)", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(json(200, { data: { status: "DECLINED" } }))
      .mockResolvedValueOnce(
        json(200, { data: { ...proposal, status: "DECLINED", floorPlan: null, tables: [] } })
      );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    fireEvent.change(screen.getByLabelText(/note for the venue/i), {
      target: { value: "Could we start at 7pm instead?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));

    // One press opens confirmation; no decline request has been sent yet.
    const dialog = screen.getByRole("alertdialog", { name: /decline this proposal\?/i });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Dismissing keeps the proposal and the typed note intact.
    fireEvent.click(within(dialog).getByRole("button", { name: /keep proposal/i }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/note for the venue/i)).toHaveValue(
      "Could we start at 7pm instead?"
    );

    // Confirming submits the final decline with the note.
    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));
    const confirmDialog = screen.getByRole("alertdialog", { name: /decline this proposal\?/i });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /yes, decline proposal/i }));

    await screen.findByText(/this proposal was declined/i);
    const [url, init] = mockFetch.mock.calls[1]! as [string, RequestInit];
    expect(new URL(url, "http://localhost").pathname).toBe(
      `/public/v1/proposals/${"A".repeat(43)}/decline`
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ note: "Could we start at 7pm instead?" });
    expect(screen.queryByText(/confirming your deposit/i)).toBeNull();
  });

  it("lets a guest ask for changes, and says the venue can send a new proposal (#14545)", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(json(200, { data: { status: "CHANGES_REQUESTED" } }))
      .mockResolvedValueOnce(
        json(200, {
          data: { ...proposal, status: "CHANGES_REQUESTED", floorPlan: null, tables: [] },
        })
      );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    fireEvent.change(screen.getByLabelText(/note for the venue/i), { target: { value: "7pm?" } });
    fireEvent.click(screen.getByRole("button", { name: /^request changes$/i }));

    await screen.findByText(/can send you a revised proposal/i);
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
    const init = mockFetch.mock.calls[1]![1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ note: "7pm?", requestChanges: true });
  });

  it("retries decline (and never calls accept) when clicking Retry after a failed decline", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(500, { type: "about:blank", title: "Boom", status: 500, detail: "db timeout" })
      )
      .mockResolvedValueOnce(json(200, { data: { status: "DECLINED" } }))
      .mockResolvedValueOnce(
        json(200, { data: { ...proposal, status: "DECLINED", floorPlan: null, tables: [] } })
      );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    fireEvent.change(screen.getByLabelText(/note for the venue/i), {
      target: { value: "Retry me" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: /yes, decline proposal/i,
      })
    );

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await screen.findByText(/this proposal was declined/i);
    const paths = mockFetch.mock.calls.map(
      ([u]) => new URL(String(u), "http://localhost").pathname
    );
    expect(paths.some((p) => p.endsWith("/accept"))).toBe(false);
    expect(paths.filter((p) => p.endsWith("/decline"))).toHaveLength(2);
  });

  it("reloads into the accepted summary when decline returns 409 (already accepted)", async () => {
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(409, {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "already accepted",
        })
      )
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: /yes, decline proposal/i,
      })
    );

    expect(await screen.findByText(/this proposal has been accepted/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /decline/i })).toBeNull();
  });

  it("shows a post-acceptance confirmation summary with venue, date, time, seats, and deposit paid", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    const description = await screen.findByText(/this proposal has been accepted/i);
    const statusBox = description.closest('[role="status"]');
    expect(statusBox).toHaveTextContent("The Oak Table");
    expect(statusBox).toHaveTextContent(/Friday, January 15, 2027/);
    expect(statusBox).toHaveTextContent(/6:00 PM/);
    expect(statusBox).toHaveTextContent(/16 seats/);
    expect(statusBox).toHaveTextContent(/\$500\.00/);
  });

  it("wraps the proposal in VenueThemeScope when the venue has a theme (#12872)", async () => {
    mockFetch.mockResolvedValueOnce(
      json(200, {
        data: {
          ...proposal,
          venue: {
            ...proposal.venue,
            theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
          },
        },
      })
    );
    renderPage();

    await screen.findByRole("heading", { level: 1, name: /The Oak Table/ });
    await waitFor(() => {
      const main = screen.getByRole("main");
      expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
        "#7a1f3d"
      );
    });
  });

  it("renders PaymentElement with resolved appearance and confirms via confirmPayment when deposit is required (#12870)", async () => {
    mockConfirmPayment.mockResolvedValueOnce({ paymentIntent: { id: "pi_prop_1" } });
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(200, {
          data: {
            status: "PAYMENT_REQUIRED",
            clientSecret: "pi_prop_secret",
            amountCents: 50000,
            currency: "usd",
          },
        })
      )
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));

    await screen.findByTestId("payment-element");
    expect(capturedProposalElementsOptions.current).toMatchObject({
      clientSecret: "pi_prop_secret",
      // Not Stripe's default, which follows the browser instead of the page (#14800).
      locale: "en",
    });
    expect(JSON.stringify(capturedProposalElementsOptions.current)).not.toContain("var(");

    fireEvent.click(screen.getByRole("button", { name: /pay \$500\.00 deposit/i }));

    await screen.findByText(/this proposal has been accepted/i);
    expect(mockConfirmPayment).toHaveBeenCalledWith({
      elements: mockStripeElements,
      redirect: "if_required",
    });
  });

  it("never tells a guest who has just paid that the proposal expired; it waits for the acceptance", async () => {
    mockConfirmPayment.mockResolvedValueOnce({ paymentIntent: { id: "pi_prop_1" } });
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockResolvedValueOnce(
        json(200, {
          data: {
            status: "PAYMENT_REQUIRED",
            clientSecret: "pi_prop_secret",
            amountCents: 50000,
            currency: "usd",
          },
        })
      )
      // The event began between the payment and the webhook.
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "EXPIRED" } }))
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));
    await screen.findByTestId("payment-element");
    fireEvent.click(screen.getByRole("button", { name: /pay \$500\.00 deposit/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/confirming/i)).toBeInTheDocument();
    expect(screen.queryByText(/expired/i)).not.toBeInTheDocument();
    await screen.findByText(/this proposal has been accepted/i, undefined, { timeout: 4000 });
  });

  it("says why the card was refused (#15474)", async () => {
    mockConfirmPayment.mockResolvedValueOnce({
      error: { type: "card_error", message: "Your card was declined." },
    });
    mockFetch.mockResolvedValueOnce(json(200, { data: proposal })).mockResolvedValueOnce(
      json(200, {
        data: {
          status: "PAYMENT_REQUIRED",
          clientSecret: "pi_prop_secret",
          amountCents: 50000,
          currency: "usd",
        },
      })
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));
    await screen.findByTestId("payment-element");
    fireEvent.click(screen.getByRole("button", { name: /pay \$500\.00 deposit/i }));

    expect(await screen.findByText("Your card was declined.")).toBeInTheDocument();
    expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
  });

  it("recovers busy state and surfaces error if stripe.confirmPayment rejects unexpectedly (#12870)", async () => {
    mockConfirmPayment.mockRejectedValueOnce(new Error("Stripe iframe disconnected"));
    mockFetch.mockResolvedValueOnce(json(200, { data: proposal })).mockResolvedValueOnce(
      json(200, {
        data: {
          status: "PAYMENT_REQUIRED",
          clientSecret: "pi_prop_secret_err",
          amountCents: 50000,
          currency: "usd",
        },
      })
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^accept & pay/i }));
    await screen.findByTestId("payment-element");

    const payBtn = screen.getByRole("button", { name: /pay \$500\.00 deposit/i });
    fireEvent.click(payBtn);

    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: /pay \$500\.00 deposit/i })).not.toBeDisabled();
  });

  it("ignores synchronous double-taps on proposal accept and Stripe confirmPayment and allows retry after failure", async () => {
    let resolveAccept!: (value: Response) => void;
    const acceptDeferred = new Promise<Response>((resolve) => {
      resolveAccept = resolve;
    });
    let rejectPay!: (reason?: unknown) => void;
    const payDeferred = new Promise<never>((_, reject) => {
      rejectPay = reject;
    });
    mockConfirmPayment
      .mockImplementationOnce(() => payDeferred)
      .mockResolvedValueOnce({ paymentIntent: { id: "pi_prop_dup" } });
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockImplementationOnce(() => acceptDeferred)
      .mockResolvedValueOnce(json(200, { data: { ...proposal, status: "ACCEPTED" } }));
    renderPage();

    const acceptBtn = await screen.findByRole("button", { name: /^accept & pay/i });
    act(() => {
      acceptBtn.click();
      acceptBtn.click();
    });

    await waitFor(() => {
      const acceptPosts = mockFetch.mock.calls.filter(([u]) =>
        new URL(String(u), "http://localhost").pathname.endsWith("/accept")
      );
      expect(acceptPosts.length).toBeGreaterThanOrEqual(1);
    });
    const acceptPosts = mockFetch.mock.calls.filter(([u]) =>
      new URL(String(u), "http://localhost").pathname.endsWith("/accept")
    );
    expect(acceptPosts).toHaveLength(1);

    resolveAccept(
      json(200, {
        data: {
          status: "PAYMENT_REQUIRED",
          clientSecret: "pi_prop_secret_dup",
          amountCents: 50000,
          currency: "usd",
        },
      })
    );
    await screen.findByTestId("payment-element");

    const payBtn = screen.getByRole("button", { name: /pay \$500\.00 deposit/i });
    act(() => {
      payBtn.click();
      payBtn.click();
    });

    expect(mockConfirmPayment).toHaveBeenCalledTimes(1);

    rejectPay(new Error("Stripe timeout"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: /pay \$500\.00 deposit/i }));
    await waitFor(() => expect(mockConfirmPayment).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-taps on proposal decline and allows retry after failure", async () => {
    let resolveDecline!: (value: Response) => void;
    const declineDeferred = new Promise<Response>((resolve) => {
      resolveDecline = resolve;
    });
    mockFetch
      .mockResolvedValueOnce(json(200, { data: proposal }))
      .mockImplementationOnce(() => declineDeferred)
      .mockResolvedValueOnce(json(200, { data: { status: "DECLINED" } }))
      .mockResolvedValueOnce(
        json(200, { data: { ...proposal, status: "DECLINED", floorPlan: null, tables: [] } })
      );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /request changes or decline/i }));
    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));
    const confirmBtn = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: /yes, decline proposal/i,
    });
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    await waitFor(() => {
      const declinePosts = mockFetch.mock.calls.filter(([u]) =>
        new URL(String(u), "http://localhost").pathname.endsWith("/decline")
      );
      expect(declinePosts.length).toBeGreaterThanOrEqual(1);
    });
    const declinePosts = mockFetch.mock.calls.filter(([u]) =>
      new URL(String(u), "http://localhost").pathname.endsWith("/decline")
    );
    expect(declinePosts).toHaveLength(1);

    resolveDecline(
      json(500, { type: "about:blank", title: "Boom", status: 500, detail: "db timeout" })
    );
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: /^decline proposal$/i }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: /yes, decline proposal/i,
      })
    );
    await screen.findByText(/this proposal was declined/i);
  });

  it("draws only the tables that stand on the floor plan shown (#14852)", async () => {
    mockFetch.mockImplementation(async () =>
      json(200, {
        data: {
          ...proposal,
          tables: [
            proposal.tables[0],
            { id: "t9", name: "Patio 9", capacity: 8, floorPlanId: "fp2", shapeMetadata: null },
          ],
        },
      })
    );
    renderPage();
    expect((await screen.findByTestId("canvas")).textContent).toBe("T1");
  });
});
