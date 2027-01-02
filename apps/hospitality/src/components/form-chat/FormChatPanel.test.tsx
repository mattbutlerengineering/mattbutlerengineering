import { useMemo, useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEscapeKey } from "@mattbutlerengineering/rialto/hooks";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import { FormChatPanel, formChatWelcomeKeys } from "./FormChatPanel.js";
import { FormChatToggle } from "./FormChatToggle.js";
import { useFormChat } from "./useFormChat.js";
import type { FormChatAdapter } from "./form-chat-adapter.js";

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

const venue = vi.hoisted(() => ({
  selectedVenue: null as { ianaTimezone: string; currencyCode: string } | null,
}));
vi.mock("../../contexts/venue-context-object.js", () => ({ useOptionalVenue: () => venue }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const TABLES = [{ id: "t1", name: "Window 1", capacity: 6 }];
const onFormEscape = vi.fn();

function linesOf(...lines: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    for (const line of lines) yield line;
  })();
}

/** A form whose draft is flat state; the adapter accepts any patch and commits it into that state. */
function Host({
  venueId = "venue-1",
  form = "newReservation",
  tables = TABLES,
}: {
  tables?: typeof TABLES;
  venueId?: string | null;
  form?: FormChatAdapter["form"];
}) {
  const [draft, setDraft] = useState<Record<string, string>>({
    partySize: "2",
    date: "2026-12-04",
  });
  const adapter = useMemo<FormChatAdapter>(
    () => ({
      form,
      draftOf: () => draft,
      validate: async (patch) => ({ kind: "applied", data: patch.data }),
      commit: (data) => setDraft((d) => ({ ...d, ...data })),
    }),
    [draft, form]
  );
  const chat = useFormChat(adapter, venueId);
  useEscapeKey(onFormEscape, true);
  return (
    <div>
      <input
        aria-label="Party"
        value={draft.partySize}
        onChange={(e) => setDraft((d) => ({ ...d, partySize: e.target.value }))}
      />
      <FormChatToggle chat={chat} />
      <FormChatPanel chat={chat} adapter={adapter} venueId={venueId ?? ""} tables={tables} />
    </div>
  );
}

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const input = () => screen.getByRole("textbox", { name: "Chat input" });

async function send(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON).toHaveBeenCalled());
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  venue.selectedVenue = { ianaTimezone: "America/Los_Angeles", currencyCode: "USD" };
  streamNDJSON.mockImplementation(() => linesOf({ type: "text", content: "ok" }));
});

