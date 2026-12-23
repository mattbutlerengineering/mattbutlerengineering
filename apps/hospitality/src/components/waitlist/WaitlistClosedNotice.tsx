import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Button, Card, Stack, Text, useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityBlock } from "@mbe/types";
import { useReopenClosure } from "../../hooks/useClosures.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { availabilityPath } from "../availability/availability-address.js";
import { conflictOf } from "../availability/conflict-problem.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";

export interface WaitlistClosedNoticeProps {
  readonly venueId: string;
  /** The staff note on the block, if it carries one. */
  readonly note: string | null;
  /** The block that closed the waitlist; without it there is nothing to reopen. */
  readonly block: AvailabilityBlock | null;
  /** Show Reopen waitlist: a Manager, and a block that covers only the waitlist and tonight. */
  readonly canReopen: boolean;
  /** Reopen would delete more than tonight's waitlist block, so point a Manager to Blocks. */
  readonly manageInAvailability: boolean;
}

/**
 * Takes the place of the waitlist's Add form while the waitlist is closed (ux.md F8):
 * "Waitlist closed tonight: <note>", with Reopen waitlist for a Manager when reopening is safe.
 */
export function WaitlistClosedNotice({
  venueId,
  note,
  block,
  canReopen,
  manageInAvailability,
}: WaitlistClosedNoticeProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { mutateAsync, isPending } = useReopenClosure();

  const refresh = useRefreshAvailability();
  // The failure stays in the notice, where it can be re-read (ADR-057); a retry clears it.
  const [failure, setFailure] = useState<{
    readonly title: string;
    readonly text: string;
    readonly retry: boolean;
  } | null>(null);

  const reopen = async () => {
    if (!block) return;
    setFailure(null);
    try {
      await mutateAsync({
        venueId,
        ruleId: block.id,
        tellCancelledGuests: false,
        seen: { kind: "block", block },
      });
      toast({ title: t("waitlist.closed.reopened"), variant: "success" });
    } catch (error) {
      if (conflictOf(error)?.code === "version-conflict") {
        // This notice's copy of the block is stale: show what is saved before the next Reopen.
        refresh();
        setFailure({
          title: t("waitlist.closed.reopenError"),
          text: t("waitlist.closed.changed"),
          retry: false,
        });
        return;
      }
      setFailure({
        title: t("waitlist.closed.reopenError"),
        text: describeApiError(error).detail,
        retry: true,
      });
    }
  };

  return (
    <Card data-testid="waitlist-closed">
      <Stack gap="sm">
        <Text variant="body" color="primary">
          {note ? t("waitlist.closed.withNote", { note }) : t("waitlist.closed.message")}
        </Text>
        {failure && (
          <ErrorRetryBanner
            title={failure.title}
            error={failure.text}
            onRetry={failure.retry ? () => void reopen() : undefined}
          />
        )}
        {canReopen && block && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void reopen()}
            isLoading={isPending}
            loadingText={t("waitlist.closed.reopening")}
            style={{ alignSelf: "flex-start" }}
          >
            {t("waitlist.closed.reopen")}
          </Button>
        )}
        {manageInAvailability && (
          <Link to={availabilityPath({ view: "hub" })}>{t("waitlist.closed.manage")}</Link>
        )}
      </Stack>
    </Card>
  );
}
