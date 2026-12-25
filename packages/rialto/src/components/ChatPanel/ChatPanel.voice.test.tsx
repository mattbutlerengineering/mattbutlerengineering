import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";

const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");

interface FakeResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  continuous = false;
  interimResults = false;
  onresult: ((event: FakeResultEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn(() => this.onend?.());
  constructor() {
    FakeRecognition.instances.push(this);
  }
}

const heard = (transcript: string, isFinal = true): FakeResultEvent => ({
  resultIndex: 0,
  results: [Object.assign([{ transcript }], { isFinal })],
});

function renderPanel(props: { voiceInput?: boolean } = {}) {
  const user = userEvent.setup();
  const { unmount } = render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={async function* () {}}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      {...props}
    />
  );
  return { user, unmount };
}

const mic = () => screen.queryByRole("button", { name: /voice input/i });
const recognition = () => FakeRecognition.instances[0]!;

beforeEach(() => {
  FakeRecognition.instances = [];
  vi.stubGlobal("SpeechRecognition", FakeRecognition);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatPanel voice input (#12052)", () => {
  it("shows no microphone unless the host opts in", () => {
    renderPanel();
    expect(mic()).toBeNull();
  });

  it("shows no microphone where the browser cannot listen", () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    renderPanel({ voiceInput: true });
    expect(mic()).toBeNull();
  });

  it("uses the prefixed recognizer where only that exists", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    expect(recognition().start).toHaveBeenCalledOnce();
  });

  it("offers a toggle that starts listening and says so", async () => {
    const { user } = renderPanel({ voiceInput: true });
    expect(mic()).toHaveAttribute("aria-pressed", "false");
    await user.click(mic()!);
    expect(recognition().start).toHaveBeenCalledOnce();
    expect(recognition().continuous).toBe(true);
    expect(screen.getByRole("button", { name: /stop voice input/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByText(/listening/i)).toBeVisible();
  });

  it("is operable from the keyboard", async () => {
    const { user } = renderPanel({ voiceInput: true });
    mic()!.focus();
    await user.keyboard("{Enter}");
    expect(recognition().start).toHaveBeenCalledOnce();
  });

  it("puts what was heard into the composer for the person to review, and sends nothing", async () => {
    const stream = vi.fn(async function* () {});
    const user = userEvent.setup();
    render(
      <ChatPanel
        standalone
        voiceInput
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    await user.click(mic()!);
    act(() => recognition().onresult?.(heard("table for four")));
    const input = screen.getByRole("textbox", { name: /chat input/i });
    expect(input).toHaveValue("table for four");
    act(() => recognition().onresult?.(heard("at eight")));
    expect(input).toHaveValue("table for four at eight");
    expect(stream).not.toHaveBeenCalled();
  });

  it("waits for a phrase to settle before it lands in the composer, while previewing interim text", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    act(() => recognition().onresult?.(heard("table for", false)));
    expect(screen.getByRole("textbox", { name: /chat input/i })).toHaveValue("");
    expect(screen.getByTestId("voice-interim-transcript")).toHaveTextContent("table for");
    act(() => recognition().onresult?.(heard("table for four", true)));
    expect(screen.getByRole("textbox", { name: /chat input/i })).toHaveValue("table for four");
    expect(screen.queryByTestId("voice-interim-transcript")).toBeNull();
  });

  it("renders the active listening pulse dot only while listening", async () => {
    const { user } = renderPanel({ voiceInput: true });
    expect(mic()!.querySelector("span[aria-hidden='true']")).toBeNull();
    await user.click(mic()!);
    expect(
      screen
        .getByRole("button", { name: /stop voice input/i })
        .querySelector("span[aria-hidden='true']")
    ).not.toBeNull();
  });

  it("stops listening on a second press", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    await user.click(screen.getByRole("button", { name: /stop voice input/i }));
    expect(recognition().stop).toHaveBeenCalledOnce();
    expect(mic()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/listening/i)).toBeNull();
  });

  it("says when the microphone is blocked, and goes back to idle", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    act(() => recognition().onerror?.({ error: "not-allowed" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/microphone/i);
    expect(mic()).toHaveAttribute("aria-pressed", "false");
  });

  it("stops listening when the panel goes away", async () => {
    const { user, unmount } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    unmount();
    expect(recognition().abort).toHaveBeenCalledOnce();
  });

  it("has a touch target of 44px and no motion of its own (reduced-motion safe)", () => {
    expect(css).toMatch(/\.voiceButton \{[^}]*min-block-size: 2\.75rem/);
    expect(css).toMatch(/\.voiceButton \{[^}]*min-inline-size: 2\.75rem/);
    const rule = /\.voiceButton[^{]*\{[^}]*\}/g;
    for (const block of css.match(rule) ?? []) {
      expect(block).not.toMatch(/animation|@keyframes/);
    }
  });

  it("lets go of its handlers on unmount, so the browser's last events touch nothing", async () => {
    const { user, unmount } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    const heardBy = recognition();
    unmount();
    expect(heardBy.onresult).toBeNull();
    expect(heardBy.onerror).toBeNull();
    expect(heardBy.onend).toBeNull();
  });

  it("stops listening when the conversation is handed to a manager", async () => {
    const user = userEvent.setup();
    render(
      <ChatPanel
        standalone
        voiceInput
        onClose={() => {}}
        api="/api/gen/agent"
        stream={async function* () {}}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        onHandoff={() => Promise.resolve()}
        handoffDraft={{
          reason: "Guest wants a refund",
          summary: "Avery asked to cancel Friday.",
          suggestedNextStep: "Call Avery.",
          manager: "Sam",
          transcriptHref: "/chats/c1",
        }}
      />
    );
    await user.click(mic()!);
    await user.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await user.click(screen.getByRole("button", { name: "Hand off" }));
    expect(recognition().stop).toHaveBeenCalled();
    expect(mic()).toHaveAttribute("aria-pressed", "false");
  });

  it("goes quietly back to idle after a silence, with no alert", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    act(() => recognition().onerror?.({ error: "no-speech" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mic()).toHaveAttribute("aria-pressed", "false");
  });

  it("does not report its own abort as a failure", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    act(() => recognition().onerror?.({ error: "aborted" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mic()).toHaveAttribute("aria-pressed", "false");
  });

  it("still reports a real failure", async () => {
    const { user } = renderPanel({ voiceInput: true });
    await user.click(mic()!);
    act(() => recognition().onerror?.({ error: "network" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/voice input stopped/i);
  });

  it("resets listening and reports an error when recognition.start() throws synchronously", async () => {
    const startMock = vi.fn(() => {
      const err = new Error("blocked");
      err.name = "NotAllowedError";
      throw err;
    });
    const prev = (window as { SpeechRecognition?: unknown }).SpeechRecognition;
    class ThrowingRecognition extends FakeRecognition {
      override start = startMock;
    }
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = ThrowingRecognition;
    try {
      const { user } = renderPanel({ voiceInput: true });
      await user.click(mic()!);
      expect(startMock).toHaveBeenCalled();
      expect(mic()).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("alert")).toBeInTheDocument();
    } finally {
      (window as { SpeechRecognition?: unknown }).SpeechRecognition = prev;
    }
  });
});
