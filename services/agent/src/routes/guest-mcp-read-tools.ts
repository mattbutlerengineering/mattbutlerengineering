import type { FastifyBaseLogger } from "fastify";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  GUEST_AGENT_RESERVATIONS_PATH,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  isRealServiceDate,
  type PublicMenu,
  type PublicMenuDetail,
  type PublicOpenHours,
  type PublicSection,
  type PublicVenueConfig,
  type VerifiedGuestAgentToken,
} from "@mbe/types";
import { localDateTimeOf } from "@mbe/availability";
import {
  prismaVenueKnowledgeRepository,
  type VenueKnowledgeCategory,
  type VenueKnowledgeEntryRecord,
  type VenueKnowledgeRepository,
} from "../services/venue-knowledge.js";
import { localTimeIn, withPriceTexts } from "./gen-tool-support.js";
import {
  INCOMPLETE_MENU_RULE,
  guestMenusPayload,
  readGuestMenus,
  truncateText,
  type GuestMenuList,
} from "./guest-menus.js";
import { startMcpCall } from "./mcp-call-log.js";
import { mcpResult, mcpToolTitle } from "./mcp-result.js";
import { agentApiOrigin } from "./venue-access.js";

/**
 * Read-only guest-scoped MCP tools registered on the guest MCP endpoint (#13692).
 *
 * Isolation invariants:
 * - Every tool is strictly read-only (`READ_ONLY` annotations).
 * - Venue and guest identity ALWAYS come from the verified `mbe_gat_` token;
 *   all input schemas are `.strict()`, rejecting caller-supplied `venueId`/`guestId`.
 * - `get_venue_info` hardcodes `audience: "guest_public"` AND post-filters
 *   entries before projection so `staff_only` knowledge can never leak.
 * - `list_my_reservations` post-filters rows to `{ venueId, guestId }` and
 *   projects out internal/staff fields.
 * - Every tool output is wrapped in `mcpResult` boundary fences (ADR-052).
 */
export const GUEST_MCP_READ_TOOL_NAMES = [
  "search_availability",
  "get_venue_info",
  "list_my_reservations",
] as const;

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const UPSTREAM_TIMEOUT_MS = 8_000;
/** Matches public-table-map's venue-configurable ceiling so mandate-cap checks fire instead of Zod. */
const MAX_REQUESTED_PARTY_SIZE = 100;
const MAX_KNOWLEDGE_ENTRIES = 10;
const MAX_RESERVATION_NOTES_CHARS = 200;
const MAX_RESERVATION_ROWS = 50;
const DEFAULT_RESERVATION_ROWS = 20;
/** Yesterday, for a service still running after midnight, through 13 days ahead. */
const DATED_HOURS_FIRST_DAY = -1;
const DATED_HOURS_LAST_DAY = 13;

export interface GuestAvailabilitySlot {
  readonly time: string;
  readonly available?: boolean;
  readonly tablesAvailable?: number;
  readonly sectionId?: string;
  readonly sectionName?: string;
  readonly tableId?: string;
  readonly experience?: { readonly id: string; readonly name: string; readonly end: string };
  readonly combination?: {
    readonly id: string;
    readonly name: string;
    readonly minSeats: number;
    readonly maxSeats: number;
  };
  readonly service?: { readonly id: string; readonly name: string };
  readonly upgradeFeeCents?: number | null;
  readonly depositCents?: number | null;
}

export interface GuestAvailabilityPayload {
  readonly slots: readonly GuestAvailabilitySlot[];
  readonly offers?: readonly GuestAvailabilitySlot[];
  readonly closure?: unknown;
  readonly bookingPaused?: unknown;
  readonly waitlistTimes?: readonly unknown[];
}

export interface GuestReservationRow {
  readonly id: string;
  readonly venueId: string;
  readonly guestId: string;
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly partySize: number;
  readonly status: string;
  readonly occasion?: string | null;
  readonly seatingPreference?: string | null;
  readonly notes?: string | null;
  readonly tableName?: string | null;
  readonly depositStatus?: string | null;
}

export type GuestReservationScope = "upcoming" | "recent" | "all";

export type ListGuestReservationsResult =
  | { readonly ok: true; readonly reservations: readonly GuestReservationRow[] }
  | { readonly ok: false; readonly reason: "unavailable" };

