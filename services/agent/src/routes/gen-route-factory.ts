/// <reference types="@fastify/rate-limit" />
import { trace } from "@opentelemetry/api";
import type { FastifyRequest, FastifyPluginAsync, preHandlerAsyncHookHandler } from "fastify";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
// Import directly from catalog (not index) to avoid pulling in registry.tsx (browser-only)
import { catalog } from "@mbe/rialto-catalog/catalog";
import { z } from "zod";
import {
  GEN_PROVIDER,
  GEN_MODEL_ID,
  GEN_MODELS,
  GEN_MAX_OUTPUT_TOKENS,
  logGenCost,
  applyStreamHeaders,
  type GenSystemPromptInput,
} from "./gen-stream.js";
import { genFallbackProvider, type GenProviderId } from "./gen-provider.js";
import { createSanitizedStream } from "@mbe/agent-core/sanitize-output";
import { logGenRequestSize } from "./gen-request-size.js";
import { createGenRunner, genRunnerSystemPrompt, GEN_WRITE_TOOLS } from "./gen-runner.js";
import { conversationIdFromBody, venueIdOf, withGenRunSpan } from "./gen-telemetry.js";
import { createTurnScorer } from "./gen-turn-scores.js";
import {
  genCostMicroUsd,
  getGenDailyCeilingUsd,
  getGenSpendToday,
  getGenVenueDailyCeilingUsd,
  getGenVenueSpendToday,
  failedGenCostMicroUsd,
  isSpendTrackingDegraded,
  secondsUntilNextWindow,
  trackGenSpend,
} from "../services/gen-spend-ceiling.js";
import { genSpecCacheKey, getCachedSpec, putCachedSpec } from "../services/gen-spec-cache.js";
import type {
  ActiveToolSelector,
  GenToolMap,
  GenStreamEvent,
  GenRunnerConfig,
} from "./gen-runner.js";
import type { SavedSteps } from "./gen-tool-support.js";

// Memoize catalog prompt at module load — avoid re-generating per request
const SYSTEM_PROMPT = catalog.prompt();

const VenueSpendBodySchema = z.object({
  venueId: z.string().min(1).max(64),
});

export interface GenRouteConfig<TSchema extends z.ZodType> {
  readonly path: string;
  /** Exact label passed to logGenCost — preserved per-route for log-query stability. */
  readonly costLogLabel: string;
  readonly rateLimit: { readonly max: number; readonly timeWindow: string };
  readonly schema: TSchema;
  /** "text" → text/plain passthrough; "ndjson" → application/x-ndjson line framing */
  readonly streamFormat: "text" | "ndjson";
  readonly maxSteps: number;
  /** Per-request tool scoping (see GenRunnerConfig.getActiveTools). */
  readonly getActiveTools?: (
    parsed: z.infer<TSchema>,
    request?: FastifyRequest
  ) => ActiveToolSelector | Promise<ActiveToolSelector>;
  /** Overrides the catalog prompt (default: catalog.prompt()). */
  readonly systemPrompt?: string;
  /**
   * Per-request system prompt built from the parsed body; receives the catalog
   * prompt to extend. Takes precedence over `systemPrompt`. Returning a
   * `SplitSystemPrompt` keeps Anthropic ephemeral cacheControl strictly on the
   * static prefix while dynamic context trails uncached (#12941).
   */
  readonly getSystemPrompt?: (
    parsed: z.infer<TSchema>,
    catalogPrompt: string,
    request?: FastifyRequest
  ) => GenSystemPromptInput | Promise<GenSystemPromptInput>;
  readonly toolChoice?: GenRunnerConfig["toolChoice"];
  readonly failOnToolError?: boolean;
  /**
   * ndjson only: serve identical requests from the Postgres spec cache. Setting
   * it turns the cache on. A run that finished cleanly is stored only when this
   * accepts its lines, so output the client rejects is never replayed; a hit
   * replays the exact lines a miss streamed.
   */
  readonly isCacheable?: (lines: readonly unknown[]) => boolean;
  /**
   * Send a `{type:"trace"}` line so a chat client can rate the turn. Off for routes whose
   * client reads every line as content.
   */
  readonly emitTraceId?: boolean;
  /** Derives the chat messages from the parsed body (default: `parsed.messages`). */
  readonly toMessages?: (parsed: z.infer<TSchema>) => GenMessages;
  /**
   * ndjson only: maps an event to the value written as one JSON line.
   * Return undefined to drop the event (default: the event itself).
   */
  readonly serializeEvent?: (event: GenStreamEvent) => unknown;
  /**
   * ndjson only: per-request variant of `serializeEvent`, built from the parsed
   * body so it can hold request-scoped state (and throw to fail the run).
   * Takes precedence over `serializeEvent`.
   */
  readonly createEventSerializer?: (parsed: z.infer<TSchema>) => (event: GenStreamEvent) => unknown;
  /**
   * ndjson only: runs before the model. Returning lines answers the request with
   * exactly those lines (HTTP 200, no model call, no spend); undefined proceeds.
   */
  readonly preflight?: (
    request: FastifyRequest,
    parsed: z.infer<TSchema>
  ) => unknown[] | undefined | Promise<unknown[] | undefined>;
  /** Called with each run's charged cost (actual, or worst case for a failed run). */
  readonly onRunCost?: (request: FastifyRequest, costMicroUsd: number) => void | Promise<void>;
  /**
   * ndjson only: client-visible copy for the zero-output guard (replaces the
   * default "Generation finished without a UI" line, which reads as
   * UI-generation copy and does not fit a route that answers in prose, e.g.
   * chat — #11043).
   */
  readonly noOutputMessage?: string;
  /**
   * ndjson only: client-visible copy for a failed or over-long run, in place of
   * the UI-generation lines. The busy and save warnings still apply (#11439).
   */
  readonly failureMessage?: string;
  readonly getTools: (
    request: FastifyRequest,
    parsed: z.infer<TSchema>
  ) => GenToolMap | Promise<GenToolMap>;
}

