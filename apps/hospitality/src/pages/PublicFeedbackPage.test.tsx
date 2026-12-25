import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { axe } from "vitest-axe";
import { GUEST_FEEDBACK_COMMENT_MAX } from "@mbe/types";
import { PublicFeedbackPage } from "./PublicFeedbackPage.js";
import { localeRuntime } from "../i18n/runtime.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const context = {
  venueName: "The Oak Table",
  venueSlug: "the-oak-table",
  visitDate: "2026-12-20",
  submitted: false,
};

function mockFeedbackRequests(options: {
  feedback: Response | (() => Response | Promise<Response>);
  submit?: Response | (() => Response | Promise<Response>);
}) {
  mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
    if (url.pathname.startsWith("/public/v1/venues/") && url.pathname.endsWith("/config")) {
      return json(404, { type: "about:blank", title: "Not Found", status: 404 });
    }
    if (url.pathname.startsWith("/public/v1/feedback/")) {
      if ((init?.method ?? "GET") === "POST" && options.submit) {
        return typeof options.submit === "function" ? options.submit() : options.submit.clone();
      }
      return typeof options.feedback === "function" ? options.feedback() : options.feedback.clone();
    }
    return json(404, { type: "about:blank", title: "Not Found", status: 404 });
  });
}

function renderPage(initialEntry = "/feedback/res_1.exp.sig") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/feedback/:token" element={<PublicFeedbackPage />} />
          <Route path="/feedback" element={<PublicFeedbackPage />} />
          <Route path="/book/:venueSlug" element={<div data-testid="booking-target" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  await localeRuntime.i18n.changeLanguage("en-US");
});

afterEach(async () => {
  await localeRuntime.i18n.changeLanguage("en-US");
});

