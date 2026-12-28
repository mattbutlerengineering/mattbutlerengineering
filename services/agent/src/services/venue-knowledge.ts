import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { mcpResult } from "../lib/mcp-result.js";

/**
 * Shared Venue Knowledge Base with lexical search and ADR-026 FORCE ROW LEVEL SECURITY (`app.venue_id`) (#12946).
 *
 * Every Postgres query runs inside a transaction whose first statement sets
 * `app.venue_id` via `set_config(..., true)` AND explicitly scopes by `venue_id`.
 * Retrieved passages are wrapped in `mcpResult` untrusted-data boundary fences
 * before entering any model context.
 */

export const VENUE_KNOWLEDGE_AUDIENCES = ["guest_public", "staff_only"] as const;
export type VenueKnowledgeAudience = (typeof VENUE_KNOWLEDGE_AUDIENCES)[number];

export const VENUE_KNOWLEDGE_CATEGORIES = ["policy", "faq", "menu_note", "playbook"] as const;
export type VenueKnowledgeCategory = (typeof VENUE_KNOWLEDGE_CATEGORIES)[number];

export const MAX_KNOWLEDGE_ENTRIES_PER_VENUE = 100;
export const MAX_KNOWLEDGE_TITLE_CHARS = 120;
export const MAX_KNOWLEDGE_CONTENT_CHARS = 2_000;
export const MAX_KNOWLEDGE_SEARCH_LIMIT = 10;
const DEFAULT_KNOWLEDGE_SEARCH_LIMIT = 5;

/** Strict character cap on memory notes injected into the chat system prompt (#12946). */
export const MAX_PROMPT_MEMORY_CHARS = 1_500;

