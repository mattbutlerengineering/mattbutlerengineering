import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Banner, Button, Text, useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityBlock, AvailabilityConfigV2State } from "@mbe/types";
import { useReopenClosure } from "../../hooks/useClosures.js";
import { useSaveAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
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
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";

export interface OnlinePausedBannerProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  /** The open pause block. It may also pause phone or waitlist, which Resume leaves paused. */
  readonly rule: AvailabilityBlock;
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
  const saveV2 = useSaveAvailabilityConfigV2();
  const refresh = useRefreshAvailability();
  const [resuming, setResuming] = useState(false);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const resumingRef = useRef(false);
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
  const others =
    rule.targetKind === "channel" ? rule.channels.filter((channel) => channel !== "online") : [];

  const refused = (description: string) =>
    setFailure({
      title: t(waiting ? "availability.paused.removeError" : "availability.paused.resumeError"),
      text: description,
    });

  const resume = async () => {
    if (resumingRef.current) return;
    resumingRef.current = true;
    setResuming(true);
    setFailure(null);
    try {
      if (others.length === 0 || rule.targetKind !== "channel") {
        await reopen.mutateAsync({
          venueId,
          ruleId: rule.id,
          tellCancelledGuests: false,
          seen: { kind: "block", block: rule },
        });
      } else {
        await saveV2.mutateAsync({
          venueId,
          body: {
            expectedVersion: state.version,
            changes: {
              upsert: { availabilityBlocks: [{ ...rule, channels: others }] },
              remove: {},
            },
          },
        });
      }
      toast({
        title: t(waiting ? "availability.paused.removed" : "availability.paused.resumed"),
        variant: "success",
      });
    } catch (error) {
      if (conflictOf(error)?.code === "version-conflict") refresh();
      refused(describeApiError(error).detail);
    } finally {
      resumingRef.current = false;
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
