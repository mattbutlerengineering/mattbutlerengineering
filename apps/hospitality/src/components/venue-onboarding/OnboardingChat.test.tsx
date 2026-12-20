import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { OnboardingChat } from "./OnboardingChat.js";
import type { OnboardingPatchTarget } from "./onboarding-chat-patch.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: true, accessToken: "tok" }),
}));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: vi.fn(),
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const TARGET: OnboardingPatchTarget = {
  locationTime: { ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  settings: {
    defaultReservationDuration: 90,
    maxPartySize: 8,
    advanceBookingDays: 30,
  },
  hours: {
    mode: "simple",
    services: [],
  },
  floorPlan: {
    templateId: "bistro",
    roomSize: "medium",
  },
} as unknown as OnboardingPatchTarget;

describe("OnboardingChat voice input (#12942)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders voice dictation control when SpeechRecognition is supported and omits it otherwise", () => {
    const globalWithSpeech = globalThis as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    const originalSpeech = globalWithSpeech.SpeechRecognition;
    const originalWebkit = globalWithSpeech.webkitSpeechRecognition;
    try {
      delete globalWithSpeech.SpeechRecognition;
      delete globalWithSpeech.webkitSpeechRecognition;
      const { unmount } = render(
        <OnboardingChat
          step="locationTime"
          target={TARGET}
          onApplied={vi.fn()}
          onFallback={vi.fn()}
          filled={[]}
        />
      );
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
      render(
        <OnboardingChat
          step="locationTime"
          target={TARGET}
          onApplied={vi.fn()}
          onFallback={vi.fn()}
          filled={[]}
        />
      );
      expect(screen.getByRole("button", { name: /voice|dictat|speak/i })).toBeVisible();
    } finally {
      globalWithSpeech.SpeechRecognition = originalSpeech;
      globalWithSpeech.webkitSpeechRecognition = originalWebkit;
    }
  });
});
