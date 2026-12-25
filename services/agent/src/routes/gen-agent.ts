import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { ToolSet } from "ai";
import { activeToolNames, createLoadToolsTool, LOAD_TOOLS } from "./gen-agent-tool-groups.js";
/// <reference types="@fastify/rate-limit" />
// eslint-disable-next-line no-restricted-imports -- agent tools call reservation API on behalf of authenticated user
import { createApiClient } from "@mbe/api-client";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import { z } from "zod";
import {
  CHAT_FOCUS_KINDS,
  CHAT_PAGE_NAMES,
  buildAgentSystemPrompt,
  buildDynamicAgentContext,
  buildStaticAgentPrompt,
  chatComponentReference,
  type AgentPromptContext,
} from "./gen-agent-prompt.js";
import type { SplitSystemPrompt } from "./gen-stream.js";
import { createAgentTools } from "./gen-agent-tools.js";
import { describeFields, type ProposalContext } from "./gen-field-descriptors.js";
import type { DescribeProposal } from "./gen-proposal-context.js";
import { prismaConfirmedRunStore } from "../services/gen-confirmed-run-store.js";
import { createConfirmedRuns, type ConfirmedRunStore } from "./gen-confirmed-runs.js";
import { createGenRoute } from "./gen-route-factory.js";
import {
  GEN_WRITE_TOOL_NAMES,
  resultReportsFailure,
  resultReportsUnsureSave,
  resultReportsWontResend,
  savedOfResult,
} from "./gen-runner.js";
import { outcomeOfResult } from "./gen-write-outcome.js";
import type { UndoReport } from "./gen-undo-window.js";
import type { ApiClient, SavedSteps } from "./gen-tool-support.js";
import type { UndoTokenStore } from "../lib/gen-undo-store.js";
import { formatConfirmSummary } from "./gen-confirm-summary.js";
import { prismaAgentMemoryRepository } from "../services/agent-memory-repository.js";
import {
  AUTONOMY_TASK_TYPES,
  isWriteToolAllowed,
  type AutonomySettingsMap,
} from "../services/agent-autonomy-policy.js";
import {
  prismaAgentAutonomyRepository,
  type AgentAutonomyRepository,
} from "../services/agent-autonomy-repository.js";
import {
  prismaChatConversationRepository,
  type ChatConversationRepository,
} from "../services/chat-conversation-repository.js";
import {
  extractEntitiesFromToolResult,
  type RecentEntity,
} from "../services/chat-recent-entities.js";
import { agentApiOrigin, readsVenue } from "./venue-access.js";
import {
  createCodeModeTool,
  isCodeModeEnabled,
  type CreateCodeModeToolOptions,
} from "./gen-agent-code-mode.js";

const API_PREFIX = "/api";
export const CONFIRM_PATH = `${API_PREFIX}/gen/agent/confirm`;
/** Direct confirm is fast and user-triggered; cap per user. */
export const CONFIRM_RATE_LIMIT = { max: 60, timeWindow: "1 minute" } as const;

export { agentApiOrigin };

/**
 * The api-client the chat tools write through: the caller's own token, plus
 * `x-acted-via: agent` so the reservations service stamps each change as the
 * agent acting on behalf of that staff member (#12050).
 */
