import type { ErrorCategory } from "@mbe/api-client";
import type { TFunction } from "i18next";
import enUS from "../i18n/catalogs/en-US.json";
import { defaultT } from "../i18n/default-t.js";

/**
 * One voice for bad news (architecture § "One voice for bad news"; ux.md § Copy).
 *
 * Turns anything thrown at a Host — an `ApiClientError`, the `TypeError` fetch throws when the
 * network is gone, the `DOMException` an aborted or timed-out request leaves behind, or nothing
 * recognisable — into the house sentence for its category, plus what the surface may offer next.
 * The raw message survives only as `raw`, for the "Show details" block; it is never the sentence.
 *
 * Mirrors `describe-auth-error.ts`, which owns the sign-in voice.
 */

export type ApiErrorCategory = ErrorCategory | "network" | "timeout";

/** The control a surface offers for this category (ux.md § Copy, "Retry?" column). */
export type ErrorRecovery = "retry" | "edit" | "sign-in" | "refresh" | "none";

export interface ApiErrorDescription {
  readonly category: ApiErrorCategory;
  /** The sentence shown to a person — never a request line, never `undefined`, never a bare code. */
  readonly detail: string;
  readonly retryable: boolean;
  readonly recovery: ErrorRecovery;
  /** The original message (`error.message`, or `String(error)`), for the details block only. */
  readonly raw: string;
}

type CopyRow = Pick<ApiErrorDescription, "detail" | "retryable" | "recovery">;

const RETRY: Pick<CopyRow, "retryable" | "recovery"> = { retryable: true, recovery: "retry" };
const EDIT: Pick<CopyRow, "retryable" | "recovery"> = { retryable: false, recovery: "edit" };

const COPY_BEHAVIOUR: Readonly<Record<ApiErrorCategory, Omit<CopyRow, "detail">>> = {
  network: RETRY,
  timeout: RETRY,
  // Never "nothing was changed" in serverError copy: a 5xx from a gateway can follow a write that committed.
  serverError: RETRY,
  rateLimited: RETRY,
  conflict: EDIT,
  validationError: EDIT,
  badRequest: EDIT,
  unauthorized: { retryable: false, recovery: "sign-in" },
  forbidden: { retryable: false, recovery: "none" },
  notFound: { retryable: false, recovery: "refresh" },
  unknown: RETRY,
};

/**
 * ux.md § Copy, verbatim, in en-US. The sentences live in the `apiError` catalog block (en-US,
 * es-MX, fr-CA); this export is the en-US source for tests and snapshots. `describeApiError`
 * resolves the sentence at call time in the active language.
 */
export const ERROR_COPY: Readonly<Record<ApiErrorCategory, CopyRow>> = Object.fromEntries(
  (Object.keys(COPY_BEHAVIOUR) as ApiErrorCategory[]).map((category) => [
    category,
    { detail: enUS.apiError[category], ...COPY_BEHAVIOUR[category] },
  ])
) as Record<ApiErrorCategory, CopyRow>;

/** Categories whose `problemDetails.detail` is written for the person filling the form. */
const SHOWS_PROBLEM_DETAIL: ReadonlySet<ApiErrorCategory> = new Set([
  "conflict",
  "validationError",
  "badRequest",
]);

const API_CATEGORIES: ReadonlySet<string> = new Set<ErrorCategory>([
  "badRequest",
  "unauthorized",
  "forbidden",
  "notFound",
  "conflict",
  "validationError",
  "rateLimited",
  "serverError",
  "unknown",
]);

