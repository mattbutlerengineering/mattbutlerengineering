import { describe, expect, it } from "vitest";
import { METADATA_KEYS } from "./chat-content-redaction.js";
import { APP_EXPORTED_SCOPES } from "./langfuse-span-filter.js";

/** A key or scope that looks like it could carry chat text, guest data or a credential. */
const FORBIDDEN_LOOKING = /prompt|input|output|content|message|body|header|email|phone|name|token/i;

/**
 * Ratchet: keys that match the pattern but are metadata only (a model, tool or
 * provider label, a token count, an output type). Entries only shrink; never add
 * one to make a new key pass. Remove an entry when its key leaves the allowlist.
 */
const KEY_EXCEPTIONS: readonly string[] = [
  "gen_ai.agent.name",
  "gen_ai.operation.name",
  "gen_ai.output.type",
  "gen_ai.provider.name",
  "gen_ai.request.max_tokens",
  "gen_ai.tool.name",
];

/** Same ratchet for exported tracer scopes; none is expected. */
const SCOPE_EXCEPTIONS: readonly string[] = [];

describe("telemetry allowlists", () => {
  it("METADATA_KEYS holds no forbidden-looking key outside the exception list", () => {
    const offenders = [...METADATA_KEYS].filter(
      (key) => FORBIDDEN_LOOKING.test(key) && !KEY_EXCEPTIONS.includes(key)
    );
    expect(offenders).toEqual([]);
  });

  it("every key exception is still in METADATA_KEYS, so the list can only shrink", () => {
    const stale = KEY_EXCEPTIONS.filter((key) => !METADATA_KEYS.has(key));
    expect(stale).toEqual([]);
  });

  it("APP_EXPORTED_SCOPES holds no forbidden-looking scope outside the exception list", () => {
    const offenders = [...APP_EXPORTED_SCOPES].filter(
      (scope) => FORBIDDEN_LOOKING.test(scope) && !SCOPE_EXCEPTIONS.includes(scope)
    );
    expect(offenders).toEqual([]);
  });

  it("is not vacuous: the pattern flags a prompt key", () => {
    expect(FORBIDDEN_LOOKING.test("gen_ai.prompt")).toBe(true);
  });
});