describe("PublicFeedbackPage", () => {
  it("loads feedback context from /public/v1/feedback/:token and formats the visit date", async () => {
    mockFeedbackRequests({ feedback: json(200, { data: context }) });
    const { container } = renderPage();

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );
    const feedbackCall = mockFetch.mock.calls.find(([url]) =>
      new URL(url as string, "http://localhost").pathname.startsWith("/public/v1/feedback/")
    );
    expect(new URL(feedbackCall![0] as string, "http://localhost").pathname).toBe(
      "/public/v1/feedback/res_1.exp.sig"
    );
    expect(screen.getByText(/Sunday, December 20, 2026/)).toBeDefined();
    expect(document.title).toContain("The Oak Table");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("submits rating 4-5 and shows Book again link (?source=post_visit) plus Regulars Club prompt", async () => {
    mockFeedbackRequests({
      feedback: json(200, { data: context }),
      submit: json(201, { data: { submitted: true } }),
    });
    const { container } = renderPage();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );

    fireEvent.click(screen.getByRole("radio", { name: "5 stars" }));
    fireEvent.click(screen.getByRole("button", { name: "Food" }));
    fireEvent.click(screen.getByRole("button", { name: "Service" }));
    fireEvent.change(screen.getByLabelText(/Note for the team/i), {
      target: { value: "Unforgettable dinner." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await waitFor(() => expect(screen.getByTestId("feedback-confirmation")).toBeDefined());
    const postCall = mockFetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(postCall![1].body as string)).toEqual({
      rating: 5,
      tags: ["food", "service"],
      comment: "Unforgettable dinner.",
    });

    const bookAgain = screen.getByRole("link", { name: "Book again" });
    expect(bookAgain.getAttribute("href")).toBe("/book/the-oak-table?source=post_visit");
    expect(screen.getByTestId("regulars-club-prompt")).toBeDefined();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("submits rating 1-3 and confirms private manager follow-up without Book again push", async () => {
    mockFeedbackRequests({
      feedback: json(200, { data: context }),
      submit: json(201, { data: { submitted: true } }),
    });
    const { container } = renderPage();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );

    fireEvent.click(screen.getByRole("radio", { name: "2 stars" }));
    fireEvent.click(screen.getByRole("button", { name: "Pacing" }));
    fireEvent.change(screen.getByLabelText(/Note for the team/i), {
      target: { value: "Long wait between courses." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await waitFor(() => expect(screen.getByText("Thank you for letting us know")).toBeDefined());
    expect(screen.getByText(/privately to the venue manager/i)).toBeDefined();
    expect(screen.queryByRole("link", { name: "Book again" })).toBeNull();
    expect(screen.queryByTestId("regulars-club-prompt")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("shows already-submitted thank-you state when GET returns submitted: true", async () => {
    mockFeedbackRequests({ feedback: json(200, { data: { ...context, submitted: true } }) });
    renderPage();

    await waitFor(() => expect(screen.getByText("Feedback already received")).toBeDefined());
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("link", { name: "Book again" }).getAttribute("href")).toBe(
      "/book/the-oak-table?source=post_visit"
    );
  });

  it("transitions cleanly to thank-you state when POST returns 409", async () => {
    mockFeedbackRequests({
      feedback: json(200, { data: context }),
      submit: json(409, {
        type: "about:blank",
        title: "Already Submitted",
        status: 409,
        detail: "Feedback was already submitted for this visit.",
      }),
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );

    fireEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await waitFor(() => expect(screen.getByText("Feedback already received")).toBeDefined());
  });

  it("renders recovery state for invalid or missing token without redirecting to login", async () => {
    mockFeedbackRequests({
      feedback: json(401, {
        type: "about:blank",
        title: "Invalid Token",
        status: 401,
        detail: "Invalid or malformed feedback link.",
      }),
    });
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Feedback link not found" })
      ).toBeDefined()
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("renders expired link recovery state on 401 Link Expired", async () => {
    mockFeedbackRequests({
      feedback: json(401, {
        type: "about:blank",
        title: "Link Expired",
        status: 401,
        detail: "This feedback link has expired.",
      }),
    });
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "This feedback link has expired" })
      ).toBeDefined()
    );
  });

  it("renders retryable error state on server error and reloads on Retry", async () => {
    let attempts = 0;
    mockFeedbackRequests({
      feedback: () => {
        attempts += 1;
        return attempts === 1
          ? json(500, { type: "about:blank", title: "Internal Server Error", status: 500 })
          : json(200, { data: context });
      },
    });
    renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );
  });

  it("renders busy error state on 429", async () => {
    mockFeedbackRequests({
      feedback: json(429, { type: "about:blank", title: "Too Many Requests", status: 429 }),
    });
    renderPage();

    await screen.findByRole("heading", { name: "We're slammed right now." }, { timeout: 15_000 });
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  }, 20_000);

  it("supports keyboard arrow/Home/End navigation across ratings and tag toggling", async () => {
    mockFeedbackRequests({ feedback: json(200, { data: context }) });
    renderPage();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

    const r1 = screen.getByRole("radio", { name: "1 star" });
    const r2 = screen.getByRole("radio", { name: "2 stars" });
    const r5 = screen.getByRole("radio", { name: "5 stars" });

    r1.focus();
    fireEvent.keyDown(r1, { key: "ArrowRight" });
    expect(r2.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(r2);

    fireEvent.keyDown(r2, { key: "End" });
    expect(r5.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(r5);

    fireEvent.keyDown(r5, { key: "Home" });
    expect(r1.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(r1);

    const foodTag = screen.getByRole("button", { name: "Food" });
    expect(foodTag.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(foodTag);
    expect(foodTag.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(foodTag);
    expect(foodTag.getAttribute("aria-pressed")).toBe("false");
  });

  it("validates rating selection and comment max length before posting", async () => {
    mockFeedbackRequests({ feedback: json(200, { data: context }) });
    renderPage();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Pick a rating from 1 to 5/i);
    expect(mockFetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("radio", { name: "5 stars" }));
    fireEvent.change(screen.getByLabelText(/Note for the team/i), {
      target: { value: "x".repeat(GUEST_FEEDBACK_COMMENT_MAX + 1) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(screen.getByRole("alert").textContent).toMatch(/2000/);
    expect(mockFetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("ignores synchronous double-tap while submitting", async () => {
    let resolveSubmit!: (value: Response) => void;
    mockFeedbackRequests({
      feedback: json(200, { data: context }),
      submit: () =>
        new Promise<Response>((resolve) => {
          resolveSubmit = resolve;
        }),
    });
    renderPage();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

    fireEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    const submitBtn = screen.getByRole("button", { name: "Send feedback" });
    act(() => {
      submitBtn.click();
      submitBtn.click();
    });

    await waitFor(() => {
      const posts = mockFetch.mock.calls.filter(([, init]) => init?.method === "POST");
      expect(posts).toHaveLength(1);
    });

    await act(async () => {
      resolveSubmit(json(201, { data: { submitted: true } }));
    });
    expect(await screen.findByTestId("feedback-confirmation")).toBeDefined();
  });

  it.each(["es-MX", "fr-CA"] as const)(
    "renders localized %s copy with no raw i18n keys",
    async (locale) => {
      await localeRuntime.i18n.changeLanguage(locale);
      mockFeedbackRequests({ feedback: json(200, { data: context }) });
      const { container } = renderPage();

      await waitFor(() =>
        expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
      );
      expect(container.textContent).not.toMatch(/publicFeedback\./);
      expect(container.textContent).not.toMatch(/alertTitle\./);
    }
  );
});