export function createAgentApiClient(token: string | null) {
  return createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
    defaultHeaders: { "x-acted-via": "agent" },
  });
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isLocale(value: string): boolean {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

const ActionConfirmSchema = z.object({
  actionId: z.string().min(1).max(128),
  toolName: z.enum(GEN_WRITE_TOOL_NAMES),
  toolInput: z.record(z.string(), z.unknown()),
});

const GenAgentBodySchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string(),
    })
  ),
  /** The venue selected in the app; every venue-scoped tool is pinned to it. */
  venueId: z.string().min(1).max(64).optional(),
  /** The venue's IANA time zone, so "tonight" resolves to the venue's date. */
  timeZone: z
    .string()
    .max(64)
    .refine(isTimeZone, { message: "timeZone must be an IANA time zone" })
    .optional(),
  /**
   * The dashboard's BCP 47 locale, for the venue-local date and time reservation
   * reads carry for the model to quote (#10979). A tag that doesn't fit is
   * dropped (en-US) rather than refusing the whole message.
   */
  locale: z.string().max(16).refine(isLocale).optional().catch(undefined),
  /**
   * The page the chat was opened on, and the record and date it shows (#7924).
   * The app sends them from its URL; a value that doesn't fit is dropped rather
   * than refusing the whole message.
   */
  page: z.enum(CHAT_PAGE_NAMES).optional().catch(undefined),
  focus: z
    .object({ kind: z.enum(CHAT_FOCUS_KINDS), id: z.string().regex(/^[\w-]{1,64}$/) })
    .optional()
    .catch(undefined),
  focusDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  /** When true, skips loading and saving chat memory notes and recent entities (#12055, #12945). */
  incognito: z.boolean().optional(),
  /** Optional saved conversation id for reading/updating recentEntities (#12945). */
  conversationId: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .optional()
    .catch(undefined),
  /**
   * Present on the resend after the user clicks Confirm on an action_request.
   * Carries the exact toolName + toolInput the user saw: the confirmation gate
   * (gen-agent-tools.ts) executes that input verbatim, at most once.
   */
  actionConfirm: ActionConfirmSchema.optional(),
});

const GenConfirmBodySchema = z.object({
  actionConfirm: ActionConfirmSchema,
  venueId: z.string().min(1).max(64).optional(),
  timeZone: z
    .string()
    .max(64)
    .refine(isTimeZone, { message: "timeZone must be an IANA time zone" })
    .optional(),
  locale: z.string().max(16).refine(isLocale).optional().catch(undefined),
  focus: z
    .object({ kind: z.enum(CHAT_FOCUS_KINDS), id: z.string().regex(/^[\w-]{1,64}$/) })
    .optional()
    .catch(undefined),
  conversationId: z.string().min(1).max(128).optional().catch(undefined),
  incognito: z.boolean().optional(),
});

/** Declared for the route contract (ADR-068); Zod enforces full validation and fieldErrors. */
const CONFIRM_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    actionConfirm: {
      type: "object",
      properties: {
        actionId: { type: "string", minLength: 1, maxLength: 128 },
        toolName: { type: "string", minLength: 1 },
        toolInput: { type: "object", additionalProperties: true },
      },
      required: ["actionId", "toolName", "toolInput"],
    },
    venueId: { type: "string", minLength: 1, maxLength: 64 },
    timeZone: { type: "string", maxLength: 64 },
    locale: { type: "string", maxLength: 16 },
    focus: {
      type: "object",
      properties: {
        kind: { type: "string" },
        id: { type: "string" },
      },
      additionalProperties: true,
    },
    conversationId: { type: "string", minLength: 1, maxLength: 128 },
    incognito: { type: "boolean" },
  },
  required: ["actionConfirm"],
  additionalProperties: true,
} as const;

export interface GenAgentConfirmOptions {
  /** Test seam: api-client factory for the caller's token. */
  readonly createApi?: (token: string | null) => ApiClient;
  /** Test seam: durable idempotency store (defaults to prismaConfirmedRunStore). */
  readonly confirmedRunStore?: ConfirmedRunStore | undefined;
  /** Test seam: per-task autonomy repository. */
  readonly autonomyRepository?: Pick<AgentAutonomyRepository, "get">;
  /** Test seam: conversation repository for recording confirmed outcomes. */
  readonly conversationRepository?: Pick<ChatConversationRepository, "append">;
  /** Test seam: snapshot-backed undo token store. */
  readonly undoStore?: UndoTokenStore;
}

