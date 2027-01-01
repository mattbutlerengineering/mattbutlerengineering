import { z } from "zod";
import { trace } from "@opentelemetry/api";
import { resolveModelId } from "./model-registry.js";
import type { RoutingContext } from "./model-router.js";
import type { TaskTier } from "./task-signal-registry.js";

const tracer = trace.getTracer("@mbe/agent-core");

/**
 * Minimal type for Anthropic SDK message content blocks used in tool_use responses.
 * Avoids depending on @anthropic-ai/sdk as a direct dependency.
 */
interface ContentBlock {
  readonly type: string;
  readonly input?: unknown;
}

/**
 * Minimal type for the Anthropic SDK messages.create() response.
 */
interface AnthropicMessagesResponse {
  readonly content: readonly ContentBlock[];
}

/**
 * Minimal type for the Anthropic SDK client constructor and messages API.
 */
interface AnthropicClient {
  readonly messages: {
    create(params: Record<string, unknown>): Promise<AnthropicMessagesResponse>;
  };
}

interface AnthropicSDKModule {
  default: new () => AnthropicClient;
}

/**
 * Structured intent extracted from a GitHub issue.
 *
 * The schema is used both for Zod validation and as the tool input_schema
 * for forced tool use with Claude Haiku.
 */
export const IssueIntentSchema = z.object({
  summary: z.string().max(200).describe("One-sentence task description for the agent"),
  acceptanceCriteria: z
    .array(z.string())
    .max(10)
    .describe("Concrete, testable criteria for the agent to satisfy"),
  affectedFiles: z
    .array(z.string())
    .optional()
    .describe("File paths likely to be modified (best guess from issue context)"),
  estimatedScope: z
    .enum(["trivial", "small", "medium", "large"])
    .describe(
      "trivial: typo/config fix; small: 1-2 files; medium: 3-10 files; large: 10+ files or architecture change"
    ),
  taskDescription: z
    .string()
    .max(2000)
    .describe("Complete, self-contained agent task prompt with all context"),
});

export type IssueIntent = z.infer<typeof IssueIntentSchema>;

/**
 * JSON Schema representation of IssueIntentSchema for the Claude tool_use API.
 * Manually defined to avoid the zod-to-json-schema dependency.
 */
const INTENT_TOOL_SCHEMA = {
  type: "object" as const,
  required: ["summary", "acceptanceCriteria", "estimatedScope", "taskDescription"],
  properties: {
    summary: {
      type: "string",
      maxLength: 200,
      description: "One-sentence task description for the agent",
    },
    acceptanceCriteria: {
      type: "array",
      items: { type: "string" },
      maxItems: 10,
      description: "Concrete, testable criteria for the agent to satisfy",
    },
    affectedFiles: {
      type: "array",
      items: { type: "string" },
      description: "File paths likely to be modified (best guess)",
    },
    estimatedScope: {
      type: "string",
      enum: ["trivial", "small", "medium", "large"],
      description:
        "trivial: typo/config; small: 1-2 files; medium: 3-10 files; large: 10+ or arch change",
    },
    taskDescription: { type: "string", maxLength: 2000, description: "Complete agent task prompt" },
  },
} as const;

/**
 * Extract structured intent from a GitHub issue using Claude Haiku.
 *
 * Uses forced tool_use to guarantee structured JSON output, then validates
 * with Zod. Falls back to null on any failure — callers should use the
 * raw issue text as a fallback when this returns null.
 *
 * Cost: ~$0.002 per extraction with Haiku.
 */
export async function extractIssueIntent(
  issueTitle: string,
  issueBody: string,
  issueNumber: number
): Promise<IssueIntent | null> {
  const span = tracer.startSpan("agent_core.extract_intent", {
    attributes: { "issue.number": issueNumber },
  });

  try {
    // Dynamic import to avoid requiring @anthropic-ai/sdk as a direct dependency.
    // The SDK is available at runtime when called from the agent service.
    // Using a variable prevents TypeScript from resolving the module at compile time.
    const sdkModuleName = "@anthropic-ai/sdk";
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const sdkModule: AnthropicSDKModule = await import(sdkModuleName);
    const client = new sdkModule.default();

    const response = await client.messages.create({
      model: resolveModelId("haiku"),
      max_tokens: 1024,
      system:
        "You extract structured task intent from GitHub issues for an autonomous coding agent. " +
        "The taskDescription field must be a complete, self-contained prompt that gives the agent " +
        "everything it needs to work without reading the original issue. Include the issue number " +
        "and any relevant context from the issue body.",
      messages: [
        {
          role: "user",
          content: `Issue #${issueNumber}: ${issueTitle}\n\n${issueBody || "No description provided."}`,
        },
      ],
      tools: [
        {
          name: "extract_intent",
          description: "Extract structured issue intent for the agent",
          input_schema: INTENT_TOOL_SCHEMA,
        },
      ],
      tool_choice: { type: "tool" as const, name: "extract_intent" },
    });

    const toolUse = response.content.find((b: ContentBlock) => b.type === "tool_use");
    if (!toolUse || toolUse.type !== "tool_use") {
      span.setAttribute("extraction.success", false);
      return null;
    }

    const intent = IssueIntentSchema.parse(toolUse.input);
    span.setAttribute("extraction.success", true);
    span.setAttribute("extraction.scope", intent.estimatedScope);
    return intent;
  } catch {
    span.setAttribute("extraction.success", false);
    // Return null — callers fall back to raw issue text
    return null;
  } finally {
    span.end();
  }
}

// ── Routing adapter ───────────────────────────────────────────────────

const SCOPE_TO_TIER: Readonly<Record<IssueIntent["estimatedScope"], TaskTier>> = {
  trivial: "trivial",
  small: "simple",
  medium: "standard",
  large: "complex",
};

/**
 * Pure adapter: converts a structured IssueIntent into a RoutingContext
 * suitable for routeModelWithReason().
 *
 * - affectedFiles → sourceFilePaths (omitted when undefined)
 * - estimatedScope → taskSignals.tier (trivial/small/medium/large → trivial/simple/standard/complex)
 *
 * No I/O — safe to call in any context.
 */
export function intentToRoutingContext(intent: IssueIntent): RoutingContext {
  return Object.freeze({
    ...(intent.affectedFiles !== undefined && { sourceFilePaths: intent.affectedFiles }),
    taskSignals: Object.freeze({
      tier: SCOPE_TO_TIER[intent.estimatedScope],
      domains: Object.freeze([] as const),
      contextBundles: Object.freeze([] as const),
    }),
  });
}
