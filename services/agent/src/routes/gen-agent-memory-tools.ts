/**
 * Chat memory tool (#12055, #12855): saves an explicit staff preference or operational note
 * to the venue- and user-scoped memory store and emits a `memory_updated` stream event so the
 * UI can show a visible pill with a link to Manage memory. Never runs in incognito mode.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import {
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_NOTES_PER_SCOPE,
  prismaAgentMemoryRepository,
  type AgentMemoryRepository,
} from "../services/agent-memory-repository.js";

export const MEMORY_TOOL_NAMES = ["save_memory_note"] as const;

export interface MemoryUpdatedEvent {
  readonly type: "memory_updated";
  readonly id: string;
  readonly content: string;
}

const memoryInput = z.object({
  content: z.string().trim().min(1).max(MAX_MEMORY_CONTENT_CHARS),
});

export interface CreateMemoryToolsOptions {
  readonly userId?: string | undefined;
  readonly venueId?: string | undefined;
  readonly incognito?: boolean | undefined;
  readonly repository?: AgentMemoryRepository | undefined;
}

export function createMemoryTools(options: CreateMemoryToolsOptions = {}): ToolSet {
  const repo = options.repository ?? prismaAgentMemoryRepository;
  return {
    save_memory_note: tool({
      description:
        "Save a short operational preference or note for this user at this venue ONLY when they explicitly ask you to remember it.",
      inputSchema: z.object({
        content: z
          .string()
          .describe("Short plain-text note to remember (max 500 characters, no sensitive PII)"),
      }),
      execute: async (input) => {
        if (options.incognito) {
          return { error: "Memory is paused while incognito mode is on." };
        }
        if (!options.userId || !options.venueId) {
          return { error: "Pick a venue before saving a memory note." };
        }
        const parsed = memoryInput.safeParse(input);
        if (!parsed.success) {
          return { error: parsed.error.issues[0]?.message ?? "Invalid memory note." };
        }
        const res = await repo.create(options.userId, options.venueId, parsed.data.content);
        if (!res.ok) {
          if (res.error === "limit_reached") {
            return {
              error: `Memory is full (${MAX_MEMORY_NOTES_PER_SCOPE} notes). Ask the user to remove an older note in Settings.`,
            };
          }
          return { error: "Memory note cannot be empty." };
        }
        return {
          saved: true,
          event: {
            type: "memory_updated",
            id: res.note.id,
            content: res.note.content,
          } satisfies MemoryUpdatedEvent,
        };
      },
    }),
  };
}

export function memoryEventOfResult(
  toolName: string,
  output: unknown
): MemoryUpdatedEvent | undefined {
  if (!(MEMORY_TOOL_NAMES as readonly string[]).includes(toolName)) return undefined;
  const event = (output as { event?: unknown } | null)?.event;
  if (
    typeof event === "object" &&
    event !== null &&
    (event as { type?: unknown }).type === "memory_updated" &&
    typeof (event as { id?: unknown }).id === "string" &&
    typeof (event as { content?: unknown }).content === "string"
  ) {
    return event as MemoryUpdatedEvent;
  }
  return undefined;
}