type GenMessages = Array<{ role: "user" | "assistant"; content: string }>;

const encoder = new TextEncoder();

/**
 * Client-safe wrapper for a runner failure. The upstream error (e.g. an
 * Anthropic 401 "invalid x-api-key") must not reach the browser or pick the
 * HTTP status, and a <500 would also be skipped by captureRequestError — so
 * answer a generic 502 and keep the original as `cause` for server logging.
 */
function emptyOutputError(): Error & { statusCode: number } {
  return toError(new Error("Generation completed with no output"));
}

/**
 * A `$genError` line. The sentence is English; `code` lets a client say the same
 * thing in its own locale (#11451).
 */
interface GenFailure {
  readonly $genError: string;
  readonly code: "unsureSave" | "partialSave" | "saved" | "noOutput" | "busy" | "failed";
  /** With `partialSave`: what was saved, so the client can name it (#11470). */
  readonly steps?: SavedSteps;
}

const UNSURE_SAVE: GenFailure = {
  $genError:
    "I couldn't confirm that change was saved. It may have been saved, so check before trying again.",
  code: "unsureSave",
};

const SAVED: GenFailure = {
  $genError: "That change was saved, but I couldn't finish my reply. Don't make it again.",
  code: "saved",
};

/** What the run's write calls reported, for a run that then fails. */
interface WriteOutcome {
  readonly unsure: boolean;
  readonly partial: { readonly text: string; readonly steps?: SavedSteps } | undefined;
  readonly saved: boolean;
  /** The confirmed write tool still awaiting its result. */
  readonly running: string | undefined;
}

const NO_WRITE: WriteOutcome = {
  unsure: false,
  partial: undefined,
  saved: false,
  running: undefined,
};

function trackWrite(outcome: WriteOutcome, event: GenStreamEvent, dropped: boolean): WriteOutcome {
  // The only write proposal a route drops is the confirmed one, which is executing now.
  if (event.type === "action_request" && dropped && GEN_WRITE_TOOLS.has(event.toolName)) {
    return { ...outcome, running: event.toolName };
  }
  if (event.type !== "tool_status" || event.status !== "complete") return outcome;
  if (!GEN_WRITE_TOOLS.has(event.tool) || event.pending) return outcome;
  return {
    unsure: outcome.unsure || event.unsure === true,
    partial:
      event.saved === undefined ? outcome.partial : { text: event.saved, steps: event.savedSteps },
    // `unchanged` still settles the running call; it just saved nothing.
    saved: outcome.saved || (!event.failed && !event.unchanged),
    running: outcome.running === event.tool ? undefined : outcome.running,
  };
}

/**
 * Copy for a failed run that wrote, or may have: it replaces every other failure
 * line, since inviting a retry would submit the change twice (#11450).
 */