type GenAgentPromptInput = Pick<
  AgentPromptContext,
  | "venueId"
  | "timeZone"
  | "page"
  | "focus"
  | "focusDate"
  | "memoryNotes"
  | "latestUserMessage"
  | "incognito"
  | "autonomy"
  | "recentEntities"
> & {
  readonly actionConfirm?: { readonly toolName: string } | undefined;
};

function agentPromptContext(
  parsed: GenAgentPromptInput,
  catalogPrompt: string
): AgentPromptContext {
  return {
    venueId: parsed.venueId,
    timeZone: parsed.timeZone,
    page: parsed.page,
    focus: parsed.focus,
    focusDate: parsed.focusDate,
    memoryNotes: parsed.memoryNotes,
    latestUserMessage: parsed.latestUserMessage,
    incognito: parsed.incognito,
    autonomy: parsed.autonomy,
    recentEntities: parsed.recentEntities,
    confirmedTool: parsed.actionConfirm?.toolName,
    now: new Date(),
    catalogPrompt: chatComponentReference(catalogPrompt),
  };
}

/**
 * The chat's system prompt split into a cache-stable static prefix and a
 * volatile per-request dynamic suffix (#12941).
 */
export function genAgentSystemPromptParts(
  parsed: GenAgentPromptInput,
  catalogPrompt: string
): SplitSystemPrompt {
  const ctx = agentPromptContext(parsed, catalogPrompt);
  return {
    staticPrefix: buildStaticAgentPrompt(ctx),
    dynamicContext: buildDynamicAgentContext(ctx),
  };
}

/** The chat's system prompt: assistant guidance plus the component list only. */
export function genAgentSystemPrompt(parsed: GenAgentPromptInput, catalogPrompt: string): string {
  return buildAgentSystemPrompt(agentPromptContext(parsed, catalogPrompt));
}

/** The chat's tool set: every domain tool plus load_tools (and run_venue_query when BOT_CODE_MODE_ENABLED=true). */
export function genAgentTools(tools: ToolSet, codeMode?: CreateCodeModeToolOptions): ToolSet {
  return {
    ...tools,
    ...(codeMode && isCodeModeEnabled() ? createCodeModeTool(codeMode) : {}),
    [LOAD_TOOLS]: createLoadToolsTool(),
  };
}

/** Wraps tool execute handlers to persist extracted entities onto the conversation ledger (#12945). */
export function withEntityLedger(
  tools: ToolSet,
  onEntities: (entities: readonly RecentEntity[]) => Promise<void>
): ToolSet {
  // Serialize merges per request so parallel tool calls never lose updates under concurrent writes.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (entities: readonly RecentEntity[]): Promise<void> => {
    const next = queue.then(() => onEntities(entities));
    queue = next.catch(() => {});
    return next;
  };
  const wrapped: ToolSet = {};
  for (const [name, definition] of Object.entries(tools)) {
    const originalExecute = definition?.execute;
    if (!definition || !originalExecute) {
      wrapped[name] = definition!;
      continue;
    }
    wrapped[name] = {
      ...definition,
      execute: async (input: never, ctx: never) => {
        const result = await originalExecute(input, ctx);
        const extracted = extractEntitiesFromToolResult(name, result);
        if (extracted.length > 0) {
          await enqueue(extracted);
        }
        return result;
      },
    } as ToolSet[string];
  }
  return wrapped;
}

const confirmedRuns = createConfirmedRuns(undefined, prismaConfirmedRunStore);
const autonomyPerRequest = new WeakMap<FastifyRequest, Promise<AutonomySettingsMap | undefined>>();
const venueAccessPerRequest = new WeakMap<FastifyRequest, Promise<boolean>>();

function bearerToken(request: FastifyRequest | undefined): string | null {
  const authHeader = request?.headers.authorization;
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
}

