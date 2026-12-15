import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";

type Handler = ((e: unknown) => void) | null;

class FakeRecognition {
  static last: FakeRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = "";
  onresult: Handler = null;
  onerror: Handler = null;
  onend: Handler = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.({}));
  constructor() {
    FakeRecognition.last = this;
  }
}

function result(text: string) {
  return { resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] };
}

function renderPanel() {
  const onSend = vi.fn();
  const stream = vi.fn(async function* () {});
  render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
    />
  );
  return { user: userEvent.setup(), stream, onSend };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecognition.last = null;
});

describe("ChatPanel dictation (#12052)", () => {
  it("hides the mic when speech recognition is unsupported", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: /start dictation/i })).toBeNull();
  });

  it("toggles listening, announces it, and puts the transcript in the input without sending", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    const { user, stream } = renderPanel();
    const mic = screen.getByRole("button", { name: /start dictation/i });
    expect(mic).toHaveAttribute("aria-pressed", "false");
    await user.click(mic);
    expect(FakeRecognition.last?.start).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /stop dictation/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByText("Listening")).toBeInTheDocument();
    act(() => FakeRecognition.last?.onresult?.(result("table for four")));
    expect(screen.getByRole("textbox", { name: /chat input/i })).toHaveValue("table for four");
    expect(stream).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(FakeRecognition.last?.stop).toHaveBeenCalled();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  it("shows an actionable message when permission is denied", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const { user } = renderPanel();
    await user.click(screen.getByRole("button", { name: /start dictation/i }));
    act(() => FakeRecognition.last?.onerror?.({ error: "not-allowed" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/microphone/i);
  });

  it("shows a message for any other recognition error, so it never fails silently", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    const { user } = renderPanel();
    await user.click(screen.getByRole("button", { name: /start dictation/i }));
    act(() => FakeRecognition.last?.onerror?.({ error: "audio-capture" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/dictation failed/i);
  });
});