function writeWarning({ unsure, partial, saved, running }: WriteOutcome): GenFailure | undefined {
  if (unsure) return UNSURE_SAVE;
  if (partial !== undefined) {
    return {
      $genError: `${partial.text} was already saved. The rest of that change wasn't made — check the timeline before trying again.`,
      code: "partialSave",
      steps: partial.steps,
    };
  }
  if (saved) return SAVED;
  return running === undefined ? undefined : UNSURE_SAVE;
}

/**
 * True for an event the user actually sees once the run ends: text, a
 * rendered element, a pending confirmation, a validated patch, or a denial.
 * `tool_status` only drives a transient "running" spinner EXCEPT for a write
 * tool's own successful completion: that write already mutated state, so the
 * client must be able to proceed (e.g. navigate) even with no closing
 * sentence — treating it as "no output" would both mislabel an already-saved
 * change as failed and invite a retry that double-submits it (#11043). A read
 * tool's `tool_status` never carries that risk (nothing was saved), so a run
 * whose only events are read tool_status lines still counts as no output.
 */
function isVisibleGenEvent(event: GenStreamEvent): boolean {
  switch (event.type) {
    case "text":
      return event.content.length > 0;
    case "element":
    case "resource_card":
    case "suggestions":
    case "navigation":
    case "question":
    case "plan":
    case "action_request":
    case "onboarding_patch":
    case "form_patch":
    case "floor_plan_proposal":
    case "permission_denied":
    case "memory_updated":
      return true;
    case "tool_status":
      return event.status === "complete" && !event.failed && GEN_WRITE_TOOLS.has(event.tool);
    default:
      return false;
  }
}

/**
 * Client-visible copy for a run that already flushed keepalive bytes.
 * Upstream text stays server-side. The two overrides let a route (e.g. chat,
 * which answers in prose rather than generating a UI) replace the UI copy with
 * wording that fits its own failure modes (#11043, #11439).
 */
function generationFailure(
  err: unknown,
  {
    noOutputMessage,
    failureMessage,
  }: { readonly noOutputMessage?: string; readonly failureMessage?: string }
): GenFailure {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  const text = `${err instanceof Error ? err.message : ""} ${cause}`;
  if (text.includes("maxOutputTokens")) {
    return {
      $genError:
        failureMessage ??
        "This UI is too large to generate in one pass. Try fewer fields, then generate again.",
      code: "failed",
    };
  }
  if (text.includes("no output")) {
    return {
      $genError: noOutputMessage ?? "Generation finished without a UI. Try a simpler description.",
      code: "noOutput",
    };
  }
  const status = upstreamStatus(err);
  if (status === 429 || status === 503 || status === 529) {
    return {
      $genError: "The assistant is busy right now. Wait a minute, then try again.",
      code: "busy",
    };
  }
  return {
    $genError:
      failureMessage ??
      "Generation failed before a UI came back. Your prompt is still here — try again.",
    code: "failed",
  };
}

/** HTTP status of the upstream model call, read from the error, its cause, or a retry error's lastError. */
function upstreamStatus(err: unknown): number | undefined {
  for (let e: unknown = err, i = 0; e instanceof Error && i < 4; i++) {
    const r = e as Error & { statusCode?: unknown; status?: unknown; lastError?: unknown };
    const code = r.statusCode ?? r.status;
    // toError's own 502 is ours, not the upstream's.
    if (typeof code === "number" && e.message !== "Generation failed upstream") return code;
    // ai's AI_RetryError carries the final attempt's error here, with no cause.
    e = r.lastError instanceof Error ? r.lastError : e.cause;
  }
  return undefined;
}

/** Name of the innermost error, so logs say what failed rather than our wrapper. */
function innermostErrorClass(err: unknown): string {
  let e: unknown = err;
  while (e instanceof Error && e.cause instanceof Error) e = e.cause;
  return e instanceof Error ? e.name : typeof e;
}

function toError(err: unknown): Error & { statusCode: number } {
  return Object.assign(new Error("Generation failed upstream", { cause: err }), {
    statusCode: 502,
  });
}

/**
 * Factory for gen streaming routes. Owns: Zod parsing + 400 error, auth preHandler,
 * stream headers, protocol framing (text/plain or NDJSON), and cost logging.
 *
 * A route declaration becomes:
 *   fastify.register(createGenRoute({ path, rateLimit, schema, streamFormat, maxSteps, getTools }))
 */
