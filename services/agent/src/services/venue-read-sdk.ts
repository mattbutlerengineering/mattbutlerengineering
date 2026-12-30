/**
 * Read-only typed `venue.*` SDK bindings for Tier 2 QuickJS Code Mode (#12948).
 *
 * Security invariants:
 *   - ZERO write methods exist on `venue`
 *   - `venueId` is always pinned to the caller's selected venue (cross-venue reads
 *     return RFC 7807 404 Problem Details)
 *   - Guest email/phone and waitlist phone PII are projected out before entering
 *     the sandbox
 *   - Max 6 API subrequests per run (throws `VenueReadSdkError` with RFC 7807
 *     Problem Details if exceeded)
 *   - Output is capped at 16 KB (UTF-8 bytes) and wrapped with `mcpResult`
 *     random-boundary escaping so injected guest notes cannot break out
 */
import { createProblemDetails, type ProblemDetails } from "@mbe/types";
import { UNTRUSTED_NOTICE, mcpResult } from "../lib/mcp-result.js";
import { localDateIn, todayIn, type ApiClient } from "../lib/gen-tool-helpers.js";
import { withPriceTexts } from "../lib/price-text.js";
import { lastNightFrom, serviceDayFrom } from "../lib/tonight.js";

export const DEFAULT_MAX_SUBREQUESTS = 6;
export const MAX_CODE_MODE_OUTPUT_BYTES = 16 * 1024;
export const CODE_MODE_SUBREQUEST_LIMIT_TYPE = "urn:mbe:problem:code-mode-subrequest-limit";

const DEFAULT_LIST_LIMIT = 100;
const MCP_ENVELOPE_OVERHEAD_BYTES = Buffer.byteLength(
  `${UNTRUSTED_NOTICE}\n<<<mbe-data-000000000000000000000000\n\nmbe-data-000000000000000000000000>>>`,
  "utf8"
);

export class VenueReadSdkError extends Error {
  readonly problemDetails: ProblemDetails;

  constructor(problemDetails: ProblemDetails) {
    super(problemDetails.detail ?? problemDetails.title);
    this.name = "VenueReadSdkError";
    this.problemDetails = problemDetails;
  }
}

function normalizeUpstreamError(err: unknown): VenueReadSdkError {
  if (err instanceof VenueReadSdkError) return err;
  const candidate = (err as { problemDetails?: unknown } | null)?.problemDetails;
  if (typeof candidate === "object" && candidate !== null) {
    const raw = candidate as Partial<ProblemDetails>;
    if (typeof raw.status === "number" && typeof raw.title === "string") {
      return new VenueReadSdkError(
        createProblemDetails(
          raw.status,
          raw.title,
          typeof raw.detail === "string" ? raw.detail : raw.title,
          typeof raw.type === "string" ? raw.type : undefined
        )
      );
    }
  }
  const message = err instanceof Error ? err.message : String(err);
  return new VenueReadSdkError(
    createProblemDetails(502, "Upstream Read Failed", message || "Upstream read failed.")
  );
}

function clampLimit(limit: unknown, fallback = DEFAULT_LIST_LIMIT): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return fallback;
  return Math.max(1, Math.min(DEFAULT_LIST_LIMIT, Math.trunc(limit)));
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function projectGuest(guest: Record<string, unknown>, timeZone: string | undefined) {
  const staffNotes = Array.isArray(guest.staffNotes)
    ? guest.staffNotes.map((note) =>
        typeof note === "object" && note !== null && "text" in note
          ? String((note as { text: unknown }).text)
          : String(note)
      )
    : [];
  return {
    id: guest.id,
    name: guest.name,
    tags: Array.isArray(guest.tags) ? guest.tags : [],
    dietaryRestrictions: Array.isArray(guest.dietaryRestrictions) ? guest.dietaryRestrictions : [],
    notes: guest.notes ?? null,
    staffNotes,
    visitCount: guest.visitCount ?? 0,
    ...(typeof guest.noShowCount === "number" ? { noShowCount: guest.noShowCount } : {}),
    ...(guest.riskScore ? { riskScore: guest.riskScore } : {}),
    ...(guest.lastVisit ? { lastVisit: localDateIn(guest.lastVisit, timeZone) } : {}),
  };
}

