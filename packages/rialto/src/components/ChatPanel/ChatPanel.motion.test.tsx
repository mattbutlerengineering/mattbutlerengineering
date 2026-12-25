import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { recordedTransitions } from "../../test/record-motion";
import type { UseChatStreamReturn } from "./useChatStream.js";

stubMatchMedia([]);

vi.mock("framer-motion", async () =>
  (await import("../../test/record-motion")).recordingFramerMotion()
);

let mockHookReturn: UseChatStreamReturn;

function baseReturn(): UseChatStreamReturn {
  return {
    messages: [],
    isStreaming: false,
    isConfirming: false,
    isConfirmingElsewhere: false,
    error: null,
    pendingAction: null,
    proposals: [],
    saved: [],
    queued: null,
    activeTool: null,
    activity: [],
    plan: null,
    answerPlan: vi.fn(),
    permissionDenials: [],
    send: vi.fn(),
    steer: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    reset: vi.fn(),
    confirmAction: vi.fn(),
    cancelAction: vi.fn(),
    hasEarlier: false,
    isLoadingEarlier: false,
    loadEarlier: vi.fn(),
  };
}

vi.mock("./useChatStream", () => ({ useChatStream: () => mockHookReturn }));

import { ChatPanel } from "./ChatPanel";

const baseProps = {
  standalone: true,
  onClose: vi.fn(),
  api: "/api/agent",
  getAccessToken: () => "tok",
  async *stream() {},
  domainContext: { schemas: [] },
};

const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");

describe("ChatPanel motion", () => {
  beforeEach(() => {
    setMatchingMedia([]);
    mockHookReturn = baseReturn();
  });

  it("removes the legacy three-dot bouncing indicator from styles", () => {
    expect(css).not.toMatch(/\.dot\b/);
    expect(css).not.toMatch(/dotRise/);
    expect(css).not.toMatch(/\.loading\s*\{/);
  });

  it("runs AgentMark transitions only while active and settles to static when idle", () => {
    mockHookReturn = {
      ...baseReturn(),
      isStreaming: true,
      messages: [{ role: "user", content: "Hi" }],
    };
    const { container, rerender } = render(<ChatPanel {...baseProps} />);
    const activeTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(activeTransitions.length).toBeGreaterThan(0);
    expect(activeTransitions.some((t) => "repeat" in t && t.repeat === null)).toBe(true);

    mockHookReturn = {
      ...baseReturn(),
      isStreaming: false,
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
      ],
    };
    rerender(<ChatPanel {...baseProps} />);
    const settledTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(settledTransitions.every((t) => t.repeat === undefined)).toBe(true);
  });

  it("collapses motion to static under prefers-reduced-motion", () => {
    mockHookReturn = {
      ...baseReturn(),
      isStreaming: true,
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Streaming…" },
      ],
    };
    const { container, rerender } = render(<ChatPanel {...baseProps} />);
    act(() => {
      setMatchingMedia([PREFERS_REDUCED_MOTION]);
    });
    rerender(<ChatPanel {...baseProps} />);
    const transitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(transitions.every((t) => t.duration === 0)).toBe(true);
    expect(container.querySelector('[data-reduced-motion="true"]')).not.toBeNull();
  });

  it("keeps composer area free of ambient looping animations", () => {
    const inputBarRule = /\.inputBar[^{]*\{[^}]*\}/g;
    for (const block of css.match(inputBarRule) ?? []) {
      expect(block).not.toMatch(/animation|@keyframes/);
    }
    const composerRule = /\.composer[^{]*\{[^}]*\}/g;
    for (const block of css.match(composerRule) ?? []) {
      expect(block).not.toMatch(/animation|@keyframes/);
    }
  });
});
