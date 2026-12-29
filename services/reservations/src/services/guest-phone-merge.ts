import { isValidGuestPhone } from "@mbe/types";
import type { CountryCode } from "libphonenumber-js";
import { normalizeGuestPhone } from "./guest-phone.js";

type ContactPreference = "email_only" | "sms_only" | "both" | "transactional_only";

export interface MergeableGuest {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  notes: string | null;
  visitCount: number;
  noShowCount: number;
  lastNoShowAt: Date | null;
  lifetimeSpendCents: number | null;
  lastVisit: Date | null;
  tags: unknown;
  dietaryRestrictions: unknown;
  staffNotes: unknown;
  communicationPreference: ContactPreference;
  stripeCustomerId: string | null;
  unsubscribed: boolean;
  createdAt: Date;
  hasMembership: boolean;
  hasLiveAgentToken: boolean;
}

export type MergedGuestData = Partial<
  Omit<
    MergeableGuest,
    "id" | "name" | "email" | "createdAt" | "hasMembership" | "hasLiveAgentToken" | "tags"
  > & { tags: string[]; dietaryRestrictions: string[]; staffNotes: unknown[] }
>;

export type ReviewReason =
  "number" | "name" | "email" | "stripe_customer" | "membership" | "agent_token";

export type PhoneMergePlan =
  | { kind: "merge"; survivorId: string; absorbedIds: string[]; data: MergedGuestData }
  | { kind: "review"; reasons: ReviewReason[]; guestIds: string[] };

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Every distinct entry, ignoring letter case and keeping the first spelling. */
function union(lists: unknown[]): string[] {
  const seen = new Map<string, string>();
  for (const entry of lists.flatMap(asList)) {
    if (typeof entry !== "string") continue;
    const key = entry.trim().toLowerCase();
    if (key && !seen.has(key)) seen.set(key, entry);
  }
  return [...seen.values()];
}

const latest = (dates: Array<Date | null>): Date | null =>
  dates.reduce((max, date) => (date && (!max || date > max) ? date : max), null);

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** Never widens what a guest agreed to: two different limits leave only transactional messages. */
function strictestPreference(guests: readonly MergeableGuest[]): ContactPreference {
  const limits = new Set(
    guests.map((guest) => guest.communicationPreference).filter((value) => value !== "both")
  );
  if (limits.size > 1) return "transactional_only";
  return [...limits][0] ?? "both";
}

/** A placeholder such as "000-000-0000" or "call 1" is shared by strangers. */
function isRealNumber(phone: string | null): boolean {
  const digits = normalizeGuestPhone(phone, null)?.replace("+", "") ?? "";
  return isValidGuestPhone(digits) && new Set(digits).size > 1;
}

const nameWords = (name: string): string[] =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

/** "Ana" and "Ana Ruiz" may be one person; "Ana Ruiz" and "Ben Ruiz" are not. */
export function namesAgree(guests: ReadonlyArray<Pick<MergeableGuest, "name">>): boolean {
  const names = guests.map((guest) => nameWords(guest.name));
  const longest = names.reduce((a, b) => (b.length > a.length ? b : a), []);
  return names.every((words) => words.every((word) => longest.includes(word)));
}

/** Facts that say the profiles may be different people, or that merging would widen access. */
function clashes(guests: readonly MergeableGuest[]): ReviewReason[] {
  const distinct = (values: Array<string | null>) => new Set(values.filter(Boolean)).size;
  const reasons: ReviewReason[] = [];
  if (!isRealNumber(guests[0]?.phone ?? null)) reasons.push("number");
  if (!namesAgree(guests)) reasons.push("name");
  // Emailed unsubscribe links carry the guest id, so a profile that has an email is never absorbed.
  if (guests.filter((guest) => guest.email).length > 1) reasons.push("email");
  if (distinct(guests.map((guest) => guest.stripeCustomerId)) > 1) reasons.push("stripe_customer");
  if (guests.filter((guest) => guest.hasMembership).length > 1) reasons.push("membership");
  if (guests.some((guest) => guest.hasLiveAgentToken)) reasons.push("agent_token");
  return reasons;
}

/**
 * How to fold profiles that share one normalised phone into a single profile (#14314).
 *
 * The profile with an email is kept, so links already emailed to it still work; otherwise the one
 * with the most visits, then the oldest.
 * Counts add up; allergies, tags and notes are unioned; an opt-out on any profile holds.
 */
export function planPhoneMerge(
  guests: readonly MergeableGuest[],
  country: CountryCode | null
): PhoneMergePlan {
  const ranked = [...guests].sort(
    (a, b) =>
      Number(Boolean(b.email)) - Number(Boolean(a.email)) ||
      b.visitCount - a.visitCount ||
      a.createdAt.getTime() - b.createdAt.getTime()
  );
  const [survivor, ...absorbed] = ranked;
  if (!survivor) throw new Error("planPhoneMerge needs at least one guest");
  const phone = normalizeGuestPhone(survivor.phone, country);

  if (absorbed.length === 0) {
    return { kind: "merge", survivorId: survivor.id, absorbedIds: [], data: { phone } };
  }

  const reasons = clashes(guests);
  if (reasons.length > 0) {
    return { kind: "review", reasons, guestIds: guests.map((guest) => guest.id) };
  }

  const spends = ranked.map((guest) => guest.lifetimeSpendCents).filter((value) => value !== null);
  const notes = [...new Set(ranked.map((guest) => guest.notes?.trim()).filter(Boolean))];
  const staffNotes = ranked
    .flatMap((guest) => asList(guest.staffNotes) as Array<{ createdAt: string }>)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  return {
    kind: "merge",
    survivorId: survivor.id,
    absorbedIds: absorbed.map((guest) => guest.id),
    data: {
      phone,
      stripeCustomerId: ranked.find((guest) => guest.stripeCustomerId)?.stripeCustomerId ?? null,
      notes: notes.length > 0 ? notes.join("\n") : null,
      visitCount: sum(ranked.map((guest) => guest.visitCount)),
      noShowCount: sum(ranked.map((guest) => guest.noShowCount)),
      lifetimeSpendCents: spends.length > 0 ? sum(spends) : null,
      lastVisit: latest(ranked.map((guest) => guest.lastVisit)),
      lastNoShowAt: latest(ranked.map((guest) => guest.lastNoShowAt)),
      tags: union(ranked.map((guest) => guest.tags)),
      dietaryRestrictions: union(ranked.map((guest) => guest.dietaryRestrictions)),
      staffNotes,
      communicationPreference: strictestPreference(ranked),
      unsubscribed: ranked.some((guest) => guest.unsubscribed),
    },
  };
}
