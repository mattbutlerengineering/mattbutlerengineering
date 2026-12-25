const GUEST_AGENT_TOKEN_PATTERN = /mbe_gat_[A-Za-z0-9_-]*/g;
const REDACTED_TOKEN = "[REDACTED:mbe_gat]";
const MAX_DEPTH = 6;

const REDACT_PATHS = [
  "req.headers.authorization",
  "headers.authorization",
  "authorization",
  'req.headers["x-internal-service-token"]',
  'headers["x-internal-service-token"]',
  '["x-internal-service-token"]',
  "body.token",
  "token",
] as const;

function redactGuestAgentTokenString(input: string): string {
  return input.replace(GUEST_AGENT_TOKEN_PATTERN, REDACTED_TOKEN);
}

function scrubValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redactGuestAgentTokenString(value);
  }
  if (value === null || typeof value !== "object" || depth >= MAX_DEPTH) {
    return value;
  }
  if (seen.has(value)) return value;
  seen.add(value);

  if (value instanceof Error) {
    const redactedMessage = redactGuestAgentTokenString(value.message);
    const redactedStack =
      typeof value.stack === "string" ? redactGuestAgentTokenString(value.stack) : undefined;
    if (redactedMessage === value.message && redactedStack === value.stack) {
      return value;
    }
    const copy: Record<string, unknown> = {
      type: value.name,
      message: redactedMessage,
      ...(redactedStack !== undefined ? { stack: redactedStack } : {}),
    };
    for (const [k, v] of Object.entries(value)) {
      copy[k] = scrubValue(v, depth + 1, seen);
    }
    return copy;
  }

  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = scrubValue(v, depth + 1, seen);
  }
  return out;
}

/**
 * Ensures Pino never emits raw `mbe_gat_...` bearer tokens or internal service
 * tokens in headers, bodies, error messages, or log message strings.
 */
export function withGuestAgentTokenRedaction(
  logger: boolean | object | undefined
): boolean | object {
  if (logger === false) return false;

  const base = logger && typeof logger === "object" ? (logger as Record<string, unknown>) : {};
  const existingRedact = base.redact;
  const mergedPaths = Array.isArray(existingRedact)
    ? [
        ...new Set([
          ...existingRedact.filter((p): p is string => typeof p === "string"),
          ...REDACT_PATHS,
        ]),
      ]
    : existingRedact &&
        typeof existingRedact === "object" &&
        Array.isArray((existingRedact as { paths?: unknown }).paths)
      ? [...new Set([...(existingRedact as { paths: string[] }).paths, ...REDACT_PATHS])]
      : [...REDACT_PATHS];

  const redactOption =
    existingRedact && typeof existingRedact === "object" && !Array.isArray(existingRedact)
      ? { ...(existingRedact as Record<string, unknown>), paths: mergedPaths }
      : { paths: mergedPaths, censor: "[REDACTED]" };

  const existingHooks =
    base.hooks && typeof base.hooks === "object" ? (base.hooks as Record<string, unknown>) : {};
  const priorLogMethod =
    typeof existingHooks.logMethod === "function"
      ? (existingHooks.logMethod as (
          this: unknown,
          args: unknown[],
          method: (...a: unknown[]) => unknown,
          level: number
        ) => unknown)
      : null;

  return {
    ...base,
    redact: redactOption,
    hooks: {
      ...existingHooks,
      logMethod(
        this: unknown,
        inputArgs: unknown[],
        method: (...args: unknown[]) => unknown,
        level: number
      ) {
        const scrubbed = inputArgs.map((arg) => scrubValue(arg, 0, new WeakSet<object>()));
        if (priorLogMethod) {
          return priorLogMethod.call(this, scrubbed, method, level);
        }
        return method.apply(this, scrubbed);
      },
    },
  };
}
