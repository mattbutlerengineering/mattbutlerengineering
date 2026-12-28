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
  it("passes through logger === false unchanged", () => {
    expect(withGuestAgentTokenRedaction(false)).toBe(false);
  });

  it("builds default redact paths with a censor when no logger options exist", () => {
    const result = withGuestAgentTokenRedaction(undefined) as {
      redact: { paths: string[]; censor: string };
    };
    expect(result.redact.paths).toContain("req.headers.authorization");
    expect(result.redact.censor).toBe("[REDACTED]");
  });

  it("merges an existing array-form redact option, deduplicated", () => {
    const result = withGuestAgentTokenRedaction({
      redact: ["req.headers.authorization", "custom.path"],
    }) as { redact: { paths: string[] } };
    const paths = result.redact.paths;
    expect(paths.filter((p) => p === "req.headers.authorization")).toHaveLength(1);
    expect(paths).toContain("custom.path");
  });

  it("merges an existing object-form redact option and preserves its other properties", () => {
    const result = withGuestAgentTokenRedaction({
      redact: { paths: ["custom.path"], censor: "***", remove: true },
    }) as { redact: { paths: string[]; censor: string; remove: boolean } };
    expect(result.redact.paths).toContain("custom.path");
    expect(result.redact.paths).toContain("req.headers.authorization");
    expect(result.redact.censor).toBe("***");
    expect(result.redact.remove).toBe(true);
  });

  it("chains a pre-existing hooks.logMethod instead of replacing it", () => {
    const priorLogMethod = vi.fn();
    const result = withGuestAgentTokenRedaction({ hooks: { logMethod: priorLogMethod } });
    const innerMethod = callLogMethod(result, [{ token: TOKEN }, "hello"]);

    expect(priorLogMethod).toHaveBeenCalledTimes(1);
    expect(innerMethod).not.toHaveBeenCalled();
    const [scrubbedArgs] = priorLogMethod.mock.calls[0] as [unknown[]];
    expect(scrubbedArgs[0]).toEqual({ token: "[REDACTED:mbe_gat]" });
  });

  it("calls the default method when no prior hooks.logMethod exists", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    const method = callLogMethod(result, [`leaked ${TOKEN}`]);

    expect(method).toHaveBeenCalledTimes(1);
    expect(method).toHaveBeenCalledWith("leaked [REDACTED:mbe_gat]");
  });

  it("redacts a token nested inside an object array", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    const method = callLogMethod(result, [{ items: [{ note: `copy ${TOKEN}` }] }]);

    const [scrubbedArgs] = method.mock.calls[0] as [unknown[]];
    expect(JSON.stringify(scrubbedArgs)).not.toContain(TOKEN);
  });

  it("stops recursing past MAX_DEPTH without throwing", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    let deep: Record<string, unknown> = { token: TOKEN };
    for (let i = 0; i < 8; i++) {
      deep = { child: deep };
    }

    expect(() => callLogMethod(result, [deep])).not.toThrow();
  });

  it("does not infinite-loop on a circular reference", () => {
    const result = withGuestAgentTokenRedaction(undefined);
    const circular: Record<string, unknown> = { token: TOKEN };
    circular.self = circular;

    expect(() => callLogMethod(result, [circular])).not.toThrow();
  });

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
