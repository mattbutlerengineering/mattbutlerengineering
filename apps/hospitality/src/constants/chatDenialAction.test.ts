import { describe, expect, it } from "vitest";
import { describeChatDenial } from "./chatDenialAction.js";
import { chatNavigationPath } from "./chatNavigationPath.js";

describe("describeChatDenial (#13632)", () => {
  const t = (key: string) => `t:${key}`;

  it("maps guest-facing and operational tools to their manual routes", () => {
    expect(describeChatDenial({ toolName: "update_venue_profile", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openSettings",
        target: { page: "settings", focus: { kind: "tab", id: "venue" } },
      },
    });

    expect(describeChatDenial({ toolName: "send_win_back", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openGuests",
        target: { page: "guests" },
      },
    });

    expect(describeChatDenial({ toolName: "notify_waitlist_party", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openWaitlist",
        target: { page: "waitlist" },
      },
    });

    expect(describeChatDenial({ toolName: "close_dates", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openAvailability",
        target: { page: "availability" },
      },
    });
  });

  it("sends a refused recovery reply to the Recovery Desk tab (#15369)", () => {
    const { primaryAction } = describeChatDenial(
      { toolName: "send_recovery_reply", reason: "denied" },
      t
    );
    expect(primaryAction?.label).toBe("t:chat.denial.openRecovery");
    expect(chatNavigationPath(primaryAction!.target!)).toBe("/guests?tab=recovery");
  });

  it("offers no action for unknown tool names", () => {
    expect(describeChatDenial({ toolName: "unknown_tool", reason: "denied" }, t)).toEqual({});
  });
});