function projectReservation(row: Record<string, unknown>) {
  return {
    id: row.id,
    guestId: row.guestId ?? null,
    guestName: row.guestName ?? null,
    partySize: row.partySize,
    date: row.date ?? null,
    startTime: row.startTime,
    endTime: row.endTime,
    status: row.status,
    tableId: row.tableId ?? null,
    occasion: row.occasion ?? null,
    seatingPreference: row.seatingPreference ?? null,
    notes: row.notes ?? null,
  };
}

function projectTable(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name ?? null,
    tableNumber: row.tableNumber ?? null,
    capacity: row.capacity,
    status: row.status,
  };
}

function projectWaitlistEntry(row: Record<string, unknown>) {
  return {
    id: row.id,
    guestName: row.guestName,
    partySize: row.partySize,
    status: row.status,
    position: row.position,
    estimatedWaitMinutes: row.estimatedWaitMinutes ?? null,
    createdAt: row.createdAt,
  };
}

function projectLapsingGuest(row: Record<string, unknown>, timeZone: string | undefined) {
  return {
    guestId: row.guestId,
    name: row.name,
    daysSinceLastVisit: row.daysSinceLastVisit,
    daysOverdue: row.daysOverdue,
    lastWinBackAt: localDateIn(row.lastWinBackAt, timeZone) ?? null,
    winBackAttemptedAt: localDateIn(row.winBackAttemptedAt, timeZone) ?? null,
  };
}

export interface VenueReadSdkOptions {
  readonly api: ApiClient;
  readonly venueId: string;
  readonly timeZone?: string | undefined;
  readonly maxSubrequests?: number | undefined;
}

export interface VenueReadSdk {
  readonly reservations: {
    readonly list: (params?: unknown) => Promise<unknown[]>;
    readonly get: (id: unknown) => Promise<Record<string, unknown>>;
  };
  readonly tables: {
    readonly list: (params?: unknown) => Promise<unknown[]>;
  };
  readonly waitlist: {
    readonly list: () => Promise<unknown[]>;
  };
  readonly guests: {
    readonly search: (params?: unknown) => Promise<unknown[]>;
    readonly get: (id: unknown) => Promise<Record<string, unknown>>;
    readonly listLapsing: () => Promise<unknown[]>;
  };
  readonly briefing: {
    readonly list: (params?: unknown) => Promise<unknown[]>;
  };
  readonly availability: {
    readonly slots: (params?: unknown) => Promise<{
      readonly slots: unknown[];
      readonly closure: unknown;
      readonly bookingPaused: unknown;
    }>;
    readonly config: () => Promise<unknown>;
  };
  readonly menus: {
    readonly list: () => Promise<unknown[]>;
    readonly get: (menuId: unknown) => Promise<unknown>;
  };
  readonly deposits: {
    readonly getStatus: (reservationId: unknown) => Promise<unknown>;
  };
  readonly insights: {
    readonly nightSummary: (params?: unknown) => Promise<unknown>;
    readonly autopilotProposals: () => Promise<unknown>;
  };
}

export interface CreatedVenueReadSdk {
  readonly venue: VenueReadSdk;
  subrequestCount(): number;
}

