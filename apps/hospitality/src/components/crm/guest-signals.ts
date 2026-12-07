/**
 * Guest signals — the segment, risk and allergy rules `GuestCard` applies, exported once so the
 * Briefing card, the booking history strip and the Timeline sheet read the same facts
 * (ux.md decision (g)).
 */

import type { TFunction } from "i18next";
import { classifyGuestSegment, type GuestRiskScore } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import { DIETARY_RESTRICTION_OPTIONS } from "./guest-form-schema.js";

/** Substrings that mark a dietary restriction as an allergy (ux.md Screen 1). */
export const ALLERGY_KEYWORDS: readonly string[] = ["allergy", "nut", "shellfish", "dairy"];

export type GuestSegmentVariant = "accent" | "success" | "neutral";
export type GuestRiskVariant = "error" | "warning" | "neutral";

/** True when a dietary restriction reads as an allergy (case-insensitive substring match). */
export function isAllergyTag(tag: string): boolean {
  const lower = tag.toLowerCase();
  return ALLERGY_KEYWORDS.some((keyword) => lower.includes(keyword));
}

/** Badge label from the shared segment rule (`classifyGuestSegment` in @mbe/types, also used by the server's segment counts). */
export function getSegmentLabel(visitCount: number, tags: readonly string[] | null): string {
  return classifyGuestSegment(visitCount, tags);
}

export function getSegmentVariant(label: string): GuestSegmentVariant {
  if (label === "VIP") return "accent";
  if (label === "Repeat") return "success";
  return "neutral";
}

/** Lifted from GuestCard unchanged: risky → error, standard → warning, everything else neutral. */
export function getRiskVariant(score: GuestRiskScore): GuestRiskVariant {
  if (score === "risky") return "error";
  if (score === "standard") return "warning";
  return "neutral";
}

/** The displayed words for a segment label (the label itself stays the stable id `getSegmentVariant` reads). */
export function segmentText(label: string, t: TFunction = defaultT): string {
  if (label === "VIP") return t("crm.segment.VIP");
  if (label === "Repeat") return t("crm.segment.Repeat");
  if (label === "New") return t("crm.segment.New");
  return label;
}

/** The displayed words for a risk score. */
export function riskText(score: GuestRiskScore, t: TFunction = defaultT): string {
  if (score === "risky") return t("crm.risk.risky");
  if (score === "standard") return t("crm.risk.standard");
  return t("crm.risk.trusted");
}

type DietaryOption = (typeof DIETARY_RESTRICTION_OPTIONS)[number];

function isDietaryOption(value: string): value is DietaryOption {
  return (DIETARY_RESTRICTION_OPTIONS as readonly string[]).includes(value);
}

/**
 * The displayed words for a dietary restriction. Only the drawer's preset options
 * (`DIETARY_RESTRICTION_OPTIONS`) have a catalog entry — translate those, and pass
 * anything else (free text from older or external data) through unchanged.
 */
export function dietaryRestrictionText(restriction: string, t: TFunction = defaultT): string {
  if (isDietaryOption(restriction)) {
    return t(`crm.drawer.dietaryOption.${restriction}`);
  }
  return restriction;
}