export interface VenueKnowledgeEntryRecord {
  readonly id: string;
  readonly venueId: string;
  readonly audience: VenueKnowledgeAudience;
  readonly category: VenueKnowledgeCategory;
  readonly title: string;
  readonly content: string;
  readonly pinned: boolean;
  readonly createdBySub: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateVenueKnowledgeInput {
  readonly audience: VenueKnowledgeAudience;
  readonly category: VenueKnowledgeCategory;
  readonly title: string;
  readonly content: string;
  readonly pinned?: boolean | undefined;
}

export interface UpdateVenueKnowledgeInput {
  readonly audience?: VenueKnowledgeAudience | undefined;
  readonly category?: VenueKnowledgeCategory | undefined;
  readonly title?: string | undefined;
  readonly content?: string | undefined;
  readonly pinned?: boolean | undefined;
}

export type CreateVenueKnowledgeResult =
  | { readonly ok: true; readonly entry: VenueKnowledgeEntryRecord }
  | { readonly ok: false; readonly error: "limit_reached" | "empty" };

export interface VenueKnowledgeQueryOptions {
  readonly audience?: VenueKnowledgeAudience | undefined;
  readonly category?: VenueKnowledgeCategory | undefined;
  readonly limit?: number | undefined;
}

export interface VenueKnowledgeRepository {
  list(venueId: string, options?: VenueKnowledgeQueryOptions): Promise<VenueKnowledgeEntryRecord[]>;
  create(
    venueId: string,
    createdBySub: string,
    input: CreateVenueKnowledgeInput
  ): Promise<CreateVenueKnowledgeResult>;
  update(
    venueId: string,
    id: string,
    input: UpdateVenueKnowledgeInput
  ): Promise<VenueKnowledgeEntryRecord | null>;
  delete(venueId: string, id: string): Promise<boolean>;
  search(
    venueId: string,
    query: string,
    options?: VenueKnowledgeQueryOptions
  ): Promise<VenueKnowledgeEntryRecord[]>;
}

function isAudience(value: string): value is VenueKnowledgeAudience {
  return (VENUE_KNOWLEDGE_AUDIENCES as readonly string[]).includes(value);
}

function isCategory(value: string): value is VenueKnowledgeCategory {
  return (VENUE_KNOWLEDGE_CATEGORIES as readonly string[]).includes(value);
}

function normalizeTitle(raw: string): string {
  return raw.trim().slice(0, MAX_KNOWLEDGE_TITLE_CHARS);
}

function normalizeContent(raw: string): string {
  return raw.trim().slice(0, MAX_KNOWLEDGE_CONTENT_CHARS);
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_KNOWLEDGE_SEARCH_LIMIT;
  return Math.max(1, Math.min(MAX_KNOWLEDGE_SEARCH_LIMIT, Math.trunc(limit)));
}

function toRecord(row: {
  id: string;
  venueId: string;
  audience: string;
  category: string;
  title: string;
  content: string;
  pinned: boolean;
  createdBySub: string;
  createdAt: Date;
  updatedAt: Date;
}): VenueKnowledgeEntryRecord {
  return {
    id: row.id,
    venueId: row.venueId,
    audience: isAudience(row.audience) ? row.audience : "staff_only",
    category: isCategory(row.category) ? row.category : "policy",
    title: row.title,
    content: row.content,
    pinned: row.pinned,
    createdBySub: row.createdBySub,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Runs `fn` inside a transaction scoped to `venueId` for ADR-026 FORCE RLS. */
function inVenue<T>(venueId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
    return fn(tx);
  });
}

/** Pure lexical tokenization + trigram overlap scorer for fallback & prompt memory ranking. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((token) => token.length >= 2);
}

function trigrams(text: string): Set<string> {
  const clean = `  ${text.toLowerCase().replace(/\s+/g, " ").trim()}  `;
  const grams = new Set<string>();
  for (let i = 0; i <= clean.length - 3; i++) {
    grams.add(clean.slice(i, i + 3));
  }
  return grams;
}

function lexicalScore(query: string, text: string): number {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const targetLower = text.toLowerCase();
  const targetTokens = new Set(tokenize(text));

  let score = 0;
  for (const token of qTokens) {
    if (targetTokens.has(token)) {
      score += 3;
    } else if (targetLower.includes(token)) {
      score += 1.5;
    }
  }

  // Trigram similarity fallback for partial words / spelling variants (mirrors pg_trgm).
  const qGrams = trigrams(query);
  if (qGrams.size > 0) {
    const tGrams = trigrams(text);
    let overlap = 0;
    for (const g of qGrams) {
      if (tGrams.has(g)) overlap++;
    }
    score += (overlap / qGrams.size) * 1.5;
  }

  return score;
}

/** Below this an entry shares only stray letters with the question. */
const MIN_SCORE = 0.75;
/** An entry this far behind the best one shares only filler words ("there", "your") with it. */
const MIN_SHARE_OF_BEST = 0.5;

/** The entries that best answer `rawQuery`, best first; all of them, pinned first, when it is blank. */
function rankEntries(
  entries: readonly VenueKnowledgeEntryRecord[],
  rawQuery: string,
  rawLimit: number | undefined
): VenueKnowledgeEntryRecord[] {
  const limit = clampLimit(rawLimit);
  const query = rawQuery.trim();
  const pinnedThenNewest = (a: VenueKnowledgeEntryRecord, b: VenueKnowledgeEntryRecord) =>
    Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt);
  if (!query) return [...entries].sort(pinnedThenNewest).slice(0, limit);

  const rankBy = (scoreOf: (entry: VenueKnowledgeEntryRecord) => number) => {
    const scored = entries
      .map((entry) => ({ entry, score: scoreOf(entry) }))
      .filter((item) => item.score >= MIN_SCORE);
    const best = Math.max(0, ...scored.map((item) => item.score));
    return scored
      .filter((item) => item.score >= best * MIN_SHARE_OF_BEST)
      .sort((a, b) => b.score - a.score || pinnedThenNewest(a.entry, b.entry))
      .slice(0, limit)
      .map((item) => item.entry);
  };
  const byText = rankBy((e) => lexicalScore(query, e.title) * 2 + lexicalScore(query, e.content));
  // "policy" is in no entry's text, yet names a kind of entry.
  return byText.length > 0 ? byText : rankBy((e) => lexicalScore(query, e.category));
}

