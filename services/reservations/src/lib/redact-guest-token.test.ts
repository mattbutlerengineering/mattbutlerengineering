import { describe, it, expect, vi } from "vitest";
import { withGuestAgentTokenRedaction } from "./redact-guest-token.js";

const TOKEN = "mbe_gat_supersecretplaintextvalue1234567890abcd";

function callLogMethod(logger: ReturnType<typeof withGuestAgentTokenRedaction>, args: unknown[]) {
  if (typeof logger !== "object" || logger === null) {
    throw new Error("expected an options object");
  }
  const hooks = (logger as { hooks: { logMethod: (...a: unknown[]) => unknown } }).hooks;
  const method = vi.fn();
  hooks.logMethod.call({}, args, method, 30);
  return method;
}

describe("withGuestAgentTokenRedaction", () => {
  it("redacts a token on a non-message/stack Error property even when message and stack are clean", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    const err = new Error("boom");
    (err as unknown as Record<string, unknown>).context = { token: TOKEN };

    const method = callLogMethod(result, [{ err }]);

    const [scrubbedArgs] = method.mock.calls[0] as [unknown[]];
    expect(JSON.stringify(scrubbedArgs)).not.toContain(TOKEN);
  });

  it("omits the stack property when an Error has no string stack", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    const err = new Error(`boom ${TOKEN}`);
    (err as unknown as Record<string, unknown>).stack = undefined;

    const method = callLogMethod(result, [{ err }]);

    const [scrubbedArg] = method.mock.calls[0] as [{ err: Record<string, unknown> }];
    expect(scrubbedArg.err).not.toHaveProperty("stack");
    expect(scrubbedArg.err.message).toBe("boom [REDACTED:mbe_gat]");
  });
});