function loadRequestVenueAccess(
  request: FastifyRequest | undefined,
  venueId: string | undefined
): Promise<boolean> {
  const token = bearerToken(request);
  if (!request || !venueId || !token) return Promise.resolve(false);
  const existing = venueAccessPerRequest.get(request);
  if (existing) return existing;
  const promise = readsVenue(token, venueId).catch((err: unknown) => {
    request.log.warn({ err, venueId }, "failed to verify venue access for scoped agent context");
    return false;
  });
  venueAccessPerRequest.set(request, promise);
  return promise;
}

function failClosedObserveAutonomy(): AutonomySettingsMap {
  return Object.fromEntries(
    AUTONOMY_TASK_TYPES.map((taskType) => [taskType, "observe" as const])
  ) as AutonomySettingsMap;
}

function loadRequestAutonomy(
  request: FastifyRequest | undefined,
  venueId: string | undefined
): Promise<AutonomySettingsMap | undefined> {
  if (!request || !venueId || !request.user?.id || !process.env.DATABASE_URL) {
    return Promise.resolve(undefined);
  }
  const existing = autonomyPerRequest.get(request);
  if (existing) return existing;
  const userId = request.user.id;
  const promise = prismaAgentAutonomyRepository.get(userId, venueId).catch((err: unknown) => {
    request.log.warn(
      { err },
      "failed to load agent autonomy settings; failing closed to observe-only"
    );
    return failClosedObserveAutonomy();
  });
  autonomyPerRequest.set(request, promise);
  return promise;
}

