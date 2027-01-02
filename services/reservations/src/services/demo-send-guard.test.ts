import { describe, expect, it, vi } from "vitest";
import { suppressDemoSends } from "./demo-send-guard.js";
import { runWithVenueContext } from "./venue-context-store.js";

class Port {
  readonly #enabled = true;
  readonly sent = vi.fn();

  get emailEnabled(): boolean {
    return this.#enabled;
  }

  async sendClosureEmail(to: string): Promise<void> {
    this.sent(to);
  }

  async sendTimeUpgradeSms(to: string): Promise<{ providerMessageId: string | null }> {
    this.sent(to);
    return { providerMessageId: "real" };
  }
}

describe("suppressDemoSends", () => {
  it("drops every send made for a demo venue", async () => {
    const port = new Port();
    const guarded = suppressDemoSends(port);

    const receipt = await runWithVenueContext("demo-session-abc", async () => {
      await guarded.sendClosureEmail("someone@example.com");
      return guarded.sendTimeUpgradeSms("+12065550100");
    });

    expect(port.sent).not.toHaveBeenCalled();
    expect(receipt).toEqual({ providerMessageId: null });
  });

  it("passes a real venue's sends and flags through", async () => {
    const port = new Port();
    const guarded = suppressDemoSends(port);

    await runWithVenueContext("venue-1", () => guarded.sendClosureEmail("guest@example.com"));

    expect(port.sent).toHaveBeenCalledWith("guest@example.com");
    expect(guarded.emailEnabled).toBe(true);
  });
});
