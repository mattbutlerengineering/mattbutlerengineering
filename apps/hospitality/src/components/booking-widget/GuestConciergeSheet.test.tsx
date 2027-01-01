import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PublicGuestBotRequestSchema } from "@mbe/types";
import esMX from "../../i18n/catalogs/es-MX.json";
import { localeRuntime } from "../../i18n/runtime.js";
import { GuestConciergeSheet } from "./GuestConciergeSheet.js";

describe("GuestConciergeSheet (#12949)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts questions, renders citations + allergen disclaimer, and invokes onSelectSlotChip", async () => {
    const user = userEvent.setup();
    const onSelectSlotChip = vi.fn();
    const onClose = vi.fn();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          // The service ends the reply with the reminder; the box is the one place it shows (#14625).
          reply:
            "We have patio seating at 7:00 PM and Gluten-Free Rigatoni.\n\nPlease confirm any severe allergies or dietary requirements with your server.",
          slotChips: [
            {
              date: "2026-12-25",
              timeSlot: "2026-12-25T19:00:00",
              partySize: 4,
              sectionId: "sec-patio",
              sectionName: "Patio",
              label: "7:00 PM · Patio",
            },
          ],
          citations: [{ kind: "menu", title: "Dinner" }],
          allergenDisclaimer:
            "Please confirm any severe allergies or dietary requirements with your server.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={onClose}
        onSelectSlotChip={onSelectSlotChip}
        defaultDate="2026-12-25"
        defaultPartySize={4}
      />
    );

    await user.type(
      screen.getByPlaceholderText("Ask about tables or menu…"),
      "Patio for 4 and gluten-free?"
    );
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(
        screen.getByText("We have patio seating at 7:00 PM and Gluten-Free Rigatoni.")
      ).toBeInTheDocument();
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://api.example.com/public/venues/the-oak/bot",
      expect.objectContaining({ method: "POST" })
    );
    expect(
      screen.getByText(
        "Please confirm any severe allergies or dietary requirements with your server."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Dinner")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "7:00 PM · Patio · 4 guests" }));
    expect(onSelectSlotChip).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-12-25",
        partySize: 4,
        timeSlot: "2026-12-25T19:00:00",
        sectionId: "sec-patio",
      })
    );
  });

  it("keeps a long chat within what the server accepts (#14422)", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            // The cut at 1,000 characters falls inside an emoji.
            reply: `${"Our menu has a lot on it. ".repeat(60).slice(0, 999)}🍷`.padEnd(1200, "!"),
            slotChips: [],
            citations: [],
            allergenDisclaimer: null,
          }),
          { status: 200 }
        )
      )
    );
    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open
        onClose={vi.fn()}
      />
    );

    for (let i = 1; i <= 5; i++) {
      await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), `Question ${i}`);
      await user.click(screen.getByRole("button", { name: "Ask" }));
      await waitFor(() => expect(screen.getAllByText(/^Our menu has a lot/)).toHaveLength(i));
    }

    for (const [, init] of vi.mocked(globalThis.fetch).mock.calls) {
      const sent = PublicGuestBotRequestSchema.safeParse(JSON.parse(String(init?.body)));
      expect(sent.error?.issues).toBeUndefined();
      expect(sent.data?.messages[0]?.role).toBe("user");
      expect(sent.data?.messages.every((m) => !/[\uD800-\uDBFF]$/.test(m.content))).toBe(true);
      expect(sent.data?.messages.at(-1)?.content).toMatch(/^Question/);
    }
  });

  it("sends a large party's question in a shape the server accepts", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response("{}", { status: 500 }));
    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        defaultPartySize={25}
        open
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), "Private room?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    const [, init] = vi.mocked(globalThis.fetch).mock.calls[0]!;
    const sent = PublicGuestBotRequestSchema.safeParse(JSON.parse(String(init?.body)));
    expect(sent.error?.issues).toBeUndefined();
    expect(sent.data?.partySize).toBe(25);
  });

  it("shows an error alert when the bot request fails", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 500 }), { status: 500 })
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), "Any tables?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(screen.getByText("Couldn't answer now.")).toBeInTheDocument();
    });
  });

  it("renders no dialog when closed", () => {
    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open={false}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows an error alert on network failure", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl=""
        open
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), "Parking?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(screen.getByText("Couldn't answer now.")).toBeInTheDocument();
    });
  });

  it("guards blank submissions, sends expected body fields with maxLength=500, and caps history at 7 turns", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            reply: "Reply",
            slotChips: [],
            citations: [],
            allergenDisclaimer: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={vi.fn()}
        defaultDate="2026-12-25"
        defaultPartySize={4}
      />
    );

    const input = screen.getByPlaceholderText("Ask about tables or menu…");
    expect(input).toHaveAttribute("maxlength", "500");

    await user.type(input, "   ");
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    await user.clear(input);
    for (let i = 1; i <= 5; i++) {
      await user.type(input, `Q${i}`);
      await user.click(screen.getByRole("button", { name: "Ask" }));
      await waitFor(() => {
        expect(globalThis.fetch).toHaveBeenCalledTimes(i);
      });
    }

    const lastCall = vi.mocked(globalThis.fetch).mock.calls[4]!;
    const body = JSON.parse(String((lastCall[1] as RequestInit).body)) as {
      messages: Array<{ role: string; content: string }>;
      locale: string;
      date: string;
      partySize: number;
    };
    expect(body.date).toBe("2026-12-25");
    expect(body.partySize).toBe(4);
    expect(typeof body.locale).toBe("string");
    expect(body.messages).toHaveLength(7);
    expect(body.messages[body.messages.length - 1]).toEqual({ role: "user", content: "Q5" });
  });

  it.each([
    ["about:blank", esMX.guestBot.tooFast],
    ["urn:mbe:problem:gen-spend-ceiling-reached", esMX.guestBot.dailyLimit],
  ])("words a 429 of type %s in the guest's language (#14787)", async (type, copy) => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ type, status: 429, title: "x", detail: "Server English." }), {
        status: 429,
      })
    );
    await localeRuntime.changeLocale("es-MX");
    try {
      render(
        <GuestConciergeSheet
          venueSlug="the-oak"
          venueName="The Oak Table"
          apiBaseUrl="https://api.example.com"
          open
          onClose={vi.fn()}
        />
      );
      await user.type(screen.getByPlaceholderText(esMX.guestBot.placeholder), "¿Hay mesa?");
      await user.click(screen.getByRole("button", { name: esMX.guestBot.send }));
      expect(await screen.findByText(copy)).toBeInTheDocument();
      expect(screen.queryByText("Server English.")).not.toBeInTheDocument();
    } finally {
      await act(() => localeRuntime.changeLocale("en-US"));
    }
  });

  it("rolls back failed user turn, restores typed question, and says to wait", async () => {
    const user = userEvent.setup();
    vi.mocked(globalThis.fetch)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 429,
            title: "Too Many Requests",
            detail: "Please wait 10 seconds before asking again.",
          }),
          { status: 429, headers: { "Content-Type": "application/problem+json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: "Yes, we have 7:00 PM open.",
            slotChips: [],
            citations: [],
            allergenDisclaimer: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText("Ask about tables or menu…");
    await user.type(input, "Any tables tonight?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => {
      expect(screen.getByText("Wait a moment, then ask again.")).toBeInTheDocument();
    });
    expect(screen.queryByText("Any tables tonight?")).not.toBeInTheDocument();
    expect(input).toHaveValue("Any tables tonight?");

    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => {
      expect(screen.getByText("Yes, we have 7:00 PM open.")).toBeInTheDocument();
    });
    const retryBody = JSON.parse(
      String((vi.mocked(globalThis.fetch).mock.calls[1]![1] as RequestInit).body)
    ) as { messages: Array<{ role: string; content: string }> };
    expect(retryBody.messages).toEqual([{ role: "user", content: "Any tables tonight?" }]);
  });

  it("aborts an in-flight request when unmounted", async () => {
    const user = userEvent.setup();
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(globalThis.fetch).mockImplementationOnce((_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise(() => {});
    });

    const { unmount } = render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={vi.fn()}
      />
    );

    await user.type(screen.getByPlaceholderText("Ask about tables or menu…"), "Open late?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("ignores synchronous double-submit while a question is in flight", async () => {
    const user = userEvent.setup();
    const resolvers: Array<(value: Response) => void> = [];
    vi.mocked(globalThis.fetch).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        })
    );

    render(
      <GuestConciergeSheet
        venueSlug="the-oak"
        venueName="The Oak Table"
        apiBaseUrl="https://api.example.com"
        open
        onClose={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText("Ask about tables or menu…");
    await user.type(input, "Patio open?");
    const askButton = screen.getByRole("button", { name: "Ask" });
    act(() => {
      askButton.click();
      askButton.click();
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(
        new Response(
          JSON.stringify({
            reply: "Yes, patio is open.",
            slotChips: [],
            citations: [],
            allergenDisclaimer: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });

    expect(await screen.findByText("Yes, patio is open.")).toBeInTheDocument();

    await user.type(input, "Any bar seats?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    });
  });
});
