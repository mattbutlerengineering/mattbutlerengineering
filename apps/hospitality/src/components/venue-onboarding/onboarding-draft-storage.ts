/**
 * Onboarding draft persistence (#10567).
 *
 * The wizard's answers live in a reducer, so a reload or a remount used to throw away ten minutes
 * of setup. This module keeps a snapshot in `localStorage` as the owner goes and hands it back on
 * the next visit. Nothing in it is sensitive: venue name, slug, timezone, hours, settings and the
 * floor plan draft. Tokens and ids of other accounts never enter the wizard state.
 *
 * A draft belongs to the user who wrote it: it records their id, and another user (or an expired
 * draft) reads as no draft and is removed, so one owner's venue id is never replayed for another.
 *
 * Every function is best effort. Blocked or full storage, junk JSON and a snapshot from another
 * schema version all read as "no draft" — the wizard simply starts fresh, as it did before.
 */

export const ONBOARDING_DRAFT_KEY = "mbe-hospitality-onboarding-draft";

/** Bump when the shape of the wizard's data changes, so an old snapshot is dropped, not misread. */
const DRAFT_VERSION = 2;

/** A draft older than this is abandoned setup, not work in progress. */
export const ONBOARDING_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface OnboardingDraft {
  step: number;
  highestStepReached: number;
  /** Per-step answers, keyed as in `OnboardingWizardData`; the wizard re-checks each key. */
  data: Record<string, unknown>;
  /** Launch resume point, so a reload after the venue exists never creates a second one. */
  launch: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDraft(value: unknown): value is OnboardingDraft {
  return (
    isRecord(value) &&
    typeof value.step === "number" &&
    typeof value.highestStepReached === "number" &&
    isRecord(value.data) &&
    isRecord(value.launch)
  );
}

/** The stored draft for this user, or null. A foreign, expired or malformed entry is removed. */
export function loadOnboardingDraft(
  userId: string,
  now: number = Date.now()
): OnboardingDraft | null {
  try {
    const raw = window.localStorage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const usable =
      isRecord(parsed) &&
      parsed.version === DRAFT_VERSION &&
      parsed.userId === userId &&
      typeof parsed.savedAt === "number" &&
      now - parsed.savedAt <= ONBOARDING_DRAFT_TTL_MS &&
      isDraft(parsed.draft);
    if (!usable) {
      clearOnboardingDraft();
      return null;
    }
    return parsed.draft as OnboardingDraft;
  } catch {
    return null;
  }
}

/** False when storage is full or blocked; the draft still holds in memory. */
export function saveOnboardingDraft(
  userId: string,
  draft: OnboardingDraft,
  now: number = Date.now()
): boolean {
  try {
    window.localStorage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({ version: DRAFT_VERSION, userId, savedAt: now, draft })
    );
    return true;
  } catch {
    return false;
  }
}

/** False when storage is blocked, in which case nothing was stored to clear. */
export function clearOnboardingDraft(): boolean {
  try {
    window.localStorage.removeItem(ONBOARDING_DRAFT_KEY);
    return true;
  } catch {
    return false;
  }
}
