import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, within } from "@testing-library/react";
import { OnboardingChat, onboardingWelcomeKeys } from "./OnboardingChat.js";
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
    days: [1, 2, 3, 4, 5],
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

describe("OnboardingChat contextual welcome (#13674)", () => {
  it("shows step-specific welcome copy and updates cleanly when the step changes", () => {
    const { rerender } = render(
      <OnboardingChat
        step="locationTime"
        target={TARGET}
        onApplied={vi.fn()}
        onFallback={vi.fn()}
        filled={[]}
      />
    );
    expect(screen.getByText("Where is your venue located?")).toBeVisible();
    expect(screen.queryByText(/pick a starter/i)).toBeNull();

    rerender(
      <OnboardingChat
        step="hours"
        target={TARGET}
        onApplied={vi.fn()}
        onFallback={vi.fn()}
        filled={[]}
      />
    );
    expect(screen.queryByText("Where is your venue located?")).toBeNull();
    expect(screen.getByText("Let's set up your venue.")).toBeVisible();
    expect(screen.getByText("Tell me your opening hours.")).toBeVisible();

    rerender(
      <OnboardingChat
        step="settings"
        target={TARGET}
        onApplied={vi.fn()}
        onFallback={vi.fn()}
        filled={[]}
      />
    );
    expect(screen.queryByText("Let's set up your venue.")).toBeNull();
    expect(screen.getByText("How do you take reservations?")).toBeVisible();

    rerender(
      <OnboardingChat
        step="floorPlan"
        target={TARGET}
        onApplied={vi.fn()}
        onFallback={vi.fn()}
        filled={[]}
      />
    );
    expect(screen.getByText("Let's sketch your dining room.")).toBeVisible();
  });

  it("falls back to the venue-setup welcome when step context is missing or unknown", () => {
    expect(onboardingWelcomeKeys(undefined)).toEqual({
      title: "onboarding.chat.welcome.default.title",
      description: "onboarding.chat.welcome.default.description",
    });
    expect(onboardingWelcomeKeys("unknown")).toEqual({
      title: "onboarding.chat.welcome.default.title",
      description: "onboarding.chat.welcome.default.description",
    });
  });
});

describe("OnboardingChat heading (#13967)", () => {
  it("titles the chat once, in the panel header", () => {
    render(
      <OnboardingChat
        step="locationTime"
        target={TARGET}
        onApplied={vi.fn()}
        onFallback={vi.fn()}
        filled={[]}
      />
    );
    expect(screen.getAllByText("Tell us about your restaurant")).toHaveLength(1);
    expect(screen.queryByText("Chat", { exact: true })).toBeNull();
  });
});

describe("OnboardingChat filled summary (#13968)", () => {
  const FILLED = [
    { field: "ianaTimezone", value: "Europe/Lisbon" },
    { field: "currencyCode", value: "EUR" },
  ] as const;

  const panel = (filled: ComponentProps<typeof OnboardingChat>["filled"]) => (
    <OnboardingChat
      step="locationTime"
      target={TARGET}
      onApplied={vi.fn()}
      onFallback={vi.fn()}
      filled={filled}
    />
  );

  it("lists the filled fields and points to Review or Next", () => {
    render(panel(FILLED));
    const list = screen.getByRole("list", { name: "Filled in" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["Time zone: Europe/Lisbon", "Currency: EUR"]);
    expect(screen.getByText("Review them, or choose Next: Hours.")).toBeVisible();
  });

  it("brings a new fill into view, but not one that is already there on mount", () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    const { rerender } = render(panel(FILLED));
    expect(scroll).not.toHaveBeenCalled();
    rerender(panel([FILLED[1]]));
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });
});