interface ApiClientErrorLike {
  readonly category: ErrorCategory;
  readonly problemDetails: {
    readonly detail?: unknown;
    readonly code?: unknown;
    readonly guestMessage?: unknown;
    readonly reason?: unknown;
    readonly limits?: unknown;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Structural check rather than `instanceof ApiClientError`: consumers' tests routinely mock
 * `@mbe/api-client`, and a mocked class makes `instanceof` throw — this must never throw.
 */
function isApiClientError(error: unknown): error is ApiClientErrorLike {
  return (
    isRecord(error) &&
    typeof error.category === "string" &&
    API_CATEGORIES.has(error.category) &&
    isRecord(error.problemDetails)
  );
}

function isTimeout(error: unknown): boolean {
  return isRecord(error) && (error.name === "TimeoutError" || error.name === "AbortError");
}

function rawMessage(error: unknown): string {
  if (isRecord(error) && typeof error.message === "string") return error.message;
  return String(error);
}

/** A `problemDetails.detail` worth showing: non-blank, not a bare status code, not "undefined". */
function humanProblemDetail(problemDetails: ApiClientErrorLike["problemDetails"]): string | null {
  const detail = typeof problemDetails.detail === "string" ? problemDetails.detail.trim() : "";
  if (detail === "" || detail === "undefined" || /^\d{3}$/.test(detail)) return null;
  return detail;
}

type BookingCopy = (typeof enUS)["newReservation"]["check"];

const hasKey = <T extends object>(copy: T, key: unknown): key is keyof T & string =>
  typeof key === "string" && Object.hasOwn(copy, key);

/** A refusal that carries a code we have words for, in the reader's language; else `null`. */
function codedRefusal(
  { code, reason, guestMessage, limits }: ApiClientErrorLike["problemDetails"],
  t: TFunction
): string | null {
  const copy: BookingCopy = enUS.newReservation.check;
  if (hasKey(enUS.staffRefusal, code)) return t(`staffRefusal.${code}`);
  if (code === "outside-availability") {
    if (typeof guestMessage === "string" && guestMessage.trim()) return guestMessage;
    return hasKey(copy.reason, reason) ? t(`newReservation.check.reason.${reason}`) : null;
  }
  if (code !== "soft-limit" || !Array.isArray(limits)) return null;
  const known = limits.filter((limit) => hasKey(copy.limit, limit));
  if (known.length === 0) return null;
  return t("newReservation.check.pastLimits", {
    limits: known.map((limit) => t(`newReservation.check.limit.${limit}`)).join(", "),
  });
}

/** Translated sentences for the refusals a guest meets that carry a code. */
const GUEST_CODE_COPY: Readonly<Record<string, keyof typeof enUS.guestApiError>> = {
  CONTACT_REQUIRED: "contactRequired",
  INVALID_GUEST_PHONE: "invalidPhone",
  MEMBER_CAP_REACHED: "memberCap",
  "outside-availability": "timeUnavailable",
  "soft-limit": "timeUnavailable",
};

/**
 * The server's reason, if this guest can read it: the venue's own words always, and our own
 * sentences, which are English only, when the page is in English (#14783).
 */
export function guestProblemDetail(
  problemDetails: ApiClientErrorLike["problemDetails"],
  t: TFunction
): string | null {
  const { guestMessage } = problemDetails;
  if (typeof guestMessage === "string" && guestMessage.trim()) return guestMessage;
  // A language without its own catalog sentence reads the en-US one.
  const inEnglish = t("guestApiError.unknown") === enUS.guestApiError.unknown;
  return inEnglish ? humanProblemDetail(problemDetails) : null;
}

function guestRefusal(
  problemDetails: ApiClientErrorLike["problemDetails"],
  t: TFunction
): string | null {
  const key = GUEST_CODE_COPY[String(problemDetails.code)];
  return guestProblemDetail(problemDetails, t) ?? (key ? t(`guestApiError.${key}`) : null);
}

type CopyBlock = "apiError" | "bookingApiError" | "guestApiError";

function describe(
  category: ApiErrorCategory,
  raw: string,
  t: TFunction,
  copy: CopyBlock,
  detail?: string
): ApiErrorDescription {
  // `bookingApiError` holds only the sentences that differ from `apiError`.
  const key =
    copy !== "bookingApiError"
      ? (`${copy}.${category}` as const)
      : hasKey(enUS.bookingApiError, category)
        ? (`bookingApiError.${category}` as const)
        : (`apiError.${category}` as const);
  return {
    category,
    ...COPY_BEHAVIOUR[category],
    detail: detail ?? t(key),
    raw,
  };
}

function describeWith(copy: CopyBlock, error: unknown, t: TFunction): ApiErrorDescription {
  const raw = rawMessage(error);

  if (isApiClientError(error)) {
    const shown = SHOWS_PROBLEM_DETAIL.has(error.category)
      ? copy === "guestApiError"
        ? guestRefusal(error.problemDetails, t)
        : (codedRefusal(error.problemDetails, t) ?? humanProblemDetail(error.problemDetails))
      : null;
    return describe(error.category, raw, t, copy, shown ?? undefined);
  }
  if (isTimeout(error)) return describe("timeout", raw, t, copy);
  if (error instanceof TypeError) return describe("network", raw, t, copy);
  return describe("unknown", raw, t, copy);
}

/** What a member of staff reads when a request fails. Guest screens use {@link describeGuestApiError}. */
export function describeApiError(error: unknown, t: TFunction = defaultT): ApiErrorDescription {
  return describeWith("apiError", error, t);
}

/**
 * For staff screens that act on a booking: a 404, conflict or refused form there is about a
 * reservation, table or time, which the neutral default of {@link describeApiError} cannot say.
 */
export function describeBookingError(error: unknown, t: TFunction = defaultT): ApiErrorDescription {
  return describeWith("bookingApiError", error, t);
}

/**
 * The same description worded for a guest, who has no manager, grid or venue connection to check.
 * Guest surfaces run their own i18next instance, so they pass its `t`: otherwise the sentence
 * follows the staff language instead of the one the guest picked.
 */
export function describeGuestApiError(
  error: unknown,
  t: TFunction = defaultT
): ApiErrorDescription {
  return describeWith("guestApiError", error, t);
}
