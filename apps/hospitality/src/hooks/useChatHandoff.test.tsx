import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  buildTeamHandoffRecipients,
  deriveHandoffFromMessages,
  notifyChatThreadUpdated,
  useChatHandoffPanel,
  type TeamMemberWithIdentity,
} from "./useChatHandoff.js";
import { localeRuntime } from "../i18n/runtime.js";

const venueState = vi.hoisted(() => ({ selectedVenueId: "venue-1" as string | null }));
const teamState = vi.hoisted(() => ({
  members: [] as TeamMemberWithIdentity[],
}));
const storageKeyState = vi.hoisted(() => ({ key: "chat:u1:venue-1" as string | undefined }));
const mockCreate = vi.hoisted(() => vi.fn());

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => venueState,
}));

vi.mock("./useVenueTeam.js", () => ({
  useVenueTeam: () => ({
    data: {
      members: teamState.members,
      hostEmergencyClose: false,
      viewerRole: "manager",
      viewerCanChangeOwners: true,
    },
  }),
}));

vi.mock("./useChatStorageKey.js", () => ({
  useChatStorageKey: () => storageKeyState.key,
}));

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    chatHandoffs: { create: mockCreate },
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("useChatHandoff (#12942)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    venueState.selectedVenueId = "venue-1";
    storageKeyState.key = "chat:u1:venue-1";
    teamState.members = [];
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it("resolves displayName, name, and email instead of raw auth0 userSub", () => {
    const t = localeRuntime.i18n.t.bind(localeRuntime.i18n);
    const recipients = buildTeamHandoffRecipients(
      [
        {
          userSub: "auth0|viewer",
          role: "manager",
          isViewer: true,
          isOwner: true,
          displayName: "Self",
        },
        {
          userSub: "auth0|111",
          role: "manager",
          isViewer: false,
          isOwner: false,
          displayName: "Maria Lopez",
          email: "maria@bistro.com",
        },
        {
          userSub: "auth0|222",
          role: "host",
          isViewer: false,
          isOwner: false,
          email: "alex@bistro.com",
        },
        {
          userSub: "auth0|333",
          role: "host",
          isViewer: false,
          isOwner: false,
        },
        {
          userSub: "google-oauth2|444",
          role: "host",
          isViewer: false,
          isOwner: false,
        },
      ],
      t
    );

    expect(recipients).toEqual([
      { id: "auth0|111", label: "Maria Lopez (Manager)" },
      { id: "auth0|222", label: "alex@bistro.com (Host)" },
      { id: "auth0|333", label: "Host #1" },
      { id: "google-oauth2|444", label: "Host #2" },
    ]);
    for (const r of recipients) {
      expect(r.label).not.toMatch(/auth0\||google-oauth2\|/i);
    }
  });

  it("derives summary and suggestedNextStep from the last 4 messages of the active conversation", () => {
    const t = localeRuntime.i18n.t.bind(localeRuntime.i18n);
    const derived = deriveHandoffFromMessages(
      [
        { role: "user", content: "Old message that should not appear" },
        { role: "assistant", content: "Old reply that should not appear" },
        { role: "user", content: "Is table 14 free for the Garcia VIP party?" },
        { role: "assistant", content: "Table 14 is open at 8:00 PM." },
        { role: "user", content: "They called and are running 15 minutes late." },
        {
          role: "assistant",
          content: "Got it. Hold table 14 until 8:15 PM and confirm their nut allergy on arrival.",
        },
      ],
      t
    );

    expect(derived.summary).not.toContain("Old message");
    expect(derived.summary).toContain("Is table 14 free for the Garcia VIP party?");
    expect(derived.summary).toContain("They called and are running 15 minutes late.");
    expect(derived.suggestedNextStep).toBe(
      "Hold table 14 until 8:15 PM and confirm their nut allergy on arrival."
    );
  });

  it("derives suggestedNextStep from a trailing user ask when unanswered", () => {
    const t = localeRuntime.i18n.t.bind(localeRuntime.i18n);
    const derived = deriveHandoffFromMessages(
      [{ role: "user", content: "Please check whether patio heaters are on for 7 PM" }],
      t
    );
    expect(derived.suggestedNextStep).toContain(
      "Please check whether patio heaters are on for 7 PM"
    );
  });

  it("populates handoffDraft in useChatHandoffPanel from team names and stored messages", () => {
    teamState.members = [
      {
        userSub: "auth0|mgr-1",
        role: "manager",
        isViewer: false,
        isOwner: false,
        displayName: "Sam Chen",
      },
    ];
    sessionStorage.setItem(
      "chat:u1:venue-1",
      JSON.stringify({
        conversationId: "conv-1",
        messages: [
          { role: "user", content: "VIP party at table 8 wants champagne on arrival" },
          {
            role: "assistant",
            content: "Noted. Confirm the bottle chilling with the bar before 7:30 PM.",
          },
        ],
      })
    );

    const { result } = renderHook(() => useChatHandoffPanel(), { wrapper });
    expect(result.current.handoffDraft?.manager).toBe("Sam Chen (Manager)");
    expect(result.current.handoffDraft?.recipients).toEqual([
      { id: "open-shift-queue", label: "Open shift queue" },
      { id: "auth0|mgr-1", label: "Sam Chen (Manager)" },
    ]);
    expect(result.current.handoffDraft?.summary).toContain(
      "VIP party at table 8 wants champagne on arrival"
    );
    expect(result.current.handoffDraft?.suggestedNextStep).toBe(
      "Confirm the bottle chilling with the bar before 7:30 PM."
    );

    // Updating sessionStorage and notifying refreshes the draft immediately.
    sessionStorage.setItem(
      "chat:u1:venue-1",
      JSON.stringify({
        conversationId: "conv-1",
        messages: [{ role: "user", content: "Waitlist party of 5 needs a patio table" }],
      })
    );
    act(() => {
      notifyChatThreadUpdated();
    });
    expect(result.current.handoffDraft?.summary).toContain(
      "Waitlist party of 5 needs a patio table"
    );
  });
});