export function createVenueReadSdk(options: VenueReadSdkOptions): CreatedVenueReadSdk {
  const { api, venueId, timeZone } = options;
  const maxSubrequests = options.maxSubrequests ?? DEFAULT_MAX_SUBREQUESTS;
  let subrequests = 0;

  async function callUpstream<T>(fn: () => Promise<T>): Promise<T> {
    subrequests += 1;
    if (subrequests > maxSubrequests) {
      throw new VenueReadSdkError(
        createProblemDetails(
          429,
          "Subrequest Limit Exceeded",
          `Code mode query exceeded the maximum of ${maxSubrequests} API subrequests per run.`,
          CODE_MODE_SUBREQUEST_LIMIT_TYPE
        )
      );
    }
    try {
      return await fn();
    } catch (err) {
      throw normalizeUpstreamError(err);
    }
  }

  /** The venue's hours, read at most once per run and counted against its request cap (ADR-081). */
  let hours: ReturnType<ApiClient["availability"]["getConfigV2"]> | undefined;
  const readHours = () => (hours ??= callUpstream(() => api.availability.getConfigV2(venueId)));

  /** The venue's currency, read at most once per run and counted against its request cap. */
  let currency: Promise<string> | undefined;
  const readCurrency = () =>
    (currency ??= callUpstream(async () => (await api.venues.get(venueId)).currencyCode));

  /**
   * The date a script named, or the service day that is running: after midnight, the one that
   * opened. The calendar day stands in when the hours cannot be read.
   */
  async function serviceDay(input: Record<string, unknown>): Promise<string> {
    const named = asOptionalString(input.date);
    if (named) return named;
    const now = new Date();
    return readHours().then(
      ({ config }) => serviceDayFrom(config, timeZone, now),
      () => todayIn(timeZone, now)
    );
  }

  /** The night that last opened. Throws when it cannot be known: a guess would report 0 covers. */
  async function lastNight(): Promise<string> {
    if (!timeZone) {
      throw new VenueReadSdkError(
        createProblemDetails(503, "Service Unavailable", "The venue's time zone is unknown.")
      );
    }
    const { config } = await readHours();
    return lastNightFrom(config, timeZone, new Date());
  }

  function notFound(resource: string): VenueReadSdkError {
    return new VenueReadSdkError(
      createProblemDetails(404, "Not Found", `${resource} not found in this venue.`)
    );
  }

  const venue: VenueReadSdk = {
    reservations: {
      list: async (params?: unknown) => {
        const input = asObject(params);
        const date = asOptionalString(input.date);
        const status = asOptionalString(input.status) as
          "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED" | "NO_SHOW" | undefined;
        const guestId = asOptionalString(input.guestId);
        const tableId = asOptionalString(input.tableId);
        const limit = clampLimit(input.limit);
        const readPage = (page: number) =>
          callUpstream(() =>
            api.reservations.list({
              venueId,
              limit,
              ...(page > 1 ? { page } : {}),
              ...(date ? { date } : {}),
              ...(status ? { status } : {}),
              ...(guestId ? { guestId } : {}),
              ...(tableId ? { tableId } : {}),
            })
          );
        // A night is read whole: a script that counts covers can't tell a cut list from a full one.
        const wholeNight = date !== undefined && input.limit === undefined;
        const rows = [];
        for (let page = 1; ; page += 1) {
          const response = await readPage(page);
          rows.push(...response.data);
          if (!wholeNight || !response.pagination?.hasNext) break;
        }
        return rows.map((row) => projectReservation(row as unknown as Record<string, unknown>));
      },
      get: async (id: unknown) => {
        const reservationId = asOptionalString(id);
        if (!reservationId) {
          throw new VenueReadSdkError(
            createProblemDetails(400, "Bad Request", "reservation id is required.")
          );
        }
        const row = await callUpstream(() => api.reservations.get(reservationId));
        if (row.venueId !== venueId) throw notFound("Reservation");
        return projectReservation(row as unknown as Record<string, unknown>);
      },
    },
    tables: {
      list: async (params?: unknown) => {
        const input = asObject(params);
        const activeOnly = typeof input.activeOnly === "boolean" ? input.activeOnly : true;
        const limit = clampLimit(input.limit);
        const page = await callUpstream(() => api.tables.list({ venueId, activeOnly, limit }));
        return page.data.map((row) => projectTable(row as unknown as Record<string, unknown>));
      },
    },
    waitlist: {
      list: async () => {
        const rows = await callUpstream(() => api.waitlist.list(venueId));
        return rows.map((row) => projectWaitlistEntry(row as unknown as Record<string, unknown>));
      },
    },
    guests: {
      search: async (params?: unknown) => {
        const input = asObject(params);
        const query = asOptionalString(input.query) ?? "";
        const page = await callUpstream(() => api.guests.search({ venueId, query }));
        return page.data
          .filter((g) => g.venueId === venueId)
          .map((g) => projectGuest(g as unknown as Record<string, unknown>, timeZone));
      },
      get: async (id: unknown) => {
        const guestId = asOptionalString(id);
        if (!guestId) {
          throw new VenueReadSdkError(
            createProblemDetails(400, "Bad Request", "guest id is required.")
          );
        }
        const guest = await callUpstream(() => api.guests.get(guestId));
        if (guest.venueId !== venueId) throw notFound("Guest");
        return projectGuest(guest as unknown as Record<string, unknown>, timeZone);
      },
      listLapsing: async () => {
        const rows = await callUpstream(() => api.guests.getLapsing(venueId));
        return rows.map((row) => projectLapsingGuest(row, timeZone));
      },
    },
    briefing: {
      list: async (params?: unknown) => {
        const input = asObject(params);
        const date = await serviceDay(input);
        const rows = await callUpstream(() => api.briefing.list({ venueId, date }));
        return rows.map((entry) => ({
          id: entry.id,
          startTime: entry.startTime,
          partySize: entry.partySize,
          status: entry.status,
          guestName: entry.guestName ?? entry.guest?.name ?? null,
          table: entry.table?.name ?? entry.table?.tableNumber ?? null,
          occasion: entry.occasion,
          notes: entry.notes,
          guest: entry.guest
            ? projectGuest(entry.guest as unknown as Record<string, unknown>, timeZone)
            : null,
        }));
      },
    },
    availability: {
      slots: async (params?: unknown) => {
        const input = asObject(params);
        const date = await serviceDay(input);
        const partySize =
          typeof input.partySize === "number" && Number.isFinite(input.partySize)
            ? Math.max(1, Math.trunc(input.partySize))
            : 2;
        const response = await callUpstream(() =>
          api.availability.getVenueAvailability(venueId, { date, partySize })
        );
        return {
          slots: response.data.filter((slot) => slot.available !== false),
          closure: response.closure ?? null,
          bookingPaused: response.bookingPaused ?? null,
        };
      },
      config: async () => callUpstream(() => api.availability.getConfigV2(venueId)),
    },
    menus: {
      list: async () => callUpstream(() => api.menus.list(venueId)),
      get: async (menuId: unknown) => {
        const id = asOptionalString(menuId);
        if (!id) {
          throw new VenueReadSdkError(
            createProblemDetails(400, "Bad Request", "menuId is required.")
          );
        }
        const [menu, currencyCode] = await Promise.all([
          callUpstream(() => api.menus.getById(venueId, id)),
          readCurrency(),
        ]);
        return withPriceTexts(menu, currencyCode);
      },
    },
    deposits: {
      getStatus: async (reservationId: unknown) => {
        const id = asOptionalString(reservationId);
        if (!id) {
          throw new VenueReadSdkError(
            createProblemDetails(400, "Bad Request", "reservationId is required.")
          );
        }
        const reservation = await callUpstream(() => api.reservations.get(id));
        if (reservation.venueId !== venueId) throw notFound("Reservation");
        return callUpstream(() => api.deposits.getStatusByReservation(id));
      },
    },
    insights: {
      nightSummary: async (params?: unknown) => {
        const date = asOptionalString(asObject(params).date) ?? (await lastNight());
        return callUpstream(() => api.reservations.getEndOfServiceSummary({ venueId, date }));
      },
      autopilotProposals: async () =>
        callUpstream(() => api.reservations.getAutopilotProposals({ venueId })),
    },
  };

  return {
    venue,
    subrequestCount: () => subrequests,
  };
}

