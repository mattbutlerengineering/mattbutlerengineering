import type { FastifyBaseLogger, FastifyReply } from "fastify";
import { GEN_MODEL_ID, cacheTokens, type GenUsage } from "../lib/gen-config.js";

/**
 * Shared infrastructure for the `/api/gen/*` streaming routes (gen-ui, gen-agent).
 *
 * Both routes call the model vendor chosen by `GEN_PROVIDER` (Anthropic unless
 * set) via the AI SDK and stream the response.
 * The model id, prompt-cache hints, cost logging, and streaming headers were
 * duplicated across both; they live here so a change touches one place.
 */

export {
  GEN_MAX_OUTPUT_TOKENS,
  GEN_MODELS,
  GEN_MODEL_ID,
  GEN_PRICING,
  GEN_PROVIDER,
  genPricingFor,
} from "../lib/gen-config.js";

/**
 * System prompt split into a cache-stable static prefix and a volatile
 * per-request trailing context (#12941). Keeping volatile lines (date, page,
 * focus, memory notes, autonomy) out of the cached prefix preserves Anthropic
 * ephemeral prompt cache hits across navigations and turns.
 */
export interface SplitSystemPrompt {
  readonly staticPrefix: string;
  readonly dynamicContext: string;
}

export type GenSystemPromptInput = string | SplitSystemPrompt;

/** Flattens a single or split system prompt into one string (e.g. for cache keys). */
export function flattenSystemPrompt(systemPrompt: GenSystemPromptInput): string {
  if (typeof systemPrompt === "string") return systemPrompt;
  return systemPrompt.dynamicContext
    ? `${systemPrompt.staticPrefix}\n\n${systemPrompt.dynamicContext}`
    : systemPrompt.staticPrefix;
}

/**
 * The cache-controlled system prompt for `streamText`'s `instructions` option.
 * ai@7 rejects system-role entries inside `messages` (AI_InvalidPromptError:
 * "Use the instructions option instead") — caught by the first live prod
 * generation, invisible to every test that mocks `ai`. `instructions` accepts
 * a `SystemModelMessage` or `SystemModelMessage[]`, so ephemeral cacheControl
 * is attached exclusively to the static prefix while dynamic per-request
 * context trails uncached. Contract pinned by gen-runner.prompt-contract.test.ts
 * against the real package.
 */
export function genSystemInstructions(systemPrompt: GenSystemPromptInput) {
  if (typeof systemPrompt === "string") {
    return {
      role: "system" as const,
      content: systemPrompt,
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" as const } } },
    };
  }
  const cachedPrefix = {
    role: "system" as const,
    content: systemPrompt.staticPrefix,
    providerOptions: { anthropic: { cacheControl: { type: "ephemeral" as const } } },
  };
  if (!systemPrompt.dynamicContext) {
    return cachedPrefix;
  }
  return [
    cachedPrefix,
    {
      role: "system" as const,
      content: systemPrompt.dynamicContext,
    },
  ];
}

/** Per-run timings and output size, logged on the cost line. Zeroed when unmeasurable. */
export interface GenTelemetry {
  /** ms from request start to the first emitted event (0 if none was emitted). */
  readonly ttftMs: number;
  /** ms from request start to the run finishing or failing. */
  readonly durationMs: number;
  readonly elementCount: number;
  /** The AI SDK's finish reason, or "error" for a failed run. */
  readonly finishReason: string;
}

/**
 * Logs token usage + Anthropic cache hit/miss for a gen request. Call from the
 * route's `onFinish` so the AI SDK still infers the callback's own types.
 */
export function logGenCost(
  log: FastifyBaseLogger,
  opts: {
    readonly userId?: string;
    /** The model that served the run, when it is not the primary. */
    readonly modelId?: string;
    readonly usage: GenUsage;
    readonly providerMetadata?: unknown;
    readonly label: string;
    readonly telemetry?: GenTelemetry;
  }
): void {
  const cache = cacheTokens(opts.usage, opts.providerMetadata);

  log.info(
    {
      userId: opts.userId,
      modelId: opts.modelId ?? GEN_MODEL_ID,
      inputTokens: opts.usage.inputTokens ?? 0,
      outputTokens: opts.usage.outputTokens ?? 0,
      cacheReadInputTokens: cache.read,
      cacheCreationInputTokens: cache.write,
      ttftMs: opts.telemetry?.ttftMs ?? 0,
      durationMs: opts.telemetry?.durationMs ?? 0,
      elementCount: opts.telemetry?.elementCount ?? 0,
      finishReason: opts.telemetry?.finishReason ?? "unknown",
    },
    opts.label
  );
}

/** Streaming passthrough headers shared by all gen routes; caller picks the content type. */
export function applyStreamHeaders(reply: FastifyReply, contentType: string): void {
  reply.header("Content-Type", contentType);
  reply.header("Cache-Control", "no-cache");
  reply.header("Connection", "keep-alive");
  reply.header("X-Accel-Buffering", "no");
}
