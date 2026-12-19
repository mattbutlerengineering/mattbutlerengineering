/**
 * Provider selection, model pricing, output budget, and token-cache extraction
 * shared by the gen streaming routes and the spend-ceiling service.
 */

export const GEN_PROVIDER_IDS = ["anthropic", "google"] as const;
export type GenProviderId = (typeof GEN_PROVIDER_IDS)[number];

/**
 * Parses `GEN_PROVIDER`. Unset or blank keeps Anthropic; an unknown value
 * throws so a typo fails the deploy instead of silently billing the wrong vendor.
 */
export function resolveGenProvider(raw: string | undefined): GenProviderId {
  const value = raw?.trim().toLowerCase() ?? "";
  if (value === "") return "anthropic";
  const match = GEN_PROVIDER_IDS.find((id) => id === value);
  if (!match) {
    throw new Error(
      `Unknown GEN_PROVIDER "${raw}" (expected one of: ${GEN_PROVIDER_IDS.join(", ")})`
    );
  }
  return match;
}

/**
 * Conversational + agent gen routes both run on haiku. One upgrade, one edit.
 *
 * Haiku 5.5, not 4.5: same tier, but $0.10/$0.50 per MTok against 4.5's
 * $1.00/$5.00 — a tenth of the price for the newer model. Forced `toolChoice`
 * (which gen-ui relies on to get a structured `render_component` call) is still
 * supported here; it is the Opus/Sonnet 5.5 tier that rejects it. Note 5.5 runs
 * adaptive thinking on by default and those tokens bill as output, so they
 * count against GEN_MAX_OUTPUT_TOKENS below.
 */
export const GEN_MODELS = {
  anthropic: "claude-haiku-5-5",
  // The model the 2026-10-22 bake-off measured on the free tier.
  google: "gemini-3.1-flash-lite",
} as const satisfies Record<GenProviderId, string>;

/** Read once at module load: the provider is a per-deployment choice. */
export const GEN_PROVIDER = resolveGenProvider(process.env.GEN_PROVIDER);

export const GEN_MODEL_ID = GEN_MODELS[GEN_PROVIDER];

/** USD per MTok, keyed by model id. */
const GEN_MODEL_PRICING = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // Paid rates on purpose, although a free-tier key bills $0: the spend
  // ceiling then stays a real bound if billing is ever linked to the project.
  // Gemini publishes no per-write charge for implicit caching.
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite: 0 },
} as const;

/**
 * Rates for GEN_MODEL_ID, used by the aggregate spend ceiling. Keyed by model id
 * so changing GEN_MODEL_ID without adding its rates fails at module load instead
 * of silently mispricing every generation.
 */
export const GEN_PRICING = (() => {
  const rates = (
    GEN_MODEL_PRICING as Record<string, (typeof GEN_MODEL_PRICING)[keyof typeof GEN_MODEL_PRICING]>
  )[GEN_MODEL_ID];
  if (!rates) throw new Error(`No pricing declared for GEN_MODEL_ID "${GEN_MODEL_ID}"`);
  return rates;
})();

/** Pricing for a provider, including a configured fallback provider. */
export function genPricingFor(provider: GenProviderId) {
  const modelId = GEN_MODELS[provider];
  const rates = GEN_MODEL_PRICING[modelId];
  if (!rates) throw new Error(`No pricing declared for GEN_MODEL_ID "${modelId}"`);
  return rates;
}

/**
 * Per-request output-token ceiling. App-level limits are the only exact spend
 * cap (#6948). Thinking tokens bill as output and count against it.
 *
 * A 50-field form is a few thousand tokens of JSON. 2048 (shared with
 * thinking) truncated it or sat until the gateway timed out. Thinking is
 * disabled on the gen runner, so this budget is for the tool call itself.
 */
export const GEN_MAX_OUTPUT_TOKENS = 4096;

export interface GenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly inputTokenDetails?: {
    readonly cacheReadTokens?: number;
    readonly cacheWriteTokens?: number;
  };
}

/**
 * Anthropic prompt-cache reads/writes for one generation. ai@7 reports them on
 * `usage.inputTokenDetails`; `providerMetadata.anthropic` carries only the raw
 * response `usage` (snake_case), never top-level cache counters (#7435). The
 * legacy top-level fields stay as the last fallback.
 */
export function cacheTokens(
  usage: GenUsage,
  providerMetadata: unknown
): { readonly read: number; readonly write: number } {
  const meta = (
    providerMetadata as
      | {
          anthropic?: {
            usage?: { cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
            cacheReadInputTokens?: number;
            cacheCreationInputTokens?: number;
          };
        }
      | undefined
  )?.anthropic;
  return {
    read:
      usage.inputTokenDetails?.cacheReadTokens ??
      meta?.usage?.cache_read_input_tokens ??
      meta?.cacheReadInputTokens ??
      0,
    write:
      usage.inputTokenDetails?.cacheWriteTokens ??
      meta?.usage?.cache_creation_input_tokens ??
      meta?.cacheCreationInputTokens ??
      0,
  };
}
