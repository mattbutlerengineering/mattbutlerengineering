import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Banner, Button, Text, useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";
import { useReopenClosure } from "../../hooks/useClosures.js";
import { useNow } from "../../hooks/useNow.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { minutesOfDayIn, venueDate } from "../../utils/service-day.js";
import { isPauseInForce } from "./close-draft.js";
import { clockHour } from "../../utils/clock-hour.js";
import { pauseEnd, pauseEndText } from "./pause-end.js";
import { minuteText } from "./closure-band.js";
import { conflictOf } from "./conflict-problem.js";
import { onlineSeatingLeft } from "./online-seatings.js";
import { refusalSentence, useAvailabilitySaver } from "./availability-saver.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";

export interface OnlinePausedBannerProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  /** The open pause. It may also pause phone or waitlist, which Resume leaves paused. */
  readonly rule: DateRule;
  /** Only a Manager can resume; a Host sees the banner without the button. */
  readonly canResume: boolean;
}

/**
 * "Online booking paused · Resume" above the calendar (ux.md F5 step 9). Before its start time a
 * pause says when it starts instead, and Resume, with nothing paused yet, reads as removing it.
 */
export function OnlinePausedBanner({ venueId, state, rule, canResume }: OnlinePausedBannerProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const reopen = useReopenClosure();
  const saver = useAvailabilitySaver(venueId);
  const refresh = useRefreshAvailability();
  const [resuming, setResuming] = useState(false);
  // A refusal stays beside the banner, where it can be re-read (ADR-057); a retry clears it.
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const format = useVenueFormat();
  const now = useNow();
  const { timeZone } = format;
  const today = venueDate(now, timeZone);
  const minute = minutesOfDayIn(now, timeZone);
  const waitingFrom =
    rule.window && !isPauseInForce(rule, state.config, timeZone, today, minute)
      ? rule.window.from
      : null;
  const waiting = waitingFrom !== null;
  const end = pauseEnd(rule, today);
  const others = (rule.bookingTypes ?? []).filter((channel) => channel !== "online");

  const refused = (description: string) =>
    setFailure({
      title: t(waiting ? "availability.paused.removeError" : "availability.paused.resumeError"),
      text: description,
    });

  const resume = async () => {
    setResuming(true);
    setFailure(null);
    try {
      if (others.length === 0) {
        // What this banner read of the pause: a channel a teammate added since would go with it.
        const children = state.config.dateRules.filter((r) => r.seriesId === rule.id);
        await reopen.mutateAsync({
          venueId,
          ruleId: rule.id,
          tellCancelledGuests: false,
          seen: { rule, children },
        });
      } else {
        // The pause also holds another channel: take online out of it and leave the rest paused.
        const result = await saver.save({
          changes: { upsert: { dateRules: [{ ...rule, bookingTypes: others }] }, remove: {} },
          baseVersion: state.version,
          scopeConflicts: "keep",
        });
        if (result.kind !== "saved") {
          refused(refusalSentence(result, t));
          return;
        }
      }
      toast({
        title: t(waiting ? "availability.paused.removed" : "availability.paused.resumed"),
        variant: "success",
      });
    } catch (error) {
      // A retry must not resend the version that just lost.
      if (conflictOf(error)?.code === "version-conflict") refresh();
      refused(describeApiError(error).detail);
    } finally {
      setResuming(false);
    }
  };

  return (
    <div data-testid="online-paused">
      <Banner
        variant="warning"
        action={
          canResume ? (
            <Button variant="secondary" onClick={() => void resume()} isLoading={resuming}>
              {t(waiting ? "availability.paused.remove" : "availability.paused.resume")}
            </Button>
          ) : undefined
        }
      >
        {waiting ? (
          t(
            // A closed day or a day with no online service has no earlier seatings to promise.
            onlineSeatingLeft(state.config, timeZone, today, minute)
              ? "availability.paused.waiting"
              : "availability.paused.waitingNoneToday",
            { time: minuteText(waitingFrom, t, format), count: clockHour(waitingFrom) }
          )
        ) : (
          <>
            <Text as="span" variant="body">
              {t("availability.paused.banner")}
            </Text>{" "}
            {/* Only an open-ended pause or one the Pause dialog marked is shown, so it can say its end. */}
            <Text as="span" variant="caption" color="secondary">
              {end.kind === "open"
                ? t("availability.paused.noEnd")
                : t("availability.paused.bannerEnds", { end: pauseEndText(end, t, format) })}
            </Text>
          </>
        )}
      </Banner>
      {failure && <ErrorRetryBanner title={failure.title} error={failure.text} />}
    </div>
  );
}
