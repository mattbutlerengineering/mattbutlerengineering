import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { phoneSearchForms, sameGuestName } from "@mbe/types";
import {
  NO_VENUE,
  calledBy,
  failureLog,
  localDateIn,
  localDateTimeIn,
  localTimeIn,
  notExecuted,
  readFailure,
  writeFailure,
  type ApiClient,
} from "./gen-tool-support.js";
import { runWrite } from "./gen-write-outcome.js";

/**
 * Chat tools for the guest directory (#7927): add a guest, update tags, dietary
 * restrictions and contact details, add a staff note, and win back lapsing
 * guests. Guests are named the way staff say them; contact details are input
 * only and never read back into the chat.
 */

type Guest = Awaited<ReturnType<ApiClient["guests"]["get"]>>;
type GuestReservation = Awaited<ReturnType<ApiClient["reservations"]["list"]>>["data"][number];

const DOSSIER_RESERVATIONS_LIMIT = 25;
const DOSSIER_LIST_CAP = 5;
const CANCELLED_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "NO_SHOW"]);

function dossierGuest(guest: Guest, timeZone: string | undefined) {
  return {
    id: guest.id,
    name: guest.name,
    tags: guest.tags ?? [],
    dietaryRestrictions: guest.dietaryRestrictions ?? [],
    ...(guest.notes ? { notes: guest.notes } : {}),
    staffNotes: (guest.staffNotes ?? []).map((n) => n.text),
    stats: {
      visitCount: guest.visitCount,
      ...(typeof guest.noShowCount === "number" ? { noShowCount: guest.noShowCount } : {}),
      ...(guest.riskScore ? { riskScore: guest.riskScore } : {}),
      ...(guest.lastVisit ? { lastVisit: localDateIn(guest.lastVisit, timeZone) } : {}),
    },
  };
}

function summarizeDossierReservation(
  row: GuestReservation,
  timeZone: string | undefined,
  locale: string | undefined
) {
  const localTime = localTimeIn(row.startTime, timeZone);
  const localDateTime = localDateTimeIn(row.startTime, timeZone, locale);
  const tableName = (row as { table?: { name?: string | null } | null }).table?.name;
  return {
    id: row.id,
    ...(row.date ? { date: row.date } : {}),
    ...(localTime ? { localTime } : {}),
    ...(localDateTime ? { localDateTime } : {}),
    partySize: row.partySize,
    status: row.status,
    ...(tableName ? { table: tableName } : {}),
    ...(row.occasion ? { occasion: row.occasion } : {}),
    ...(row.notes ? { notes: row.notes } : {}),
  };
}

function splitGuestReservations(
  rows: readonly GuestReservation[],
  timeZone: string | undefined,
  locale: string | undefined
) {
  const nowMs = Date.now();
  const upcoming: GuestReservation[] = [];
  const recent: GuestReservation[] = [];
  for (const row of rows) {
    const startMs = Date.parse(row.startTime);
    if (!Number.isNaN(startMs) && startMs >= nowMs && !CANCELLED_STATUSES.has(row.status)) {
      upcoming.push(row);
    } else {
      recent.push(row);
    }
  }
  upcoming.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  recent.sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
  return {
    upcomingReservations: upcoming
      .slice(0, DOSSIER_LIST_CAP)
      .map((r) => summarizeDossierReservation(r, timeZone, locale)),
    recentReservations: recent
      .slice(0, DOSSIER_LIST_CAP)
      .map((r) => summarizeDossierReservation(r, timeZone, locale)),
  };
}

const GuestDossierInputSchema = z
  .object({
    guestId: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Guest ID when already known (e.g. from recent entities)"),
    guestName: z.string().min(1).optional().describe("Guest name to look up"),
    contact: z
      .string()
      .min(1)
      .optional()
      .describe("Only when two guests share a name: phone or email"),
  })
  .refine((input) => Boolean(input.guestId || input.guestName), {
    message: "Provide guestId or guestName.",
  });

const GuestRefSchema = {
  guest: z.string().min(1).describe("The guest's name, as on their profile"),
  contact: z
    .string()
    .min(1)
    .optional()
    .describe("Only when two guests share the name: this guest's phone or email"),
};

/** A guest as the chat may show it: never their email or phone. */
function shown(guest: Guest) {
  return {
    name: guest.name,
    visitCount: guest.visitCount,
    tags: guest.tags ?? [],
    dietaryRestrictions: guest.dietaryRestrictions ?? [],
  };
}