function extractFieldErrors(output: unknown): Record<string, string> | undefined {
  const errors = (output as { fieldErrors?: unknown } | null | undefined)?.fieldErrors;
  if (typeof errors !== "object" || errors === null) return undefined;
  const entries = Object.entries(errors as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string"
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function extractSavedSteps(output: unknown): SavedSteps | undefined {
  if (savedOfResult(output) === undefined) return undefined;
  const steps = (output as { savedSteps?: unknown } | null | undefined)?.savedSteps;
  return typeof steps === "object" && steps !== null ? steps : undefined;
}

function extractUndo(output: unknown): UndoReport | undefined {
  const undo = (output as { undo?: unknown } | null | undefined)?.undo;
  return typeof undo === "object" && undo !== null ? (undo as UndoReport) : undefined;
}

async function lookupProposalContext(
  toolDef: unknown,
  toolName: string,
  input: unknown
): Promise<ProposalContext | undefined> {
  const describe = (toolDef as { describeProposal?: DescribeProposal } | undefined)
    ?.describeProposal;
  if (!describe) return undefined;
  try {
    return await describe(toolName, input);
  } catch {
    return undefined;
  }
}

/**
 * Direct confirmation endpoint (`POST /api/gen/agent/confirm`, #12940).
 * Executes a user-confirmed ProposalCard action directly with **0 LLM invocations**,
 * enforcing auth (caller JWT forwarding), per-task autonomy, Zod schema validation
 * (returning RFC 7807 Problem Details + `fieldErrors` on invalid user edits), and
 * `GenConfirmedRun` idempotency.
 */
export const genAgentConfirmRoutes: FastifyPluginAsync<GenAgentConfirmOptions> = async (
  fastify,
  options
) => {
  const createApi = options.createApi ?? createAgentApiClient;
  const runOnceFactory =
    "confirmedRunStore" in options
      ? createConfirmedRuns(undefined, options.confirmedRunStore)
      : confirmedRuns;
  const autonomyRepo = options.autonomyRepository ?? prismaAgentAutonomyRepository;
  const hasCustomAutonomy = options.autonomyRepository !== undefined;
  const conversationRepo = options.conversationRepository ?? prismaChatConversationRepository;
  const hasCustomConversations = options.conversationRepository !== undefined;

  const limiter = fastify.createRateLimit({
    ...CONFIRM_RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
  });

  fastify.post(
    CONFIRM_PATH,
    {
      schema: { body: CONFIRM_BODY_JSON_SCHEMA },
      preHandler: [
        requireAuth,
        async (request, reply) => {
          const limit = await limiter(request);
          if (limit.isAllowed || !limit.isExceeded) return;
          reply.header("Retry-After", limit.ttlInSeconds);
          return reply
            .code(429)
            .type("application/problem+json")
            .send(
              createProblemDetails(
                429,
                "Too Many Requests",
                "Too many confirmation requests. Wait a moment."
              )
            );
        },
      ],
    },
    async (request, reply) => {
      const parseResult = GenConfirmBodySchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply
          .code(400)
          .type("application/problem+json")
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              parseResult.error.issues.map((i) => i.message).join(", "),
              request.url
            )
          );
      }

      const authHeader = request.headers.authorization;
      const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!token) {
        return reply
          .code(401)
          .type("application/problem+json")
          .send(createProblemDetails(401, "Unauthorized", "Authentication required.", request.url));
      }

      const parsed = parseResult.data;
      const confirmed = parsed.actionConfirm;
      const userId = request.user?.id;

      let autonomy: AutonomySettingsMap | undefined;
      if (parsed.venueId && userId && (hasCustomAutonomy || process.env.DATABASE_URL)) {
        try {
          autonomy = await autonomyRepo.get(userId, parsed.venueId);
        } catch (err) {
          request.log.warn(
            { err },
            "failed to load agent autonomy settings; failing closed with 503"
          );
          return reply
            .code(503)
            .type("application/problem+json")
            .send(
              createProblemDetails(
                503,
                "Service Unavailable",
                "Could not verify autonomy settings right now. Please try again.",
                request.url
              )
            );
        }
      }

      if (autonomy && !isWriteToolAllowed(confirmed.toolName, autonomy)) {
        request.log.info(
          { toolName: confirmed.toolName, venueId: parsed.venueId },
          "direct confirm blocked by per-task autonomy policy"
        );
        return reply
          .code(403)
          .type("application/problem+json")
          .send(
            createProblemDetails(
              403,
              "Forbidden",
              "Your autonomy setting for this task does not allow executing changes from chat.",
              "/errors/permission-denied"
            )
          );
      }

      const api = createApi(token);
      const runOnce = runOnceFactory(
        JSON.stringify([userId, parsed.venueId, confirmed.toolName, confirmed.actionId])
      );

      const tools = createAgentTools(request.log, api, {
        confirmedAction: confirmed,
        runOnce,
        venueId: parsed.venueId,
        userId,
        timeZone: parsed.timeZone,
        locale: parsed.locale,
        floorPlanId: parsed.focus?.kind === "floorPlan" ? parsed.focus.id : undefined,
        incognito: parsed.incognito,
        autonomy,
        undoStore: options.undoStore,
      });

      const writeTool = tools[confirmed.toolName];
      if (!writeTool?.execute) {
        return reply
          .code(400)
          .type("application/problem+json")
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Unknown write tool "${confirmed.toolName}".`,
              request.url
            )
          );
      }

      const result = await writeTool.execute(confirmed.toolInput as never, {
        toolCallId: confirmed.actionId,
        messages: [],
        abortSignal: undefined,
        context: undefined as never,
      });

      const fieldErrors = extractFieldErrors(result);
      if (fieldErrors) {
        const proposalContext = await lookupProposalContext(
          writeTool,
          confirmed.toolName,
          confirmed.toolInput
        );
        const fields = describeFields(
          confirmed.toolName,
          (writeTool as { inputSchema?: unknown }).inputSchema,
          confirmed.toolInput,
          undefined,
          fieldErrors,
          proposalContext
        );
        const detail =
          typeof (result as { error?: unknown }).error === "string"
            ? (result as { error: string }).error
            : "The confirmed action's parameters are invalid. Nothing was changed.";
        return reply
          .code(400)
          .type("application/problem+json")
          .send({
            ...createProblemDetails(
              400,
              "Invalid Action Parameters",
              detail,
              "/errors/invalid-action-input"
            ),
            fieldErrors,
            ...(fields ? { fields } : {}),
            toolInput: confirmed.toolInput,
          });
      }

      const failed = resultReportsFailure(result);
      const unsure = resultReportsUnsureSave(result);
      const wontResend = resultReportsWontResend(result);
      const saved = savedOfResult(result);
      const savedSteps = extractSavedSteps(result);
      const unchanged = (result as { unchanged?: unknown } | null)?.unchanged === true;
      const outcome = outcomeOfResult(result) ?? (failed ? "refused" : "saved");
      const undo = extractUndo(result);
      const undoToken = undo && "changeId" in undo ? undo.changeId : undefined;
      const undoableUntil = undo && "expiresAt" in undo ? undo.expiresAt : undefined;

      const summary = formatConfirmSummary({
        toolName: confirmed.toolName,
        toolInput: confirmed.toolInput,
        result,
        locale: parsed.locale,
        outcome,
        failed,
        unsure,
        unchanged,
      });

      if (
        parsed.conversationId &&
        parsed.venueId &&
        userId &&
        !parsed.incognito &&
        (hasCustomConversations || process.env.DATABASE_URL)
      ) {
        try {
          await conversationRepo.append(
            { id: parsed.conversationId, userId, venueId: parsed.venueId },
            `confirm:${confirmed.actionId}`,
            {
              role: "assistant",
              content: summary,
              toolState: {
                confirmedAction: {
                  actionId: confirmed.actionId,
                  toolName: confirmed.toolName,
                  outcome,
                  ...(undoToken ? { undoToken } : {}),
                  ...(undoableUntil ? { undoableUntil } : {}),
                },
              },
            }
          );
        } catch (err) {
          request.log.warn(
            { err, conversationId: parsed.conversationId, actionId: confirmed.actionId },
            "failed to record confirmed action in conversation history"
          );
        }
      }

      request.log.info(
        {
          toolName: confirmed.toolName,
          actionId: confirmed.actionId,
          venueId: parsed.venueId,
          outcome,
          undoable: Boolean(undoToken),
        },
        "direct confirm completed"
      );

      return {
        ok: !failed,
        outcome,
        toolName: confirmed.toolName,
        actionId: confirmed.actionId,
        summary,
        result,
        ...(undoToken ? { undoToken } : {}),
        ...(undoableUntil ? { undoableUntil } : {}),
        ...(undo ? { undo } : {}),
        ...(failed ? { failed: true as const } : {}),
        ...(unsure ? { unsure: true as const } : {}),
        ...(wontResend ? { wontResend: true as const } : {}),
        ...(unchanged ? { unchanged: true as const } : {}),
        ...(saved !== undefined ? { saved } : {}),
        ...(savedSteps ? { savedSteps } : {}),
      };
    }
  );
};

export const genAgentRoutes = createGenRoute({
  path: "/api/gen/agent",
  costLogLabel: "gen-agent cost log",
  rateLimit: {
    max: 30,
    timeWindow: "1 hour",
  },
  schema: GenAgentBodySchema,
  streamFormat: "ndjson",
  emitTraceId: true,
  // One more than before, for a load_tools step (#11378).
  maxSteps: 6,
  // Chat answers in prose, not a generated UI: the factory default ("no UI
  // produced") reads like onboarding/form-fill copy here (#11043).
  noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
  failureMessage: "I couldn't finish that reply. Try again, or ask for less at once.",
  getSystemPrompt: async (parsed, catalogPrompt, request) => {
    let memoryNotes: readonly { readonly content: string }[] | undefined;
    let recentEntities: readonly RecentEntity[] | undefined;
    if (!parsed.incognito && parsed.venueId && request?.user?.id) {
      const hasVenueAccess = await loadRequestVenueAccess(request, parsed.venueId);
      if (hasVenueAccess) {
        try {
          memoryNotes = await prismaAgentMemoryRepository.list(request.user.id, parsed.venueId);
        } catch (err) {
          request.log.warn({ err }, "failed to load agent memory notes");
        }
        if (parsed.conversationId) {
          try {
            recentEntities = await prismaChatConversationRepository.getRecentEntities({
              id: parsed.conversationId,
              userId: request.user.id,
              venueId: parsed.venueId,
            });
          } catch (err) {
            request.log.warn({ err }, "failed to load conversation recent entities");
          }
        }
      }
    }
    const autonomy = await loadRequestAutonomy(request, parsed.venueId);
    const latestUserMessage = [...parsed.messages]
      .reverse()
      .find((m) => m.role === "user")?.content;
    return genAgentSystemPromptParts(
      { ...parsed, memoryNotes, latestUserMessage, recentEntities, autonomy },
      catalogPrompt
    );
  },
  getActiveTools: async (parsed, request) => {
    const autonomy = await loadRequestAutonomy(request, parsed.venueId);
    return (steps) =>
      activeToolNames(
        {
          page: parsed.page,
          confirmedTool: parsed.actionConfirm?.toolName,
          incognito: parsed.incognito,
          autonomy,
          codeModeEnabled: isCodeModeEnabled(),
          hasVenue: Boolean(parsed.venueId),
        },
        steps
      );
  },
  toMessages: (parsed) =>
    parsed.actionConfirm
      ? [
          ...parsed.messages,
          {
            role: "user" as const,
            content: `I confirm the pending ${parsed.actionConfirm.toolName} action. Execute it now with the confirmed parameters.`,
          },
        ]
      : parsed.messages,
  // On the armed resend the model re-calls the tool being confirmed; emitting
  // its action_request again would pop a stale confirm dialog in the client for
  // a write this request already executes. Other tools' requests still surface.
  // A request carrying a field error is the re-ask after invalid edited input: it must reach the client.
  createEventSerializer: (parsed) => (event) =>
    event.type === "action_request" &&
    event.toolName === parsed.actionConfirm?.toolName &&
    !event.fields?.some((field) => field.error !== undefined)
      ? undefined
      : event,
  getTools: async (request, parsed) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
    const api = createAgentApiClient(token);
    const confirmed = parsed.actionConfirm;
    const hasVenueAccess =
      Boolean(parsed.venueId) && (await loadRequestVenueAccess(request, parsed.venueId));
    const tools = createAgentTools(request.log, api, {
      confirmedAction: confirmed,
      // A resent Confirm must not write twice (#11494).
      runOnce:
        confirmed &&
        confirmedRuns(
          JSON.stringify([request.user?.id, parsed.venueId, confirmed.toolName, confirmed.actionId])
        ),
      venueId: parsed.venueId,
      hasVenueAccess,
      userId: request.user?.id,
      timeZone: parsed.timeZone,
      locale: parsed.locale,
      floorPlanId: parsed.focus?.kind === "floorPlan" ? parsed.focus.id : undefined,
      incognito: parsed.incognito,
      autonomy: await loadRequestAutonomy(request, parsed.venueId),
    });
    const canUseEntityLedger =
      !parsed.incognito &&
      Boolean(parsed.conversationId && parsed.venueId && request.user?.id) &&
      hasVenueAccess;
    const scopedTools = canUseEntityLedger
      ? withEntityLedger(tools, async (entities) => {
          try {
            await prismaChatConversationRepository.mergeRecentEntities(
              {
                id: parsed.conversationId!,
                userId: request.user!.id,
                venueId: parsed.venueId!,
              },
              entities
            );
          } catch (err) {
            request.log.warn({ err }, "failed to persist conversation recent entities");
          }
        })
      : tools;
    return genAgentTools(
      scopedTools,
      isCodeModeEnabled()
        ? {
            api,
            venueId: parsed.venueId,
            timeZone: parsed.timeZone,
            log: request.log,
          }
        : undefined
    );
  },
});