export function createGenRoute<TSchema extends z.ZodType>(
  config: GenRouteConfig<TSchema>
): FastifyPluginAsync {
  const { path, costLogLabel, rateLimit, schema, streamFormat, maxSteps, getTools } = config;
  const defaultSerializeEvent = config.serializeEvent ?? ((event: GenStreamEvent) => event);

  const contentType =
    streamFormat === "text" ? "text/plain; charset=utf-8" : "application/x-ndjson; charset=utf-8";

  return async (fastify) => {
    // Per-identity cap enforced by hand after requireAuth: a route-level
    // `config.rateLimit` runs at onRequest, before request.user exists, so its
    // keyGenerator always fell back to the IP. createRateLimit bypasses the
    // plugin's one-limiter-per-request flag, so the service-wide limiter keeps
    // covering the anonymous surface.
    const identityLimiter = fastify.createRateLimit({
      max: rateLimit.max,
      timeWindow: rateLimit.timeWindow,
      keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
    });

    const enforceIdentityLimit: preHandlerAsyncHookHandler = async (request, reply) => {
      const limit = await identityLimiter(request);
      if (limit.isAllowed || !limit.isExceeded) return;

      reply.header("Retry-After", limit.ttlInSeconds);
      return reply
        .code(429)
        .send(
          createProblemDetails(
            429,
            "Too Many Requests",
            `Rate limit exceeded. Retry after ${limit.ttlInSeconds} seconds.`
          )
        );
    };

    // Two-level daily spend ceiling (#7234, #12946), ordered after requireAuth and
    // the identity limiter so anonymous and per-user refusals keep their own answers:
    // 1) Per-venue daily cap (when request carries venueId) so one busy venue never
    //    503s other venues.
    // 2) Global platform circuit breaker across all venues and unscoped routes.
    const enforceSpendCeiling: preHandlerAsyncHookHandler = async (request, reply) => {
      const ceilingUsd = getGenDailyCeilingUsd();
      const ceilingMicroUsd = Math.round(ceilingUsd * 1_000_000);
      const venueBody = VenueSpendBodySchema.safeParse(request.body);
      const venueId = venueBody.success ? venueBody.data.venueId : undefined;
      const venueCeilingUsd = getGenVenueDailyCeilingUsd();
      const venueCeilingMicroUsd = Math.round(venueCeilingUsd * 1_000_000);
      const retryAfter = secondsUntilNextWindow();

      let spend;
      let venueSpend;
      try {
        if (isSpendTrackingDegraded()) throw new Error("usage writes are failing");
        [spend, venueSpend] = await Promise.all([
          getGenSpendToday(),
          venueId ? getGenVenueSpendToday(venueId) : Promise.resolve(undefined),
        ]);
      } catch (err) {
        // Unknown spend must not read as zero spend: fail closed.
        request.log.error({ err }, "gen spend ceiling: counter unreadable, refusing");
        reply.header("Retry-After", retryAfter);
        return reply
          .code(503)
          .send(
            createProblemDetails(
              503,
              "Service Unavailable",
              "Generation is temporarily unavailable.",
              "urn:mbe:problem:gen-spend-ceiling-unavailable"
            )
          );
      }

      if (venueId && venueSpend && venueSpend.costMicroUsd >= venueCeilingMicroUsd) {
        request.log.warn(
          {
            scope: "venue",
            venueId,
            window: new Date().toISOString().slice(0, 10),
            ceilingUsd: venueCeilingUsd,
            accumulatedUsd: venueSpend.costMicroUsd / 1_000_000,
            generations: venueSpend.generations,
          },
          "gen venue spend ceiling reached, refusing generation"
        );
        reply.header("Retry-After", retryAfter);
        return reply
          .code(503)
          .send(
            createProblemDetails(
              503,
              "Venue Spend Ceiling Reached",
              `This venue's daily generation ceiling has been reached. Retry after ${retryAfter} seconds.`,
              "urn:mbe:problem:gen-spend-ceiling-reached"
            )
          );
      }

      if (spend.costMicroUsd < ceilingMicroUsd) return;

      request.log.warn(
        {
          scope: "global",
          window: new Date().toISOString().slice(0, 10),
          ceilingUsd,
          accumulatedUsd: spend.costMicroUsd / 1_000_000,
          generations: spend.generations,
        },
        "gen spend ceiling reached, refusing generation"
      );
      reply.header("Retry-After", retryAfter);
      return reply
        .code(503)
        .send(
          createProblemDetails(
            503,
            "Service Spend Ceiling Reached",
            `The service's daily generation ceiling has been reached. Retry after ${retryAfter} seconds.`,
            "urn:mbe:problem:gen-spend-ceiling-reached"
          )
        );
    };

    fastify.post(
      path,
      {
        preValidation: requireAuth,
        preHandler: [enforceIdentityLimit, enforceSpendCeiling],
      },
      async (request, reply) => {
        const parseResult = schema.safeParse(request.body);
        if (!parseResult.success) {
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                (parseResult.error as z.ZodError).issues.map((i) => i.message).join(", ")
              )
            );
        }

        const parsed = parseResult.data;
        // Optional and best-effort: a missing or malformed id only loses the grouping.
        const conversationId = conversationIdFromBody(request.body);

        const preflightLines =
          streamFormat === "ndjson" ? await config.preflight?.(request, parsed) : undefined;
        if (preflightLines) {
          applyStreamHeaders(reply, contentType);
          return reply.send(preflightLines.map((line) => JSON.stringify(line) + "\n").join(""));
        }

        const messages = config.toMessages
          ? config.toMessages(parsed)
          : (parsed as { messages: GenMessages }).messages;

        const systemPrompt = config.getSystemPrompt
          ? await config.getSystemPrompt(parsed, SYSTEM_PROMPT, request)
          : (config.systemPrompt ?? SYSTEM_PROMPT);
        const cacheKey =
          config.isCacheable && streamFormat === "ndjson"
            ? genSpecCacheKey({
                route: path,
                messages,
                modelId: GEN_MODEL_ID,
                // The prompt the runner really sends, which depends on the render mode.
                systemPrompt: genRunnerSystemPrompt({
                  systemPrompt,
                  provider: GEN_PROVIDER,
                  toolChoice: config.toolChoice,
                }),
                maxOutputTokens: GEN_MAX_OUTPUT_TOKENS,
              })
            : undefined;

        if (cacheKey) {
          // Cache trouble must never fail a request: fall through to the model.
          const cached = await getCachedSpec(cacheKey).catch((err: unknown) => {
            request.log.warn({ err }, "gen spec cache read failed");
            return null;
          });
          if (cached) {
            applyStreamHeaders(reply, contentType);
            return reply.send(
              new ReadableStream({
                start(controller) {
                  // Same leading blank line a miss writes, so a hit is byte-identical.
                  controller.enqueue(encoder.encode("\n"));
                  for (const line of cached) {
                    controller.enqueue(encoder.encode(JSON.stringify(line) + "\n"));
                  }
                  controller.close();
                },
              })
            );
          }
        }

        const startedAt = Date.now();
        let firstEventAt: number | undefined;
        let elementCount = 0;
        const markEmitted = () => {
          firstEventAt ??= Date.now();
          elementCount += 1;
        };
        const telemetry = (finishReason: string) => ({
          ttftMs: firstEventAt === undefined ? 0 : firstEventAt - startedAt,
          durationMs: Date.now() - startedAt,
          elementCount,
          finishReason,
        });

        const tools = await getTools(request, parsed);
        const getActiveTools = config.getActiveTools
          ? await config.getActiveTools(parsed, request)
          : undefined;
        if (getActiveTools) {
          // Chars sent on step 1, so growth shows in the logs beside the cost line (#11378).
          await logGenRequestSize(
            request.log,
            costLogLabel,
            systemPrompt,
            tools,
            getActiveTools([])
          );
        }
        // A run that errors before onFinish still consumed tokens: charge the worst case.
        let usageReported = false;
        const chargeIfUnreported = async (finishReason = "error") => {
          if (usageReported) return;
          // Claim the charge first so a late onFinish cannot charge the run twice.
          usageReported = true;
          // onFinish never logged this run, so the cost line is emitted here, zeroed.
          logGenCost(request.log, {
            userId: request.user?.id,
            modelId: GEN_MODELS[activeProvider],
            usage: {},
            label: costLogLabel,
            telemetry: telemetry(finishReason),
          });
          const failedCost = failedGenCostMicroUsd(activeProvider);
          await config.onRunCost?.(request, failedCost);
          const venueId = venueIdOf(parsed);
          await (venueId
            ? trackGenSpend(failedCost, request.log, venueId)
            : trackGenSpend(failedCost, request.log));
        };
        // Fired when the client disconnects (the response stream is cancelled),
        // so the model call stops instead of spending tokens nobody will read.
        const clientGone = new AbortController();
        let activeProvider = GEN_PROVIDER;
        // The other vendor, when its key is set: an outage or quota at one is not shared (#11378).
        const fallbackProvider = genFallbackProvider(GEN_PROVIDER);
        const makeRunner = (provider: GenProviderId, modelId: string) => {
          let attemptUsageReported = false;
          return createGenRunner({
            systemPrompt,
            provider,
            modelId,
            maxOutputTokens: GEN_MAX_OUTPUT_TOKENS,
            telemetryFunctionId: costLogLabel,
            maxSteps,
            ...(getActiveTools ? { getActiveTools } : {}),
            toolChoice: config.toolChoice,
            failOnToolError: config.failOnToolError,
            onFinish: async ({ usage, providerMetadata, finishReason }) => {
              // Each provider attempt is billed independently, including a failed primary.
              if (attemptUsageReported) return;
              attemptUsageReported = true;
              usageReported = true;
              logGenCost(request.log, {
                userId: request.user?.id,
                modelId,
                usage,
                providerMetadata,
                label: costLogLabel,
                telemetry: telemetry(finishReason ?? "unknown"),
              });
              const costMicroUsd = genCostMicroUsd(usage, providerMetadata, provider);
              await config.onRunCost?.(request, costMicroUsd);
              const venueId = venueIdOf(parsed);
              await (venueId
                ? trackGenSpend(costMicroUsd, request.log, venueId)
                : trackGenSpend(costMicroUsd, request.log));
            },
          });
        };
        const primaryRunner = makeRunner(GEN_PROVIDER, GEN_MODEL_ID);
        const fallbackRunner = fallbackProvider
          ? makeRunner(fallbackProvider, GEN_MODELS[fallbackProvider])
          : undefined;
        const runner = {
          async run(
            inputMessages: typeof messages,
            inputTools: typeof tools,
            onEvent: (event: GenStreamEvent) => Promise<void>,
            signal?: AbortSignal,
            onTrace?: (traceId: string) => void
          ) {
            await withGenRunSpan(
              {
                functionId: costLogLabel,
                conversationId,
                userId: request.user?.id,
                venueId: venueIdOf(parsed),
              },
              async (replyTraceId) => {
                if (replyTraceId) onTrace?.(replyTraceId);
                let emittedEvent = false;
                const scorer = createTurnScorer();
                const trackEvent: (event: GenStreamEvent) => Promise<void> = async (event) => {
                  emittedEvent = true;
                  scorer.observe(event);
                  await onEvent(event);
                };
                const traceId = trace.getActiveSpan()?.spanContext().traceId;
                try {
                  activeProvider = GEN_PROVIDER;
                  try {
                    await primaryRunner.run(inputMessages, inputTools, trackEvent, signal);
                  } catch (err) {
                    if (!fallbackRunner || emittedEvent || signal?.aborted) throw err;
                    if (!usageReported) {
                      // The failed primary may have consumed tokens without an onFinish callback.
                      const failedCost = failedGenCostMicroUsd(GEN_PROVIDER);
                      await config.onRunCost?.(request, failedCost);
                      const venueId = venueIdOf(parsed);
                      await (venueId
                        ? trackGenSpend(failedCost, request.log, venueId)
                        : trackGenSpend(failedCost, request.log));
                    }
                    activeProvider = fallbackProvider!;
                    scorer.markFallback();
                    // A primary onFinish without output must not suppress charging the fallback attempt.
                    usageReported = false;
                    request.log.warn(
                      { err, primaryProvider: GEN_PROVIDER, fallbackProvider },
                      "gen primary failed before first event; trying fallback"
                    );
                    await fallbackRunner.run(inputMessages, inputTools, trackEvent, signal);
                  }
                } finally {
                  await scorer.flush(
                    traceId && !/^0+$/.test(traceId) ? traceId : undefined,
                    request.log
                  );
                }
              }
            );
          },
        };

        applyStreamHeaders(reply, contentType);

        if (streamFormat === "text") {
          const textStream = new ReadableStream<string>({
            async start(controller) {
              let emitted = false;
              try {
                await runner.run(
                  messages,
                  tools,
                  async (event) => {
                    if (clientGone.signal.aborted) return;
                    if (event.type === "text" && event.content.length > 0) {
                      emitted = true;
                      markEmitted();
                      controller.enqueue(event.content);
                    }
                  },
                  clientGone.signal
                );
                if (clientGone.signal.aborted) {
                  await chargeIfUnreported("aborted");
                  return;
                }
                if (!emitted) throw emptyOutputError();
                controller.close();
              } catch (err) {
                if (clientGone.signal.aborted) {
                  await chargeIfUnreported("aborted");
                  return;
                }
                // Error the stream — closing here would turn an upstream
                // failure (e.g. 529/401) into an empty-looking 200.
                request.log.error({ err }, "gen stream failed");
                await chargeIfUnreported();
                controller.error(toError(err));
              }
            },
            cancel() {
              clientGone.abort();
            },
          });
          return reply.send(createSanitizedStream(textStream));
        }

        // ndjson: encode each event as a JSON line.
        // A blank line goes out immediately and every 10s. DigitalOcean's
        // gateway answers 504 when a request sits with no bytes (the model
        // thinks, then emits one tool call). Blank lines are not elements.
        // Once any byte is flushed the status is committed, so a later failure
        // is a `$genError` line the client throws on — not a silent 200.
        const serializeEvent = config.createEventSerializer?.(parsed) ?? defaultSerializeEvent;
        // Shared with cancel(): once the client is gone nothing may touch the controller.
        let closed = false;
        let pulse: ReturnType<typeof setInterval> | undefined;
        const ndjsonStream = new ReadableStream({
          async start(controller) {
            let emitted = false;
            let writes = NO_WRITE;
            let sent = false;
            const lines: unknown[] = [];
            const write = (bytes: Uint8Array) => {
              if (closed) return;
              try {
                controller.enqueue(bytes);
                sent = true;
              } catch {
                // The stream closed under us (client gone): a late write is dropped,
                // never thrown — from the pulse's setInterval it would be uncaught.
                closed = true;
                clearInterval(pulse);
              }
            };
            write(encoder.encode("\n"));
            pulse = setInterval(() => write(encoder.encode("\n")), 10_000);
            const end = (errorLine?: string) => {
              if (closed) return;
              closed = true;
              clearInterval(pulse);
              if (errorLine !== undefined) controller.enqueue(encoder.encode(errorLine));
              controller.close();
            };
            try {
              await runner.run(
                messages,
                tools,
                async (event) => {
                  const line = serializeEvent(event);
                  writes = trackWrite(writes, event, line === undefined);
                  if (line === undefined) return;
                  if (isVisibleGenEvent(event)) emitted = true;
                  markEmitted();
                  lines.push(line);
                  write(encoder.encode(JSON.stringify(line) + "\n"));
                },
                clientGone.signal,
                // Written here, not through onEvent: it is not reply content and is never cached.
                (traceId) => {
                  if (config.emitTraceId) {
                    write(encoder.encode(JSON.stringify({ type: "trace", traceId }) + "\n"));
                  }
                }
              );
              // An aborted run is partial: charge it, never cache it.
              if (clientGone.signal.aborted) {
                await chargeIfUnreported("aborted");
                return;
              }
              if (!emitted) throw emptyOutputError();
              // Only a run that finished cleanly reaches here: errors and the
              // maxOutputTokens truncation both throw out of runner.run above.
              if (cacheKey && config.isCacheable?.(lines)) {
                await putCachedSpec(cacheKey, lines).catch((err: unknown) => {
                  request.log.warn({ err }, "gen spec cache write failed");
                });
              }
              end();
            } catch (err) {
              if (clientGone.signal.aborted) {
                await chargeIfUnreported("aborted");
                return;
              }
              request.log.error(
                {
                  err,
                  provider: activeProvider,
                  step: elementCount === 0 ? "before-first-event" : `after-${elementCount}-events`,
                  errorClass: innermostErrorClass(err),
                  upstreamStatus: upstreamStatus(err),
                },
                "gen stream failed"
              );
              await chargeIfUnreported();
              if (!sent) {
                closed = true;
                clearInterval(pulse);
                controller.error(toError(err));
                return;
              }
              end(JSON.stringify(writeWarning(writes) ?? generationFailure(err, config)) + "\n");
            } finally {
              clearInterval(pulse);
            }
          },
          cancel() {
            // Fastify cancels the reader when the client disconnects.
            closed = true;
            clearInterval(pulse);
            clientGone.abort();
          },
        });
        return reply.send(ndjsonStream);
      }
    );
  };
}