/**
 * A win-back with no answer may or may not have gone out. The server claims a send before it
 * calls the email provider and records the send only once the provider accepts it, so
 * `list_lapsing_guests` tells a confirmed send (`lastWinBackAt`) from an attempt that was never
 * confirmed (`winBackAttemptedAt`). The server refuses a second send for a week after either.
 */
function winBackUnsure(name: string): string {
  return `Couldn't confirm the win-back message to ${name} was sent. Check ${name} in list_lapsing_guests: lastWinBackAt is the last send the email provider confirmed, and winBackAttemptedAt is an attempt that may not have gone out. The server won't send another for a week after either; both null means nothing was recorded. Tell the user which it is.`;
}

/** The server refuses a second win-back for a week after a send or an attempt; refuse it here first. */
const WIN_BACK_COOLDOWN_MS = 7 * 86_400_000;

function recentWinBack(g: { lastWinBackAt?: string | null; winBackAttemptedAt?: string | null }) {
  return [g.lastWinBackAt, g.winBackAttemptedAt].some(
    (at) => at && Date.now() - new Date(at).getTime() < WIN_BACK_COOLDOWN_MS
  );
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether `contact` is the guest's email, or their phone or part of it in any format. */
function hasContact(guest: Guest, contact: string): boolean {
  if (guest.email && sameText(guest.email, contact)) return true;
  if (contact.includes("@")) return false;
  const phone = guest.phone?.replace(/\D/g, "") ?? "";
  return phoneSearchForms(contact).some((digits) => phone.includes(digits));
}

/**
 * The one guest called `name` at the venue, told apart by `contact` (phone or email)
 * when two share it. Never a guess, and never a new guest.
 */
async function findGuest(
  api: ApiClient,
  venueId: string,
  name: string,
  contact: string | undefined
): Promise<{ guest: Guest } | { error: string }> {
  const { data } = await api.guests.search({ venueId, query: name });
  // The search is venue-scoped; a record from another venue is refused all the same.
  const own = data.filter((g) => g.venueId === venueId);
  const reachable = contact ? own.filter((g) => hasContact(g, contact)) : own;
  const matches = calledBy(name, reachable, (g) => g.name);
  if (matches.length === 1) return { guest: matches[0]! };
  if (matches.length === 0) {
    return {
      error: `No guest called ${name}${contact ? ` with that phone or email` : ""} was found.`,
    };
  }
  return {
    error: `${matches.length} guests are called ${name}. Ask for this guest's phone or email to tell them apart.`,
  };
}

const UpdateGuestInputSchema = z
  .object({
    ...GuestRefSchema,
    name: z.string().min(1).optional().describe("A corrected name"),
    phone: z.string().min(1).optional().describe("A new phone number"),
    email: z.email().optional().describe("A new email address"),
    addTags: z.array(z.string().min(1)).min(1).optional().describe("Tags to add"),
    removeTags: z.array(z.string().min(1)).min(1).optional().describe("Tags to remove"),
    dietaryRestrictions: z
      .array(z.string().min(1))
      .optional()
      .describe("The guest's full list of dietary restrictions (replaces the current list)"),
    notes: z
      .string()
      .min(1)
      .max(1000)
      .optional()
      .describe("New profile notes (replaces them); for a dated staff note use add_guest_note"),
  })
  .refine(
    (input) =>
      [
        input.notes,
        input.name,
        input.phone,
        input.email,
        input.addTags,
        input.removeTags,
        input.dietaryRestrictions,
      ].some((v) => v !== undefined),
    { message: "Say what to change: a name, phone, email, tags, dietary restrictions or notes" }
  );

export function createGuestTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  {
    venueId,
    timeZone,
    locale,
  }: {
    readonly venueId?: string | undefined;
    readonly timeZone?: string | undefined;
    readonly locale?: string | undefined;
  }
): ToolSet {
  return {
    // ── Read ───────────────────────────────────────────────
    get_guest_dossier: tool({
      description:
        "Get a guest's full dossier in one call: profile, tags, dietary restrictions, notes, visit/risk stats, and upcoming/recent reservations. Prefer guestId when known.",
      inputSchema: GuestDossierInputSchema,
      execute: async ({ guestId, guestName, contact }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId, hasGuestId: Boolean(guestId) }, "get_guest_dossier tool called");
        try {
          let resolvedId = guestId;
          let fallbackGuest: Guest | undefined;
          if (!resolvedId) {
            const found = await findGuest(api, venueId, guestName!, contact);
            if ("error" in found) return found;
            resolvedId = found.guest.id;
            fallbackGuest = found.guest;
          }
          const [guestRes, reservationsRes] = await Promise.allSettled([
            api.guests.get(resolvedId),
            api.reservations.list({
              venueId,
              guestId: resolvedId,
              limit: DOSSIER_RESERVATIONS_LIMIT,
            }),
          ]);
          const loadedGuest = guestRes.status === "fulfilled" ? guestRes.value : fallbackGuest;
          if (!loadedGuest) {
            const err = guestRes.status === "rejected" ? guestRes.reason : new Error("not found");
            log.error({ ...failureLog(err), venueId }, "get_guest_dossier failed");
            return readFailure(err, "the guest dossier");
          }
          // Enforce strict venue isolation: cross-venue guestId answers same not-found as missing.
          if (loadedGuest.venueId !== venueId) {
            return { error: "No guest was found." };
          }
          if (reservationsRes.status === "rejected") {
            log.error(
              { ...failureLog(reservationsRes.reason), venueId },
              "get_guest_dossier reservations partial failure"
            );
            return {
              guest: dossierGuest(loadedGuest, timeZone),
              unavailable: ["reservations"],
            };
          }
          const venueRows = reservationsRes.value.data.filter((r) => r.venueId === venueId);
          return {
            guest: dossierGuest(loadedGuest, timeZone),
            ...splitGuestReservations(venueRows, timeZone, locale),
          };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "get_guest_dossier failed");
          return readFailure(err, "the guest dossier");
        }
      },
    }),

    list_lapsing_guests: tool({
      description:
        "List regular guests who are overdue for a visit (win-back candidates), most overdue first, with lastWinBackAt (the last win-back the email provider confirmed, null = none) and winBackAttemptedAt (an attempt never confirmed, which may not have gone out, null = none).",
      inputSchema: z.object({}),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "list_lapsing_guests tool called");
        try {
          const lapsing = await api.guests.getLapsing(venueId);
          return {
            guests: [...lapsing]
              .sort((a, b) => b.daysOverdue - a.daysOverdue)
              .map((g) => ({
                name: g.name,
                daysSinceLastVisit: g.daysSinceLastVisit,
                daysOverdue: g.daysOverdue,
                lastWinBackAt: localDateIn(g.lastWinBackAt, timeZone) ?? null,
                winBackAttemptedAt: localDateIn(g.winBackAttemptedAt, timeZone) ?? null,
              })),
          };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "list_lapsing_guests failed");
          return readFailure(err, "lapsing guests");
        }
      },
    }),

    // ── Write (each runs only after the user confirms) ─────
    add_guest: tool({
      description:
        "Add a guest to the directory. Needs a phone number or an email; an existing guest with the same email or phone is reused, not duplicated. Requires confirmation.",
      inputSchema: z
        .object({
          name: z.string().min(1).describe("The guest's name"),
          phone: z.string().min(1).optional().describe("The guest's phone number"),
          email: z.email().optional().describe("The guest's email address"),
          dietaryRestrictions: z
            .array(z.string().min(1))
            .optional()
            .describe("Dietary restrictions, when the user gives them"),
        })
        // The server refuses a guest it can't reach; catch it before the confirm bar.
        .refine((input) => Boolean(input.phone || input.email), {
          message: "A phone number or an email is required to add a guest",
        }),
      execute: async ({ name, phone, email, dietaryRestrictions }) =>
        runWrite(
          {
            action: "add the guest",
            onError: (err) => log.error({ ...failureLog(err), venueId }, "add_guest failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId }, "add_guest tool called");
            // The write is the tool's first call, so any failure may have saved.
            steps.sending("search_guests");
            const saved = await api.guests.findOrCreate({
              venueId,
              name,
              ...(phone ? { phone } : {}),
              ...(email ? { email } : {}),
              ...(dietaryRestrictions ? { dietaryRestrictions } : {}),
            });
            if (!sameGuestName(saved.name, name)) {
              return {
                alreadyOnFile: true,
                unchanged: true,
                guest: shown(saved),
                note: `This phone or email already belongs to ${saved.name}, so no profile was added for ${name}. Their profile is unchanged and nothing given was saved, dietary restrictions included. Tell the user.`,
              };
            }
            return { saved: true, guest: shown(saved) };
          }
        ),
    }),

    update_guest: tool({
      description:
        "Update a guest's profile: correct their name, phone or email, add or remove tags, or replace their dietary restrictions. Requires confirmation.",
      inputSchema: UpdateGuestInputSchema,
      execute: async (input) =>
        runWrite(
          {
            action: "update the guest",
            onError: (err) => log.error({ ...failureLog(err), venueId }, "update_guest failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId }, "update_guest tool called");
            const found = await findGuest(api, venueId, input.guest, input.contact);
            if ("error" in found) return found;
            const current = found.guest.tags ?? [];
            const tagsChange = input.addTags || input.removeTags;
            const tags = tagsChange
              ? [
                  ...current.filter(
                    (tag) => !(input.removeTags ?? []).some((r) => sameText(r, tag))
                  ),
                  ...(input.addTags ?? []).filter((tag) => !current.some((c) => sameText(c, tag))),
                ]
              : undefined;
            steps.sending("search_guests");
            const updated = await api.guests.update(found.guest.id, {
              ...(input.name ? { name: input.name } : {}),
              ...(input.phone ? { phone: input.phone } : {}),
              ...(input.email ? { email: input.email } : {}),
              ...(tags ? { tags } : {}),
              ...(input.dietaryRestrictions
                ? { dietaryRestrictions: input.dietaryRestrictions }
                : {}),
              ...(input.notes ? { notes: input.notes } : {}),
            });
            return { updated: true, guest: shown(updated) };
          }
        ),
    }),

    add_guest_note: tool({
      description:
        "Add a staff note to a guest's profile (seen by staff only). Requires confirmation.",
      inputSchema: z.object({
        ...GuestRefSchema,
        text: z.string().min(1).max(1000).describe("The note"),
      }),
      execute: async ({ guest, contact, text }) =>
        runWrite(
          {
            action: "add the note",
            onError: (err) => log.error({ ...failureLog(err), venueId }, "add_guest_note failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId }, "add_guest_note tool called");
            const found = await findGuest(api, venueId, guest, contact);
            if ("error" in found) return found;
            steps.sending("search_guests");
            await api.guests.addNote(found.guest.id, text);
            return { noted: true, guest: found.guest.name };
          }
        ),
    }),

    send_win_back: tool({
      description:
        "Send a lapsing guest the venue's win-back message, inviting them back. Only guests from list_lapsing_guests. Requires confirmation.",
      inputSchema: z.object({
        guest: z.string().min(1).describe("The lapsing guest's name, as listed"),
      }),
      execute: async ({ guest }) => {
        const action = "send the win-back message";
        // The listed name, once there is one: the unsure wording names the guest.
        let recipient = guest;
        return runWrite(
          {
            action,
            onError: (err) => log.error({ ...failureLog(err), venueId }, "send_win_back failed"),
            describeSent: (err) => writeFailure(err, { action, unsure: winBackUnsure(recipient) }),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId }, "send_win_back tool called");
            const lapsing = await api.guests.getLapsing(venueId);
            const matches = calledBy(guest, lapsing, (g) => g.name);
            if (matches.length !== 1) {
              return {
                error:
                  matches.length === 0
                    ? `${guest} isn't on the lapsing guest list, so no win-back was sent.`
                    : `More than one lapsing guest is called ${guest}. Send it from the Dashboard instead.`,
              };
            }
            if (recentWinBack(matches[0]!)) {
              return {
                error: `A win-back for ${matches[0]!.name} was already sent or attempted in the last week, so none was sent now.`,
              };
            }
            recipient = matches[0]!.name;
            steps.sending("list_lapsing_guests");
            const { sent } = await api.guests.sendWinBack(matches[0]!.guestId);
            // An unsent message is reported as an error so the chat never shows a saved card.
            return sent
              ? { sent: true, guest: recipient }
              : notExecuted({
                  sent: false,
                  guest: recipient,
                  error: `The message to ${recipient} wasn't sent, usually because of the guest's contact preferences. Say so.`,
                });
          }
        );
      },
    }),
  };
}
