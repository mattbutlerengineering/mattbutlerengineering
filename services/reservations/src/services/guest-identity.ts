/**
 * Pure identity-resolution helpers for the guest domain.
 *
 * - `applyDietaryRestrictions` — union merge (existing ∪ incoming), update-only-when-new
 * - `buildGuestUpdateData` — compute the Prisma update payload for an existing guest
 *
 * Both functions are pure: they work over pre-fetched data and never touch the database.
 */
import { sameGuestName } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";

type GuestSnapshot = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  dietaryRestrictions: string[] | null;
  notes?: string | null;
};

type IncomingGuestData = {
  name: string;
  email?: string;
  phone?: string;
  dietaryRestrictions?: string[];
  notes?: string;
};

/**
 * Compute the union of two dietary-restriction arrays, preserving order and deduplicating.
 * Returns null when the union is empty.
 */
export function applyDietaryRestrictions(
  existing: string[] | null | undefined,
  incoming: string[] | null | undefined
): string[] | null {
  const existingArr = existing ?? [];
  const incomingArr = incoming ?? [];
  if (existingArr.length === 0 && incomingArr.length === 0) return null;
  const merged = [...existingArr];
  for (const item of incomingArr) {
    if (!merged.includes(item)) {
      merged.push(item);
    }
  }
  return merged.length > 0 ? merged : null;
}

/**
 * Compute the Prisma update payload for an existing guest given incoming booking data.
 * Returns an empty object when no fields need updating (caller should skip the DB write).
 */
export function buildGuestUpdateData(
  existing: GuestSnapshot,
  incoming: IncomingGuestData
): Prisma.GuestUpdateInput {
  const updateData: Prisma.GuestUpdateInput = {};

  // A shared phone or email can belong to someone else, such as a partner. Nothing about one guest
  // is written on another's profile (#14821).
  if (!existing.name) updateData.name = incoming.name;
  else if (!sameGuestName(existing.name, incoming.name)) return updateData;

  if (incoming.email && incoming.email !== existing.email) updateData.email = incoming.email;
  if (incoming.phone && incoming.phone !== existing.phone) updateData.phone = incoming.phone;

  // Set notes when empty, otherwise append on a new line: a typed note is never lost and
  // an existing one never overwritten. A note already contained is not duplicated.
  if (incoming.notes) {
    if (!existing.notes) {
      updateData.notes = incoming.notes;
    } else if (!existing.notes.includes(incoming.notes)) {
      updateData.notes = `${existing.notes}\n${incoming.notes}`;
    }
  }

  if (incoming.dietaryRestrictions && incoming.dietaryRestrictions.length > 0) {
    const existingDietary = existing.dietaryRestrictions;
    const merged = applyDietaryRestrictions(existingDietary, incoming.dietaryRestrictions);
    const hasNewRestrictions =
      merged !== null &&
      (existingDietary === null ||
        merged.length > existingDietary.length ||
        merged.some((r) => !existingDietary.includes(r)));
    if (hasNewRestrictions) {
      updateData.dietaryRestrictions = merged;
    }
  }

  return updateData;
}
