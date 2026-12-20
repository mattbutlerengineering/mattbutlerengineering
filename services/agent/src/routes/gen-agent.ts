import type { FastifyRequest } from "fastify";
import type { ToolSet } from "ai";
import { activeToolNames, createLoadToolsTool, LOAD_TOOLS } from "./gen-agent-tool-groups.js";
/// <reference types="@fastify/rate-limit" />
// eslint-disable-next-line no-restricted-imports -- agent tools call reservation API on behalf of authenticated user
import { createApiClient } from "@mbe/api-client";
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
import { prismaConfirmedRunStore } from "../services/gen-confirmed-run-store.js";
import { createConfirmedRuns } from "./gen-confirmed-runs.js";
import { createGenRoute } from "./gen-route-factory.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { prismaAgentMemoryRepository } from "../services/agent-memory-repository.js";
import type { AutonomySettingsMap } from "../services/agent-autonomy-policy.js";
import { prismaAgentAutonomyRepository } from "../services/agent-autonomy-repository.js";

const LOCAL_API_ORIGIN = "http://localhost:3000";

/**
 * The origin the agent's api-client calls. api-client paths are absolute
 * (`/api/v1/...`) but prod's API_BASE_URL carries an `/api` suffix, so using it
 * verbatim requested `/api/api/v1/...` and every tool call 404'd. Same rule as
 * service-bootstrap's Swagger server URL: only the origin is used.
 */
export function agentApiOrigin(apiBaseUrl: string | undefined): string {
  if (!apiBaseUrl) return LOCAL_API_ORIGIN;
  try {
    return new URL(apiBaseUrl).origin;
  } catch {
    return LOCAL_API_ORIGIN;
  }
}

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
  /** When true, skips loading and saving chat memory notes (#12055). */
  incognito: z.boolean().optional(),
  /**
   * Present on the resend after the user clicks Confirm on an action_request.
   * Carries the exact toolName + toolInput the user saw: the confirmation gate
   * (gen-agent-tools.ts) executes that input verbatim, at most once.
   */
  actionConfirm: z
    .object({
      actionId: z.string().max(128),
      toolName: z.enum(GEN_WRITE_TOOL_NAMES),
      toolInput: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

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

/** The chat's tool set: every domain tool plus load_tools (chat only, not MCP). */
export function genAgentTools(tools: ToolSet): ToolSet {
  return { ...tools, [LOAD_TOOLS]: createLoadToolsTool() };
}

const confirmedRuns = createConfirmedRuns(undefined, prismaConfirmedRunStore);
const autonomyPerRequest = new WeakMap<FastifyRequest, Promise<AutonomySettingsMap | undefined>>();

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
    request.log.warn({ err }, "failed to load agent autonomy settings");
    return undefined;
  });
  autonomyPerRequest.set(request, promise);
  return promise;
}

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
    if (!parsed.incognito && parsed.venueId && request?.user?.id) {
      try {
        memoryNotes = await prismaAgentMemoryRepository.list(request.user.id, parsed.venueId);
      } catch (err) {
        request.log.warn({ err }, "failed to load agent memory notes");
      }
    }
    const autonomy = await loadRequestAutonomy(request, parsed.venueId);
    const latestUserMessage = [...parsed.messages]
      .reverse()
      .find((m) => m.role === "user")?.content;
    return genAgentSystemPromptParts(
      { ...parsed, memoryNotes, latestUserMessage, autonomy },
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
    const tools = createAgentTools(request.log, api, {
      confirmedAction: confirmed,
      // A resent Confirm must not write twice (#11494).
      runOnce:
        confirmed &&
        confirmedRuns(
          JSON.stringify([request.user?.id, parsed.venueId, confirmed.toolName, confirmed.actionId])
        ),
      venueId: parsed.venueId,
      userId: request.user?.id,
      timeZone: parsed.timeZone,
      locale: parsed.locale,
      floorPlanId: parsed.focus?.kind === "floorPlan" ? parsed.focus.id : undefined,
      incognito: parsed.incognito,
      autonomy: await loadRequestAutonomy(request, parsed.venueId),
    });
    return genAgentTools(tools);
  },
});
