import { describe, it, expect, vi } from "vitest";
import { notifyOwnerOfEventRequest } from "./notifications.js";

const request = {
  guestName: "Ada <b>Lovelace</b>",
  guestEmail: "ada@example.com",
  partySize: 24,
  requestedDate: "2027-03-14",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: "<script>x</script>",
};

describe("notifyOwnerOfEventRequest", () => {
  it("emails the owner address once, with the request details escaped", async () => {
    const dispatcher = { sendClosureEmail: vi.fn().mockResolvedValue(undefined) };

    await notifyOwnerOfEventRequest(dispatcher, {
      to: "owner@example.com",
      venueName: "The Oak Table",
      request,
    });

    expect(dispatcher.sendClosureEmail).toHaveBeenCalledTimes(1);
    const sent = dispatcher.sendClosureEmail.mock.calls[0]?.[0];
    expect(sent.to).toBe("owner@example.com");
    expect(sent.subject).toContain("24");
    expect(sent.html).toContain("2027-03-14");
    expect(sent.html).not.toContain("<script>");
    expect(sent.html).not.toContain("<b>Lovelace");
  });

  it("sends nothing when the venue has no owner address", async () => {
    const dispatcher = { sendClosureEmail: vi.fn() };

    await notifyOwnerOfEventRequest(dispatcher, {
      to: undefined,
      venueName: "The Oak Table",
      request,
    });

    expect(dispatcher.sendClosureEmail).not.toHaveBeenCalled();
  });
});