export interface FormattedCodeModeOutput {
  readonly text: string;
  readonly truncated: boolean;
  readonly originalBytes: number;
}

/**
 * Converts arbitrary sandbox values into JSON-safe structures before stringifying
 * or wrapping in `mcpResult`: BigInts become strings and circular references become
 * `"[Circular]"`, preventing uncaught `TypeError`s in `run_venue_query`.
 */
function toJsonSafe(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => toJsonSafe(item, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = toJsonSafe(v, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Caps a Code Mode result at `maxOutputBytes` (default 16 KB UTF-8, including
 * the `mcpResult` notice and random boundary markers) and wraps it with
 * `mcpResult` boundary escaping so untrusted guest notes cannot break out.
 */
export function formatCodeModeOutput(
  value: unknown,
  maxOutputBytes: number = MAX_CODE_MODE_OUTPUT_BYTES,
  isError = false
): FormattedCodeModeOutput {
  const safeValue = toJsonSafe(value ?? null);
  const rawJson = JSON.stringify(safeValue) ?? "null";
  const originalBytes = Buffer.byteLength(rawJson, "utf8");
  const full = mcpResult(safeValue, isError).content[0]?.text ?? "";
  if (Buffer.byteLength(full, "utf8") <= maxOutputBytes) {
    return { text: full, truncated: false, originalBytes };
  }

  const budgetForPreview = Math.max(128, maxOutputBytes - MCP_ENVELOPE_OVERHEAD_BYTES - 160);
  // Slice conservatively by character length, then shrink if multi-byte or escaped markup pushed it over.
  let previewLen = Math.min(rawJson.length, budgetForPreview);
  while (previewLen >= 0) {
    const wrapped =
      mcpResult(
        {
          truncated: true,
          originalBytes,
          maxBytes: maxOutputBytes,
          preview: rawJson.slice(0, previewLen),
        },
        isError
      ).content[0]?.text ?? "";
    if (Buffer.byteLength(wrapped, "utf8") <= maxOutputBytes || previewLen === 0) {
      return { text: wrapped, truncated: true, originalBytes };
    }
    previewLen = Math.floor(previewLen * 0.75);
  }
  const fallback =
    mcpResult({ truncated: true, originalBytes, maxBytes: maxOutputBytes }, isError).content[0]
      ?.text ?? "";
  return { text: fallback, truncated: true, originalBytes };
}

/** Compact `.d.ts` contract surfaced to the model inside `run_venue_query`. */
export const VENUE_READ_SDK_DTS = `// Read-only SDK scoped to the caller's selected venue (max 6 calls, 1s, 16 MB, 16 KB output).
// Zero write methods exist. Guest email/phone PII is omitted.
declare const venue: {
  reservations: {
    list(params?: { date?: string; status?: "PENDING"|"CONFIRMED"|"CANCELLED"|"COMPLETED"|"NO_SHOW"; guestId?: string; tableId?: string; limit?: number }): Promise<Array<{ id: string; guestId: string|null; guestName: string|null; partySize: number; date: string|null; startTime: string; endTime: string; status: string; tableId: string|null; occasion: string|null; seatingPreference: string|null; notes: string|null }>>;
    get(id: string): Promise<Record<string, unknown>>;
  };
  tables: {
    list(params?: { activeOnly?: boolean; limit?: number }): Promise<Array<{ id: string; name: string|null; tableNumber: string|null; capacity: number; status: string }>>;
  };
  waitlist: {
    list(): Promise<Array<{ id: string; guestName: string; partySize: number; status: string; position: number; estimatedWaitMinutes: number|null; createdAt: string }>>;
  };
  guests: {
    search(params: { query: string }): Promise<Array<{ id: string; name: string; tags: string[]; dietaryRestrictions: string[]; notes: string|null; staffNotes: string[]; visitCount: number; noShowCount?: number; riskScore?: string; lastVisit?: string }>>;
    get(id: string): Promise<Record<string, unknown>>;
    listLapsing(): Promise<Array<{ guestId: string; name: string; daysSinceLastVisit: number; daysOverdue: number }>>;
  };
  briefing: {
    list(params?: { date?: string }): Promise<Array<{ id: string; startTime: string; partySize: number; status: string; guestName: string|null; table: string|null; occasion: string|null; notes: string|null; guest: Record<string, unknown>|null }>>;
  };
  availability: {
    slots(params: { date?: string; partySize?: number }): Promise<{ slots: unknown[]; closure: unknown|null; bookingPaused: unknown|null }>;
    config(): Promise<Record<string, unknown>>;
  };
  menus: {
    list(): Promise<unknown[]>;
    get(menuId: string): Promise<Record<string, unknown>>;
  };
  deposits: {
    getStatus(reservationId: string): Promise<Record<string, unknown>|null>;
  };
  insights: {
    nightSummary(params?: { date?: string }): Promise<Record<string, unknown>>;
    autopilotProposals(): Promise<Record<string, unknown>>;
  };
};`;