describe("Fill with chat toggle", () => {
  it("is not rendered when signed out or with no venue", () => {
    auth.isAuthenticated = false;
    const { unmount } = render(<Host />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
    unmount();
    auth.isAuthenticated = true;
    render(<Host venueId={null} />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });

  it("shows its on state, moves focus to the chat input on open and back to the button on close", () => {
    render(<Host />);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(input()).toHaveFocus();
    fireEvent.click(toggle());
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    expect(toggle()).toHaveFocus();
  });

  it("closes only the chat on the first Escape in the input, and the form on the second", () => {
    render(<Host />);
    fireEvent.click(toggle());
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    expect(onFormEscape).not.toHaveBeenCalled();
    expect(toggle()).toHaveFocus();
    fireEvent.keyDown(toggle(), { key: "Escape" });
    expect(onFormEscape).toHaveBeenCalledTimes(1);
  });
});

describe("FormChatPanel", () => {
  it("words a refused tool without its name (#11444)", async () => {
    streamNDJSON.mockImplementation(() =>
      linesOf({ type: "permission_denied", toolName: "cancel_reservation", reason: "no" })
    );
    render(<Host />);
    fireEvent.click(toggle());
    await send("cancel it");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toMatch(/cancel.reservation/i);
  });

  it("sends the form's draft as it is at send time, hand edits included", async () => {
    render(<Host />);
    fireEvent.click(toggle());
    // A hand edit made after the chat mounted.
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "7" } });
    await send("make it 8 pm");
    const body = streamNDJSON.mock.calls[0]![0].body as Record<string, unknown>;
    expect(body.draft).toEqual({ partySize: "7", date: "2026-12-04" });
    expect(body).toMatchObject({
      form: "newReservation",
      venueId: "venue-1",
      date: "2026-12-04",
      tables: TABLES,
    });
    expect(streamNDJSON.mock.calls[0]![0].headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("cuts a long join name to the 80 characters the agent accepts (#15279)", async () => {
    render(<Host tables={[{ id: "join-1", name: "j".repeat(100), capacity: 8 }]} />);
    fireEvent.click(toggle());
    await send("seat them");
    const body = streamNDJSON.mock.calls[0]![0].body as { tables: { name: string }[] };
    expect(body.tables[0]!.name).toBe("j".repeat(80));
  });

  it("sends a note whole, since what the chat writes replaces it (#14611)", async () => {
    render(<Host />);
    fireEvent.click(toggle());
    const note = "n".repeat(500);
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: note } });
    await send("add that it is a birthday");
    const body = streamNDJSON.mock.calls[0]![0].body as { draft: Record<string, string> };
    expect(body.draft.partySize).toBe(note);
  });

  it("sends the selected venue's time zone without the form passing it (#11386)", async () => {
    render(<Host />);
    fireEvent.click(toggle());
    await send("friday at 7");
    expect(streamNDJSON.mock.calls[0]![0].body).toMatchObject({
      timeZone: "America/Los_Angeles",
    });
  });

  it("leaves the time zone out while no venue is selected, which the server would refuse empty", async () => {
    venue.selectedVenue = null;
    render(<Host />);
    fireEvent.click(toggle());
    await send("friday at 7");
    expect(streamNDJSON.mock.calls[0]![0].body).not.toHaveProperty("timeZone");
  });

  it("offers one example line for the form", () => {
    render(<Host />);
    fireEvent.click(toggle());
    expect(screen.getByRole("button", { name: /6 for the Garcias Friday at 7/ })).toBeVisible();
  });

  it("applies a patch to the form and summarises it with a working Review", async () => {
    streamNDJSON.mockImplementation(() =>
      linesOf({
        type: "form_patch",
        patch: { form: "newReservation", data: { partySize: "6", startTime: "19:00" } },
      })
    );
    render(<Host />);
    fireEvent.click(toggle());
    await send("6 at 7");
    expect(await screen.findByText("Filled 2 fields")).toBeVisible();
    expect(screen.getByLabelText("Party")).toHaveValue("6");
    expect(
      screen.getByRole("button", { name: "Review the fields filled from chat" })
    ).toBeVisible();
  });

  it("carries the stable test ids the e2e specs use: toggle, region and filled summary", async () => {
    streamNDJSON.mockImplementation(() =>
      linesOf({ type: "form_patch", patch: { form: "newReservation", data: { partySize: "6" } } })
    );
    render(<Host />);
    expect(screen.queryByTestId("form-chat-region")).toBeNull();
    expect(screen.getByTestId("form-chat-toggle")).toBe(toggle());
    fireEvent.click(toggle());
    expect(screen.getByTestId("form-chat-region")).toContainElement(input());
    expect(screen.queryByTestId("form-chat-summary")).toBeNull();
    await send("6 please");
    expect(await screen.findByTestId("form-chat-summary")).toHaveTextContent("Filled 1 field");
  });

  it("shows a plain-language error with Try again on stream failure and keeps the toggle enabled (#12942)", async () => {
    streamNDJSON.mockImplementationOnce(() =>
      (async function* () {
        yield* [];
        throw new Error("503");
      })()
    );
    render(<Host />);
    fireEvent.click(toggle());
    await send("hello");
    expect(await screen.findByText(/Chat could not connect/)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    expect(toggle()).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "4" } });
    expect(screen.getByLabelText("Party")).toHaveValue("4");

    // Clicking Try again restores the chat panel so staff can retry.
    const tryAgain = screen.getByRole("button", { name: /try again/i });
    fireEvent.click(tryAgain);
    expect(input()).toBeVisible();
    await send("6 at 7");
    expect(streamNDJSON).toHaveBeenCalledTimes(2);
  });

  it("steps aside for the day on a ceiling line with toggle disabled and no retry button", async () => {
    streamNDJSON.mockImplementation(() => linesOf({ type: "form_ceiling", fallback: "form" }));
    render(<Host />);
    fireEvent.click(toggle());
    await send("hello");
    expect(await screen.findByText(/Chat is paused for today/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(toggle()).toBeDisabled();
    expect(toggle()).toHaveAccessibleName(/unavailable: chat is paused for today/);
  });

  it("enables voice dictation when SpeechRecognition is supported and hides it otherwise (#12942)", () => {
    const globalWithSpeech = globalThis as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    const originalSpeech = globalWithSpeech.SpeechRecognition;
    const originalWebkit = globalWithSpeech.webkitSpeechRecognition;
    try {
      delete globalWithSpeech.SpeechRecognition;
      delete globalWithSpeech.webkitSpeechRecognition;
      const { unmount } = render(<Host />);
      fireEvent.click(toggle());
      expect(screen.queryByRole("button", { name: /voice|dictat|speak/i })).toBeNull();
      unmount();

      class FakeSpeechRecognition {
        continuous = false;
        interimResults = false;
        onresult = null;
        onerror = null;
        onend = null;
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
      }
      globalWithSpeech.SpeechRecognition = FakeSpeechRecognition;
      render(<Host />);
      fireEvent.click(toggle());
      expect(screen.getByRole("button", { name: /voice|dictat|speak/i })).toBeVisible();
    } finally {
      globalWithSpeech.SpeechRecognition = originalSpeech;
      globalWithSpeech.webkitSpeechRecognition = originalWebkit;
    }
  });

  it("renders the matching chat sticker in the toggle and panel without changing accessible names (#13630)", () => {
    render(<Host />);
    const toggleBtn = toggle();
    const toggleIcon = toggleBtn.querySelector('svg[data-resource="chat"]');
    expect(toggleIcon).not.toBeNull();
    expect(toggleIcon?.getAttribute("aria-hidden")).toBe("true");
    expect(toggleIcon?.getAttribute("width")).toBe("20");

    fireEvent.click(toggleBtn);
    const region = screen.getByTestId("form-chat-region");
    const icons = region.querySelectorAll('svg[data-resource="chat"]');
    // One title, so one sticker (#15810).
    expect(icons).toHaveLength(1);
    for (const icon of icons) {
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("shows form-specific welcome copy and updates when the form changes (#13674)", () => {
    const { rerender } = render(<Host form="newReservation" />);
    fireEvent.click(toggle());
    expect(screen.getByText("Need help with this reservation?")).toBeVisible();
    expect(screen.getByText("Tell me the guest, party size, date, and time.")).toBeVisible();

    rerender(<Host form="editReservation" />);
    expect(screen.queryByText("Tell me the guest, party size, date, and time.")).toBeNull();
    expect(screen.getByText("Need help with this reservation?")).toBeVisible();
    expect(screen.getByText("Tell me which details you'd like to change.")).toBeVisible();

    rerender(<Host form="guest" />);
    expect(screen.queryByText("Need help with this reservation?")).toBeNull();
    expect(screen.getByText("Updating this guest profile?")).toBeVisible();
  });

  it("keeps existing conversation intact when the form context changes (#13674)", async () => {
    const { rerender } = render(<Host form="newReservation" />);
    fireEvent.click(toggle());
    await send("6 for the Garcias Friday at 7");
    expect(await screen.findByText("ok")).toBeVisible();

    rerender(<Host form="editReservation" />);
    expect(screen.getByText("6 for the Garcias Friday at 7")).toBeVisible();
    expect(screen.getByText("ok")).toBeVisible();
    expect(screen.queryByText("Need help with this reservation?")).toBeNull();
  });

  it("falls back to the generic form-fill welcome when form context is missing or unknown", () => {
    expect(formChatWelcomeKeys(undefined)).toEqual({
      title: "formChat.welcome.default.title",
      description: "formChat.welcome.default.description",
    });
    expect(formChatWelcomeKeys("unknownForm")).toEqual({
      title: "formChat.welcome.default.title",
      description: "formChat.welcome.default.description",
    });
  });
});
