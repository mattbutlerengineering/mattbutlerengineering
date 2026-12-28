import { ApiClientError } from "@mbe/api-client";
import type { TFunction } from "i18next";
import { describeGuestApiError } from "../../lib/describe-api-error.js";

/** Why a guest could not join the waitlist for a time, and what to do instead. */
export function describeWaitlistJoinRefusal(err: unknown, t: TFunction): string {
  if (!(err instanceof ApiClientError) || err.statusCode !== 409) {
    return describeGuestApiError(err, t).detail;
  }
  return err.problemDetails.code === "available"
    ? t("bookingWidget.timeWaitlist.joinOpenNow")
    : t("bookingWidget.timeWaitlist.joinRefused");
}

/** Why a texted offer could not be claimed. */
export function describeOfferRefusal(err: unknown, t: TFunction): string {
  const statusCode = err instanceof ApiClientError ? err.statusCode : null;
  if (statusCode === 410) return t("bookingWidget.timeWaitlist.offerExpired");
  if (statusCode === 409 || statusCode === 404) {
    const { keptPlace } = (err as ApiClientError).problemDetails as { keptPlace?: unknown };
    return keptPlace === true
      ? t("bookingWidget.timeWaitlist.offerGoneKeptPlace")
      : t("bookingWidget.timeWaitlist.offerGone");
  }
  return describeGuestApiError(err, t).detail;
}