export interface GuestMcpReadDeps {
  readonly knowledgeRepository?: VenueKnowledgeRepository;
  readonly resolveVenueSlug?: (venueId: string) => Promise<string | null>;
  readonly fetchPublicConfig?: (slug: string) => Promise<PublicVenueConfig | null>;
  readonly fetchPublicAvailability?: (
    slug: string,
    query: { date: string; partySize: number; sectionId?: string }
  ) => Promise<GuestAvailabilityPayload>;
  readonly fetchPublicHours?: (
    slug: string,
    range: { from: string; to: string }
  ) => Promise<readonly PublicOpenHours[]>;
  readonly fetchPublicSections?: (slug: string) => Promise<readonly PublicSection[]>;
  readonly fetchPublicMenus?: (slug: string) => Promise<GuestMenuList>;
  readonly listGuestReservations?: (input: {
    readonly venueId: string;
    readonly guestId: string;
    readonly scope: GuestReservationScope;
    readonly limit: number;
  }) => Promise<ListGuestReservationsResult>;
}

export interface RegisterGuestReadToolsContext {
  readonly token: VerifiedGuestAgentToken;
  readonly bearerToken?: string;
  readonly log: FastifyBaseLogger;
  readonly deps?: GuestMcpReadDeps;
}

interface PublicKnowledgeProjection {
  readonly id: string;
  readonly category: VenueKnowledgeCategory;
  readonly title: string;
  readonly content: string;
  readonly pinned: boolean;
}

const SEARCH_AVAILABILITY_INPUT_SCHEMA = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
    partySize: z.number().int().min(1).max(MAX_REQUESTED_PARTY_SIZE),
    sectionId: z.string().min(1).max(64).optional(),
  })
  .strict();

const GET_VENUE_INFO_INPUT_SCHEMA = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

const LIST_MY_RESERVATIONS_INPUT_SCHEMA = z
  .object({
    scope: z.enum(["upcoming", "recent", "all"]).default("all"),
    limit: z.number().int().min(1).max(MAX_RESERVATION_ROWS).default(DEFAULT_RESERVATION_ROWS),
  })
  .strict();

function unwrapData<T>(payload: unknown): T | null {
  if (payload && typeof payload === "object" && "data" in payload) {
    return (payload as { data: T }).data;
  }
  return (payload as T) ?? null;
}

