import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { axe } from "vitest-axe";
import enUS from "../i18n/catalogs/en-US.json";
import esMX from "../i18n/catalogs/es-MX.json";
import frCA from "../i18n/catalogs/fr-CA.json";
import { WIDGET_LOCALE_STORAGE_KEY } from "../components/booking-widget/WidgetLocaleScope.js";
import { PublicFeedbackPage } from "./PublicFeedbackPage.js";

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

function renderPage(initialEntry = "/feedback/res1.exp.sig") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/feedback/:token" element={<PublicFeedbackPage />} />
          <Route path="/feedback" element={<PublicFeedbackPage />} />
          <Route path="/book/:venueSlug" element={<div>Booking Page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...collectLeafKeys(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

function getAtPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((curr, part) => {
    if (curr && typeof curr === "object") {
      return (curr as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  window.localStorage.clear();
});

describe("PublicFeedbackPage", () => {
  it("loads venue context from GET /public/v1/feedback/:token without Authorization header", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    renderPage();

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );
    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string, "http://localhost").pathname).toBe(
      "/public/v1/feedback/res1.exp.sig"
    );
    expect((options?.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
    expect(screen.getByText(/December 20, 2026/)).toBeDefined();
    expect(document.title).toContain("The Oak Table");
  });

  it("shows a level-1 heading and SkeletonGroup status region while loading", () => {
    mockFetch.mockReturnValueOnce(new Promise(() => {}));
    renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Loading feedback form..." })
    ).toBeDefined();
    expect(screen.getByRole("status")).toBeDefined();
  });

  it.each([4, 5])(
    "submits rating %i with tags and comment and shows Book again link + Regulars Club prompt",
    async (rating) => {
      mockFetch.mockResolvedValueOnce(json(200, { data: context }));
      renderPage();

      await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

      fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${rating} star`) }));
      fireEvent.click(screen.getByRole("button", { name: "Food" }));
      fireEvent.click(screen.getByRole("button", { name: "Service" }));
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Loved the warm service!" },
      });

      mockFetch.mockResolvedValueOnce(json(201, { data: { submitted: true } }));
      fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

      await waitFor(() => expect(screen.getByTestId("feedback-thank-you-promoter")).toBeDefined());

      const [url, options] = mockFetch.mock.calls[1]!;
      expect(new URL(url as string, "http://localhost").pathname).toBe(
        "/public/v1/feedback/res1.exp.sig"
      );
      expect(options?.method).toBe("POST");
      expect(JSON.parse(options?.body as string)).toEqual({
        rating,
        tags: ["food", "service"],
        comment: "Loved the warm service!",
      });

      const bookAgain = screen.getByRole("link", { name: "Book again at The Oak Table" });
      expect(bookAgain.getAttribute("href")).toBe("/book/the-oak-table?source=post_visit");
      expect(bookAgain.textContent).toBe("Book again");
      expect(screen.getByTestId("regulars-club-prompt")).toBeDefined();
    }
  );

  it.each([1, 2, 3])(
    "submits rating %i and confirms the note went privately to the venue manager",
    async (rating) => {
      mockFetch.mockResolvedValueOnce(json(200, { data: context }));
      renderPage();

      await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

      fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${rating} star`) }));
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Main course arrived cold." },
      });

      mockFetch.mockResolvedValueOnce(json(201, { data: { submitted: true } }));
      fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

      await waitFor(() => expect(screen.getByTestId("feedback-thank-you-private")).toBeDefined());
      expect(screen.getByText(/sent privately to the venue manager/i)).toBeDefined();
      expect(screen.queryByTestId("regulars-club-prompt")).toBeNull();
      expect(screen.queryByRole("link", { name: /Book again/i })).toBeNull();
    }
  );

  it("validates that a rating is selected before submitting", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    renderPage();

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toMatch(/select a rating/i);
  });

  it("validates comment length against GUEST_FEEDBACK_COMMENT_MAX", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    renderPage();

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());

    fireEvent.click(screen.getByRole("radio", { name: /^5 stars/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "a".repeat(2001) } });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toMatch(/2000/);
  });

  it("ignores synchronous double-tap while submitting", async () => {
    const resolvers: Array<(value: Response) => void> = [];
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    mockFetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderPage();

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    fireEvent.click(screen.getByRole("radio", { name: /^5 stars/ }));

    const submit = screen.getByRole("button", { name: "Send feedback" });
    act(() => {
      submit.click();
      submit.click();
    });

    await waitFor(() => expect(mockFetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    await Promise.resolve();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolvers[0]!(json(201, { data: { submitted: true } }));
    });
    await waitFor(() => expect(screen.getByTestId("feedback-thank-you-promoter")).toBeDefined());
  });

  it("renders already-submitted thank-you state when GET returns submitted: true", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: { ...context, submitted: true } }));
    renderPage();

    await waitFor(() => expect(screen.getByTestId("feedback-already-submitted")).toBeDefined());
    expect(screen.queryByRole("radiogroup")).toBeNull();
    const bookAgain = screen.getByRole("link", { name: "Book again at The Oak Table" });
    expect(bookAgain.getAttribute("href")).toBe("/book/the-oak-table?source=post_visit");
  });

  it("transitions to already-submitted state on POST 409", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    renderPage();

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    fireEvent.click(screen.getByRole("radio", { name: /^4 stars/ }));
    mockFetch.mockResolvedValueOnce(
      json(409, {
        type: "about:blank",
        title: "Already Submitted",
        status: 409,
        detail: "Feedback was already submitted for this visit.",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await waitFor(() => expect(screen.getByTestId("feedback-already-submitted")).toBeDefined());
  });

  it("renders expired recovery state on 401 Link Expired", async () => {
    mockFetch.mockResolvedValueOnce(
      json(401, {
        type: "about:blank",
        title: "Link Expired",
        status: 401,
        detail: "This feedback link has expired.",
      })
    );
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "This feedback link has expired" })
      ).toBeDefined()
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("renders invalid recovery state on 401 Invalid Token and 404", async () => {
    mockFetch.mockResolvedValueOnce(
      json(401, {
        type: "about:blank",
        title: "Invalid Token",
        status: 401,
        detail: "Invalid or malformed feedback link.",
      })
    );
    const { unmount } = renderPage();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Feedback link not found" })
      ).toBeDefined()
    );
    unmount();

    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404 })
    );
    renderPage("/feedback/missing.tok");
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Feedback link not found" })
      ).toBeDefined()
    );
  });

  it("renders invalid recovery state without fetching when token is missing", () => {
    renderPage("/feedback");

    expect(mockFetch).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { level: 1, name: "Feedback link not found" })
    ).toBeDefined();
  });

  it.each([408, 429])(
    "renders busy ErrorPage on HTTP %i",
    async (code) => {
      mockFetch.mockImplementation(async () =>
        json(code, { type: "about:blank", title: "Busy", status: code })
      );
      renderPage();

      await screen.findByRole("heading", { name: "We're slammed right now." }, { timeout: 15_000 });
      expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
    },
    20_000
  );

  it("renders retryable error state on 500 and recovers on Retry", async () => {
    mockFetch.mockResolvedValueOnce(
      json(500, { type: "about:blank", title: "Server Error", status: 500 })
    );
    renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeDefined());

    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "The Oak Table" })).toBeDefined()
    );
  });

  it("supports keyboard navigation with arrows, Home, and End across rating radios", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    renderPage();

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(5);
    expect(radios[0]!.getAttribute("tabindex")).toBe("0");

    radios[0]!.focus();
    fireEvent.keyDown(radios[0]!, { key: "ArrowRight" });
    expect(radios[1]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1]!.getAttribute("tabindex")).toBe("0");
    expect(radios[0]!.getAttribute("tabindex")).toBe("-1");

    fireEvent.keyDown(radios[1]!, { key: "End" });
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[4]);

    fireEvent.keyDown(radios[4]!, { key: "ArrowRight" });
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[0]);

    fireEvent.keyDown(radios[0]!, { key: "ArrowLeft" });
    expect(radios[4]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[4]);

    fireEvent.keyDown(radios[4]!, { key: "Home" });
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[0]);

    const foodTag = screen.getByRole("button", { name: "Food" });
    expect(foodTag.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(foodTag);
    expect(foodTag.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(foodTag);
    expect(foodTag.getAttribute("aria-pressed")).toBe("false");
  });

  it("resets form state when token changes", async () => {
    function NavHelper() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate("/feedback/tok-2")}>
          Switch token
        </button>
      );
    }

    mockFetch.mockImplementation(async () => json(200, { data: context }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/feedback/tok-1"]}>
          <NavHelper />
          <Routes>
            <Route path="/feedback/:token" element={<PublicFeedbackPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    fireEvent.click(screen.getByRole("radio", { name: /^5 stars/ }));
    fireEvent.click(screen.getByRole("button", { name: "Food" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Great!" } });

    fireEvent.click(screen.getByRole("button", { name: "Switch token" }));

    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(""));
    expect(screen.getByRole("radio", { name: /^5 stars/ }).getAttribute("aria-checked")).toBe(
      "false"
    );
    expect(screen.getByRole("button", { name: "Food" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("passes axe accessibility checks on form, promoter, recovery, and error states", async () => {
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    const { container, unmount } = renderPage();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    expect((await axe(container)).violations).toEqual([]);

    fireEvent.click(screen.getByRole("radio", { name: /^5 stars/ }));
    mockFetch.mockResolvedValueOnce(json(201, { data: { submitted: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(screen.getByTestId("feedback-thank-you-promoter")).toBeDefined());
    expect((await axe(container)).violations).toEqual([]);
    unmount();

    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    const recovery = renderPage("/feedback/res2.exp.sig");
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeDefined());
    fireEvent.click(screen.getByRole("radio", { name: /^2 stars/ }));
    mockFetch.mockResolvedValueOnce(json(201, { data: { submitted: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(screen.getByTestId("feedback-thank-you-private")).toBeDefined());
    expect((await axe(recovery.container)).violations).toEqual([]);
    recovery.unmount();

    mockFetch.mockResolvedValueOnce(
      json(404, { type: "about:blank", title: "Not Found", status: 404 })
    );
    const errView = renderPage("/feedback/bad.tok");
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Feedback link not found" })
      ).toBeDefined()
    );
    expect((await axe(errView.container)).violations).toEqual([]);
  });

  it("provides full es-MX and fr-CA catalog coverage and renders translated copy", async () => {
    const enKeys = collectLeafKeys(enUS.publicFeedback as Record<string, unknown>);
    expect(enKeys.length).toBeGreaterThan(20);
    for (const [locale, catalog] of [
      ["es-MX", esMX],
      ["fr-CA", frCA],
    ] as const) {
      expect(catalog.alertTitle.feedbackNotSent).toBeTruthy();
      for (const key of enKeys) {
        const value = getAtPath(catalog.publicFeedback as Record<string, unknown>, key);
        expect(typeof value, `${locale} publicFeedback.${key}`).toBe("string");
        expect((value as string).trim().length, `${locale} publicFeedback.${key}`).toBeGreaterThan(
          0
        );
      }
    }

    window.localStorage.setItem(WIDGET_LOCALE_STORAGE_KEY, "es-MX");
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    const esView = renderPage("/feedback/es.tok");
    await waitFor(() => expect(screen.getByText("¿Qué tal tu visita?")).toBeDefined());
    expect(screen.getByRole("button", { name: "Enviar opinión" })).toBeDefined();
    expect(esView.container.textContent).not.toContain("publicFeedback.");
    esView.unmount();

    window.localStorage.setItem(WIDGET_LOCALE_STORAGE_KEY, "fr-CA");
    mockFetch.mockResolvedValueOnce(json(200, { data: context }));
    const frView = renderPage("/feedback/fr.tok");
    await waitFor(() =>
      expect(screen.getByText("Comment s'est passée votre visite?")).toBeDefined()
    );
    expect(screen.getByRole("button", { name: "Envoyer les commentaires" })).toBeDefined();
    expect(frView.container.textContent).not.toContain("publicFeedback.");
  });
});