export const prismaVenueKnowledgeRepository: VenueKnowledgeRepository = {
  list: (venueId, options) =>
    inVenue(venueId, async (tx) => {
      const rows = await tx.venueKnowledgeEntry.findMany({
        where: {
          venueId,
          ...(options?.audience ? { audience: options.audience } : {}),
          ...(options?.category ? { category: options.category } : {}),
        },
        orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }, { createdAt: "desc" }],
        take: options?.limit ? clampLimit(options.limit) : MAX_KNOWLEDGE_ENTRIES_PER_VENUE,
      });
      return rows.map(toRecord);
    }),

  create: (venueId, createdBySub, input) => {
    const title = normalizeTitle(input.title);
    const content = normalizeContent(input.content);
    if (!title || !content) return Promise.resolve({ ok: false, error: "empty" });
    return inVenue(venueId, async (tx) => {
      const lockKey = `venue_knowledge:${venueId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
      const existingCount = await tx.venueKnowledgeEntry.count({ where: { venueId } });
      if (existingCount >= MAX_KNOWLEDGE_ENTRIES_PER_VENUE) {
        return { ok: false, error: "limit_reached" };
      }
      const created = await tx.venueKnowledgeEntry.create({
        data: {
          venueId,
          audience: input.audience,
          category: input.category,
          title,
          content,
          pinned: input.pinned ?? false,
          createdBySub,
        },
      });
      return { ok: true, entry: toRecord(created) };
    });
  },

  update: (venueId, id, input) =>
    inVenue(venueId, async (tx) => {
      const data: Prisma.VenueKnowledgeEntryUpdateManyMutationInput = {};
      if (input.audience !== undefined) data.audience = input.audience;
      if (input.category !== undefined) data.category = input.category;
      if (input.pinned !== undefined) data.pinned = input.pinned;
      if (input.title !== undefined) {
        const title = normalizeTitle(input.title);
        if (!title) return null;
        data.title = title;
      }
      if (input.content !== undefined) {
        const content = normalizeContent(input.content);
        if (!content) return null;
        data.content = content;
      }
      const updated = await tx.venueKnowledgeEntry.updateMany({
        where: { id, venueId },
        data,
      });
      if (updated.count === 0) return null;
      const row = await tx.venueKnowledgeEntry.findFirst({ where: { id, venueId } });
      return row ? toRecord(row) : null;
    }),

  delete: (venueId, id) =>
    inVenue(venueId, async (tx) => {
      const res = await tx.venueKnowledgeEntry.deleteMany({ where: { id, venueId } });
      return res.count > 0;
    }),

  // A venue has at most MAX_KNOWLEDGE_ENTRIES_PER_VENUE entries, so they are ranked here. Full-text
  // search wanted every word of the question in the entry, spelled the same way (#14420).
  search: (venueId, query, options) =>
    inVenue(venueId, async (tx) => {
      const rows = await tx.venueKnowledgeEntry.findMany({
        where: {
          venueId,
          ...(options?.audience ? { audience: options.audience } : {}),
          ...(options?.category ? { category: options.category } : {}),
        },
      });
      return rankEntries(rows.map(toRecord), query, options?.limit);
    }),
};

/** In-memory repository for deterministic unit and route tests. */
export function createMemoryVenueKnowledgeRepository(): VenueKnowledgeRepository {
  const rows = new Map<string, VenueKnowledgeEntryRecord>();

  return {
    async list(venueId, options) {
      return [...rows.values()]
        .filter(
          (r) =>
            r.venueId === venueId &&
            (!options?.audience || r.audience === options.audience) &&
            (!options?.category || r.category === options.category)
        )
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        })
        .slice(0, options?.limit ? clampLimit(options.limit) : MAX_KNOWLEDGE_ENTRIES_PER_VENUE);
    },

    async create(venueId, createdBySub, input) {
      const title = normalizeTitle(input.title);
      const content = normalizeContent(input.content);
      if (!title || !content) return { ok: false, error: "empty" };
      const count = [...rows.values()].filter((r) => r.venueId === venueId).length;
      if (count >= MAX_KNOWLEDGE_ENTRIES_PER_VENUE) {
        return { ok: false, error: "limit_reached" };
      }
      const now = new Date().toISOString();
      const id = `vk_${randomUUID()}`;
      const record: VenueKnowledgeEntryRecord = {
        id,
        venueId,
        audience: input.audience,
        category: input.category,
        title,
        content,
        pinned: input.pinned ?? false,
        createdBySub,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(id, record);
      return { ok: true, entry: record };
    },

    async update(venueId, id, input) {
      const existing = rows.get(id);
      if (!existing || existing.venueId !== venueId) return null;
      const title = input.title !== undefined ? normalizeTitle(input.title) : existing.title;
      const content =
        input.content !== undefined ? normalizeContent(input.content) : existing.content;
      if (!title || !content) return null;
      const next: VenueKnowledgeEntryRecord = {
        ...existing,
        audience: input.audience ?? existing.audience,
        category: input.category ?? existing.category,
        title,
        content,
        pinned: input.pinned ?? existing.pinned,
        updatedAt: new Date().toISOString(),
      };
      rows.set(id, next);
      return next;
    },

    async delete(venueId, id) {
      const existing = rows.get(id);
      if (!existing || existing.venueId !== venueId) return false;
      rows.delete(id);
      return true;
    },

    async search(venueId, query, options) {
      const candidates = [...rows.values()].filter(
        (r) =>
          r.venueId === venueId &&
          (!options?.audience || r.audience === options.audience) &&
          (!options?.category || r.category === options.category)
      );
      return rankEntries(candidates, query, options?.limit);
    },
  };
}

export interface VenueKnowledgePassage {
  readonly id: string;
  readonly category: VenueKnowledgeCategory;
  readonly audience: VenueKnowledgeAudience;
  readonly title: string;
  readonly content: string;
  readonly pinned: boolean;
}

export interface SearchVenueKnowledgePassagesInput {
  readonly venueId: string;
  readonly query: string;
  readonly audience?: VenueKnowledgeAudience | undefined;
  readonly category?: VenueKnowledgeCategory | undefined;
  readonly limit?: number | undefined;
}

/**
 * Retrieves top-K venue knowledge passages and wraps them in `mcpResult`
 * random-boundary fences so untrusted venue text cannot steer model behavior.
 */
export async function searchVenueKnowledgePassages(
  repo: VenueKnowledgeRepository,
  input: SearchVenueKnowledgePassagesInput
): Promise<{
  readonly passages: VenueKnowledgePassage[];
  readonly fenced: ReturnType<typeof mcpResult>;
}> {
  const hits = await repo.search(input.venueId, input.query, {
    audience: input.audience,
    category: input.category,
    limit: input.limit,
  });
  const passages: VenueKnowledgePassage[] = hits.map((entry) => ({
    id: entry.id,
    category: entry.category,
    audience: entry.audience,
    title: entry.title,
    content: entry.content,
    pinned: entry.pinned,
  }));
  return {
    passages,
    fenced: mcpResult({
      venueId: input.venueId,
      query: input.query,
      passages,
    }),
  };
}

export interface PromptMemoryCandidate {
  readonly content: string;
  readonly pinned?: boolean | undefined;
  readonly scope?: "personal" | "venue_shared" | undefined;
}

/**
 * Selects pinned notes first, then top lexical matches against `latestUserMessage`,
 * strictly capped so the formatted `- <content>` lines never exceed `maxChars`
 * (default 1,500 chars) even when a user has 50 saved notes (#12946).
 */
export function selectMemoryNotesForPrompt<T extends PromptMemoryCandidate>(
  notes: readonly T[],
  latestUserMessage: string | undefined,
  maxChars: number = MAX_PROMPT_MEMORY_CHARS
): T[] {
  if (notes.length === 0 || maxChars <= 0) return [];
  const query = latestUserMessage?.trim() ?? "";

  const ranked = notes
    .map((note, index) => ({
      note,
      index,
      pinned: note.pinned === true,
      score: query ? lexicalScore(query, note.content) : 0,
    }))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    });

  const selected: T[] = [];
  let usedChars = 0;

  for (const { note } of ranked) {
    const trimmed = note.content.trim();
    if (!trimmed) continue;
    const prefix = selected.length === 0 ? "- " : "\n- ";
    const remaining = maxChars - usedChars - prefix.length;
    if (remaining <= 0) break;

    if (trimmed.length <= remaining) {
      selected.push({ ...note, content: trimmed });
      usedChars += prefix.length + trimmed.length;
    } else if (selected.length === 0 && remaining >= 4) {
      // Single oversized note: truncate cleanly within budget so output never overflows.
      const truncated = `${trimmed.slice(0, remaining - 1).trimEnd()}…`;
      selected.push({ ...note, content: truncated });
      break;
    }
  }

  return selected;
}