async function fetchRawJson(url: string): Promise<unknown | null> {
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Upstream GET failed with ${res.status}`);
  return res.json();
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const body = await fetchRawJson(url);
  return body === null ? null : unwrapData<T>(body);
}

/**
 * Calls `services/reservations`'s internal `{ venueId, guestId }`-scoped
 * reservations endpoint behind `x-internal-service-token` + `Bearer mbe_gat_...`.
 * Fails closed when credentials are missing or the upstream response is invalid.
 */
async function fetchInternalGuestReservations(
  bearerToken: string | undefined,
  input: {
    readonly scope: GuestReservationScope;
    readonly limit: number;
  }
): Promise<ListGuestReservationsResult> {
  const serviceToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!serviceToken || !bearerToken) {
    return { ok: false, reason: "unavailable" };
  }

  const origin = agentApiOrigin(process.env.API_BASE_URL);
  const qs = new URLSearchParams({
    scope: input.scope,
    limit: String(input.limit),
  });
  let response: Response;
  try {
    response = await fetch(`${origin}${GUEST_AGENT_RESERVATIONS_PATH}?${qs.toString()}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${bearerToken}`,
        [GUEST_AGENT_TOKEN_SERVICE_HEADER]: serviceToken,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  if (!response.ok) {
    return { ok: false, reason: "unavailable" };
  }

  try {
    const body = (await response.json()) as { data?: unknown };
    if (!Array.isArray(body?.data)) {
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, reservations: body.data as GuestReservationRow[] };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function defaultFetchPublicConfig(slug: string): Promise<PublicVenueConfig | null> {
  const origin = agentApiOrigin(process.env.API_BASE_URL);
  return fetchJson<PublicVenueConfig>(`${origin}/public/v1/venues/${encodeURIComponent(slug)}`);
}

async function defaultFetchPublicHours(
  slug: string,
  range: { from: string; to: string }
): Promise<readonly PublicOpenHours[]> {
  const origin = agentApiOrigin(process.env.API_BASE_URL);
  const data = await fetchJson<PublicOpenHours[]>(
    `${origin}/public/v1/venues/${encodeURIComponent(slug)}/availability/hours?${new URLSearchParams(range).toString()}`
  );
  if (!Array.isArray(data)) throw new Error("Upstream hours response was not a list");
  return data;
}

async function defaultFetchPublicSections(slug: string): Promise<PublicSection[]> {
  const origin = agentApiOrigin(process.env.API_BASE_URL);
  const data = await fetchJson<PublicSection[]>(
    `${origin}/public/v1/venues/${encodeURIComponent(slug)}/sections`
  );
  return Array.isArray(data) ? data : [];
}

async function defaultFetchPublicAvailability(
  slug: string,
  query: { date: string; partySize: number; sectionId?: string }
): Promise<GuestAvailabilityPayload> {
  const origin = agentApiOrigin(process.env.API_BASE_URL);
  const qs = new URLSearchParams({
    date: query.date,
    partySize: String(query.partySize),
  });
  if (query.sectionId) qs.set("sectionId", query.sectionId);
  const body = await fetchRawJson(
    `${origin}/public/v1/venues/${encodeURIComponent(slug)}/availability?${qs.toString()}`
  );
  if (!body) return { slots: [] };
  if (Array.isArray(body)) return { slots: body as GuestAvailabilitySlot[] };
  if (typeof body !== "object") return { slots: [] };
  const raw = body as Record<string, unknown>;
  const slots = Array.isArray(raw.data)
    ? (raw.data as GuestAvailabilitySlot[])
    : Array.isArray(raw.slots)
      ? (raw.slots as GuestAvailabilitySlot[])
      : [];
  return {
    slots,
    ...(Array.isArray(raw.offers) ? { offers: raw.offers as GuestAvailabilitySlot[] } : {}),
    ...(raw.closure !== undefined ? { closure: raw.closure } : {}),
    ...(raw.bookingPaused !== undefined ? { bookingPaused: raw.bookingPaused } : {}),
    ...(Array.isArray(raw.waitlistTimes) ? { waitlistTimes: raw.waitlistTimes } : {}),
  };
}

async function defaultFetchPublicMenus(slug: string): Promise<GuestMenuList> {
  const menusUrl = `${agentApiOrigin(process.env.API_BASE_URL)}/public/v1/venues/${encodeURIComponent(slug)}/menus`;
  const listed = await fetchJson<PublicMenu[]>(menusUrl);
  return readGuestMenus(Array.isArray(listed) ? listed : [], (menuSlug) =>
    fetchJson<PublicMenuDetail>(`${menusUrl}/${encodeURIComponent(menuSlug)}`)
  );
}

/** Minutes from a date's midnight as a wall-clock time; past 24:00 is the next morning. */
function clockTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

/** The hours really kept on the coming dates, after special hours and closures. */
async function readDatedHours(
  slug: string,
  timeZone: string,
  fetchHours: NonNullable<GuestMcpReadDeps["fetchPublicHours"]>
) {
  const today = localDateTimeOf(new Date(), timeZone).date;
  const dayFromToday = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  try {
    const days = await fetchHours(slug, {
      from: dayFromToday(DATED_HOURS_FIRST_DAY),
      to: dayFromToday(DATED_HOURS_LAST_DAY),
    });
    return {
      datedHours: days.map(({ date, windows }) =>
        windows.length === 0
          ? { date, closed: true }
          : {
              date,
              open: windows.map((w) => ({ from: clockTime(w.from), to: clockTime(w.to) })),
            }
      ),
    };
  } catch {
    return {
      datedHoursNotice:
        "Closures and special hours could not be read. operatingHours is only the usual week, so tell the guest to confirm a date with the venue.",
    };
  }
}

function projectSlot(slot: GuestAvailabilitySlot, timeZone: string | undefined) {
  const localTime = localTimeIn(slot.time, timeZone);
  return {
    time: slot.time,
    ...(localTime ? { localTime } : {}),
    ...(slot.tablesAvailable !== undefined ? { tablesAvailable: slot.tablesAvailable } : {}),
    ...(slot.sectionId ? { sectionId: slot.sectionId } : {}),
    ...(slot.sectionName ? { sectionName: slot.sectionName } : {}),
    ...(slot.experience ? { experience: slot.experience } : {}),
    ...(slot.combination
      ? {
          combination: {
            id: slot.combination.id,
            name: slot.combination.name,
            minSeats: slot.combination.minSeats,
            maxSeats: slot.combination.maxSeats,
          },
        }
      : {}),
    ...(slot.service ? { service: slot.service } : {}),
    ...(slot.upgradeFeeCents !== undefined ? { upgradeFeeCents: slot.upgradeFeeCents } : {}),
    ...(slot.depositCents !== undefined ? { depositCents: slot.depositCents } : {}),
  };
}

function projectPublicKnowledge(
  entries: readonly VenueKnowledgeEntryRecord[]
): PublicKnowledgeProjection[] {
  // Defense-in-depth: filter to `guest_public` even after repository filtering
  // and omit `createdBySub`, `venueId`, and internal metadata.
  return entries
    .filter((entry) => entry.audience === "guest_public")
    .map((entry) => ({
      id: entry.id,
      category: entry.category,
      title: entry.title,
      content: entry.content,
      pinned: entry.pinned,
    }));
}

/** The venue's wall-clock start and end, so the model never reads a UTC instant as local (#14587). */
export function localTimes(
  times: { readonly startTime: string; readonly endTime: string },
  timeZone: string | null | undefined
): { localTime?: string; localEndTime?: string } {
  if (!timeZone) return {};
  const localTime = localTimeIn(times.startTime, timeZone);
  const localEndTime = localTimeIn(times.endTime, timeZone);
  return localTime && localEndTime ? { localTime, localEndTime } : {};
}

function projectReservation(row: GuestReservationRow, timeZone: string | undefined) {
  return {
    id: row.id,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    ...localTimes(row, timeZone),
    partySize: row.partySize,
    status: row.status,
    occasion: row.occasion ?? null,
    seatingPreference: row.seatingPreference ?? null,
    notes: truncateText(row.notes, MAX_RESERVATION_NOTES_CHARS),
    ...(row.tableName !== undefined ? { tableName: row.tableName } : {}),
    ...(row.depositStatus !== undefined ? { depositStatus: row.depositStatus } : {}),
  };
}

function buildDepositRequirements(
  config: PublicVenueConfig | null,
  partySize: number,
  maxDepositCents: number
) {
  const deposit = config?.deposit;
  const enabled = deposit?.enabled === true;
  const estimatedDepositCents =
    enabled && deposit?.amountCents !== null && deposit?.amountCents !== undefined
      ? deposit.depositType === "per_person"
        ? deposit.amountCents * partySize
        : deposit.amountCents
      : 0;
  return {
    depositRequired: enabled,
    ...(enabled
      ? {
          depositType: deposit.depositType,
          amountCents: deposit.amountCents,
          estimatedDepositCents,
          exceedsMaxDepositMandate: estimatedDepositCents > maxDepositCents,
          freeCancellationHours: deposit.freeCancellationHours,
          lateCancellationFeePercent: deposit.lateCancellationFeePercent,
          noShowFeePercent: deposit.noShowFeePercent,
        }
      : {}),
    maxDepositCents,
    ...(config?.currencyCode ? { currencyCode: config.currencyCode } : {}),
    ...(config?.timeUpgradesEnabled !== undefined
      ? { timeUpgradesEnabled: config.timeUpgradesEnabled }
      : {}),
    ...(config?.experiences && config.experiences.length > 0
      ? { experiences: config.experiences }
      : {}),
  };
}

/**
 * Registers the 3 read-only guest MCP tools on `server`, scoped strictly to
 * `ctx.token` (`{ venueId, guestId, scopes }`).
 */
export function registerGuestReadTools(
  server: McpServer,
  ctx: RegisterGuestReadToolsContext
): void {
  const { token, bearerToken, log } = ctx;
  const knowledgeRepo = ctx.deps?.knowledgeRepository ?? prismaVenueKnowledgeRepository;
  const resolveVenueSlug =
    ctx.deps?.resolveVenueSlug ?? (async () => (token.venueSlug ? token.venueSlug : null));
  const fetchPublicConfig = ctx.deps?.fetchPublicConfig ?? defaultFetchPublicConfig;
  const fetchPublicAvailability =
    ctx.deps?.fetchPublicAvailability ?? defaultFetchPublicAvailability;
  const fetchPublicHours = ctx.deps?.fetchPublicHours ?? defaultFetchPublicHours;
  const fetchPublicSections = ctx.deps?.fetchPublicSections ?? defaultFetchPublicSections;
  const fetchPublicMenus = ctx.deps?.fetchPublicMenus ?? defaultFetchPublicMenus;
  const listGuestReservations =
    ctx.deps?.listGuestReservations ??
    ((input) =>
      fetchInternalGuestReservations(bearerToken, {
        scope: input.scope,
        limit: input.limit,
      }));

  server.registerTool(
    "search_availability",
    {
      title: mcpToolTitle("search_availability"),
      description:
        "Search live public table availability, selectable sections, and deposit/upgrade requirements for the linked venue. Dates must be valid YYYY-MM-DD calendar dates. Party sizes above this token's maxPartySize mandate are rejected.",
      inputSchema: SEARCH_AVAILABILITY_INPUT_SCHEMA,
      annotations: READ_ONLY,
    },
    async ({ date, partySize, sectionId }) => {
      const call = startMcpCall(log, {
        tool: "search_availability",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      if (!isRealServiceDate(date)) {
        call.end("refused");
        return mcpResult(
          {
            status: 400,
            code: "INVALID_DATE",
            error: "`date` must be a real calendar date, YYYY-MM-DD.",
            date,
          },
          true
        );
      }

      if (partySize > token.scopes.maxPartySize) {
        call.end("refused");
        return mcpResult(
          {
            status: 400,
            code: "PARTY_SIZE_EXCEEDED",
            error: `Party size ${partySize} exceeds this linked token's mandate cap of ${token.scopes.maxPartySize} guests.`,
            requestedPartySize: partySize,
            maxPartySize: token.scopes.maxPartySize,
          },
          true
        );
      }

      try {
        const slug = await resolveVenueSlug(token.venueId);
        if (!slug) {
          call.end("error");
          return mcpResult(
            { error: "Availability lookup is not available for this venue right now." },
            true
          );
        }

        const [availability, sections, config] = await Promise.all([
          fetchPublicAvailability(slug, {
            date,
            partySize,
            ...(sectionId ? { sectionId } : {}),
          }),
          fetchPublicSections(slug),
          fetchPublicConfig(slug),
        ]);

        const openSlots = availability.slots.filter((s) => s.available !== false);
        const openOffers = (availability.offers ?? []).filter((s) => s.available !== false);
        const timeZone = config?.ianaTimezone;

        call.end("ok");
        const result = {
          date,
          partySize,
          maxPartySize: token.scopes.maxPartySize,
          ...(timeZone ? { ianaTimezone: timeZone } : {}),
          slots: openSlots.map((slot) => projectSlot(slot, timeZone)),
          ...(openOffers.length > 0
            ? { offers: openOffers.map((slot) => projectSlot(slot, timeZone)) }
            : {}),
          sections: sections.map((section) => ({
            id: section.id,
            name: section.name,
            sortOrder: section.sortOrder,
          })),
          requirements: buildDepositRequirements(config, partySize, token.scopes.maxDepositCents),
          ...(config?.settings.maxPartySize !== undefined &&
          partySize > config.settings.maxPartySize
            ? {
                venuePartySizeNotice: `Party size ${partySize} exceeds the venue's online limit of ${config.settings.maxPartySize} guests.`,
              }
            : {}),
          ...(availability.closure !== undefined ? { closure: availability.closure } : {}),
          ...(availability.bookingPaused !== undefined
            ? { bookingPaused: availability.bookingPaused }
            : {}),
          ...(availability.waitlistTimes && availability.waitlistTimes.length > 0
            ? { waitlistTimes: availability.waitlistTimes }
            : {}),
        };
        const currencyCode = config?.currencyCode;
        return mcpResult(currencyCode ? withPriceTexts(result, currencyCode) : result);
      } catch {
        call.end("error");
        return mcpResult(
          { error: "Couldn't check availability right now. Please try again shortly." },
          true
        );
      }
    }
  );

  server.registerTool(
    "get_venue_info",
    {
      title: mcpToolTitle("get_venue_info"),
      description:
        "Read operating hours, published guest menus, and public guest-facing venue policies and FAQs for the linked venue. " +
        "operatingHours is the usual week; datedHours lists closures and special hours for coming dates and wins over it. " +
        INCOMPLETE_MENU_RULE,
      inputSchema: GET_VENUE_INFO_INPUT_SCHEMA,
      annotations: READ_ONLY,
    },
    async ({ query }) => {
      const call = startMcpCall(log, {
        tool: "get_venue_info",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      try {
        // Hardcoded `audience: "guest_public"`: staff_only entries are never fetched.
        const rawKnowledgePromise = query
          ? knowledgeRepo.search(token.venueId, query, {
              audience: "guest_public",
              limit: MAX_KNOWLEDGE_ENTRIES,
            })
          : knowledgeRepo.list(token.venueId, {
              audience: "guest_public",
              limit: MAX_KNOWLEDGE_ENTRIES,
            });

        const slug = await resolveVenueSlug(token.venueId);
        if (!slug) {
          await rawKnowledgePromise.catch(() => []);
          call.end("error");
          return mcpResult(
            { error: "Venue details are not available right now. Please try again shortly." },
            true
          );
        }

        const [config, menus, rawKnowledge] = await Promise.all([
          fetchPublicConfig(slug),
          fetchPublicMenus(slug),
          rawKnowledgePromise,
        ]);

        if (!config) {
          call.end("error");
          return mcpResult(
            { error: "Venue details are not available right now. Please try again shortly." },
            true
          );
        }

        call.end("ok");
        return mcpResult({
          name: config.name,
          slug: config.slug,
          ianaTimezone: config.ianaTimezone,
          currencyCode: config.currencyCode,
          operatingHours: config.operatingHours,
          ...(await readDatedHours(config.slug, config.ianaTimezone, fetchPublicHours)),
          ...(config.profile ? { profile: config.profile } : {}),
          ...guestMenusPayload(menus, { withCents: true }),
          knowledge: projectPublicKnowledge(rawKnowledge),
        });
      } catch {
        call.end("error");
        return mcpResult(
          { error: "Couldn't read venue information right now. Please try again shortly." },
          true
        );
      }
    }
  );

  server.registerTool(
    "list_my_reservations",
    {
      title: mcpToolTitle("list_my_reservations"),
      description:
        "List upcoming and recent reservations for the guest and venue bound to this token. Caller-supplied guestId or venueId values are not accepted.",
      inputSchema: LIST_MY_RESERVATIONS_INPUT_SCHEMA,
      annotations: READ_ONLY,
    },
    async ({ scope, limit }) => {
      const call = startMcpCall(log, {
        tool: "list_my_reservations",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      try {
        const [result, timeZone] = await Promise.all([
          listGuestReservations({
            venueId: token.venueId,
            guestId: token.guestId,
            scope,
            limit,
          }),
          // The bookings are still worth listing when the venue's zone can't be read.
          resolveVenueSlug(token.venueId)
            .then((slug) => (slug ? fetchPublicConfig(slug) : null))
            .then((config) => config?.ianaTimezone)
            .catch(() => undefined),
        ]);
        if (!result.ok) {
          call.end("error");
          return mcpResult(
            { error: "Couldn't read your reservations right now. Please try again shortly." },
            true
          );
        }

        // Defense-in-depth: strictly retain only rows matching the token's `{ venueId, guestId }`.
        const scoped = result.reservations
          .filter((row) => row.venueId === token.venueId && row.guestId === token.guestId)
          .slice(0, limit)
          .map((row) => projectReservation(row, timeZone));

        call.end("ok");
        return mcpResult({
          scope,
          ...(timeZone ? { ianaTimezone: timeZone } : {}),
          reservations: scoped,
          count: scoped.length,
        });
      } catch {
        call.end("error");
        return mcpResult(
          { error: "Couldn't read your reservations right now. Please try again shortly." },
          true
        );
      }
    }
  );
}
