import { describe, expect, it } from "vitest";
import { describeChatDenial } from "./chatDenialAction.js";

describe("describeChatDenial (#13632)", () => {
  const t = (key: string) => `t:${key}`;

  it("maps guest-facing and operational tools to their manual routes with handoff enabled", () => {
    expect(describeChatDenial({ toolName: "update_venue_settings", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openSettings",
        target: { page: "settings" },
      },
      allowHandoff: true,
    });

    expect(describeChatDenial({ toolName: "send_win_back", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openGuests",
        target: { page: "guests" },
      },
      allowHandoff: true,
    });

    expect(describeChatDenial({ toolName: "notify_waitlist_party", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openWaitlist",
        target: { page: "waitlist" },
      },
      allowHandoff: true,
    });

    expect(describeChatDenial({ toolName: "close_dates", reason: "denied" }, t)).toEqual({
      primaryAction: {
        label: "t:chat.denial.openAvailability",
        target: { page: "availability" },
      },
      allowHandoff: true,
    });
  });

  it("still offers manager handoff for unknown tool names", () => {
    expect(describeChatDenial({ toolName: "unknown_tool", reason: "denied" }, t)).toEqual({
      allowHandoff: true,
    });
  });
});
