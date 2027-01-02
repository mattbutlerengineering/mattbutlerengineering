import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import {
  Alert,
  Badge,
  Button,
  Card,
  Heading,
  Input,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import { effectiveMemberLeadDays } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { useDelayedLoading } from "../../hooks/useDelayedLoading.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useInviteMember, useMembers, useRevokeMember } from "../../hooks/useRegularsClub.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { MemberWindowForm } from "./MemberWindowForm.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./RegularsClubPanel.module.css";

/** Statuses where the server's own `detail` says what happened (the invitation email was not sent). */
const SERVER_REASON_STATUSES: ReadonlySet<number> = new Set([424]);

// The same shape the reservations API applies to `InviteMemberBodySchema.email`
// (packages/types/src/schemas/guest.ts). Checked here, with `noValidate` on the
// form, so a malformed address gets the app's own localized hint instead of an
// unlocalized native browser bubble (or an opaque 400) — the same pattern as
// GuestDrawer, NewReservationDialog and the guest booking widget.
const EMAIL_SHAPE = z.email();

function isValidEmail(value: string): boolean {
  return EMAIL_SHAPE.safeParse(value).success;
}

function failureMessage(error: unknown): string {
  const { statusCode, problemDetails } = (error ?? {}) as {
    statusCode?: unknown;
    problemDetails?: { detail?: unknown };
  };
  const detail = typeof problemDetails?.detail === "string" ? problemDetails.detail.trim() : "";
  if (typeof statusCode === "number" && SERVER_REASON_STATUSES.has(statusCode) && detail) {
    return detail;
  }
  return describeApiError(error).detail;
}

/**
 * Regulars Club: invite a guest by email, see each member's status, revoke. Revoking kills the
 * member link at once (the server checks the membership when the link is used).
 */
export function RegularsClubPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenueId, selectedVenue } = useVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const fmt = useVenueFormat();
  const { data: members, isLoading, error, refetch } = useMembers({ venueId: selectedVenueId });
  const showLoading = useDelayedLoading(isLoading);
  const invite = useInviteMember();
  const revoke = useRevokeMember();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const invitingRef = useRef(false);
  const revokingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setName("");
    setEmail("");
    setFailure(null);
    setSubmitAttempted(false);
  }

  const trimmedEmail = email.trim();
  const emailInvalid = trimmedEmail.length > 0 && !isValidEmail(trimmedEmail);
  const emailError = submitAttempted && emailInvalid;

  const handleInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedVenueId || invitingRef.current) return;
    setFailure(null);
    setSubmitAttempted(true);
    if (name.trim().length === 0 || trimmedEmail.length === 0 || emailInvalid) return;
    invitingRef.current = true;
    try {
      await invite.mutateAsync({
        venueId: selectedVenueId,
        email: trimmedEmail,
        name: name.trim(),
      });
      toast({ title: t("guests.regulars.sent", { email: trimmedEmail }), variant: "success" });
      setName("");
      setEmail("");
      setSubmitAttempted(false);
    } catch (err) {
      setFailure(failureMessage(err));
    } finally {
      invitingRef.current = false;
    }
  };

  const handleRevoke = async (guestId: string) => {
    if (revokingRef.current) return;
    revokingRef.current = true;
    setFailure(null);
    try {
      await revoke.mutateAsync(guestId);
    } catch (err) {
      setFailure(failureMessage(err));
    } finally {
      revokingRef.current = false;
    }
  };

  // Venue updates need manager access, so Hosts see the warning but no form.
  const canEditWindow = team.data?.viewerRole === "manager";
  const settings = selectedVenue?.settings;
  const noEarlyDays = !!selectedVenue && effectiveMemberLeadDays(settings) === 0;
  const noBookingLimit = settings?.maxAdvanceBooking === undefined;

  const canInvite = name.trim().length > 0 && trimmedEmail.length > 0 && !invite.isPending;

  return (
    <Card data-testid="regulars-club">
      <Stack gap="md">
        <div>
          <Heading level={2} size={5}>
            {t("guests.regulars.title")}
          </Heading>
          <Text variant="caption" color="secondary">
            {t("guests.regulars.description")}
          </Text>
        </div>

        {selectedVenueId && canEditWindow && (
          <MemberWindowForm key={selectedVenueId} venueId={selectedVenueId} settings={settings} />
        )}

        {noEarlyDays && (
          <Alert variant="warning" title={t("guests.regulars.noEarlyTitle")}>
            {noBookingLimit ? t("guests.regulars.noEarlyLimit") : t("guests.regulars.noEarlyLead")}
          </Alert>
        )}

        <form noValidate onSubmit={handleInvite} className={styles.form}>
          <Input
            label={t("guests.regulars.name")}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            label={t("guests.regulars.email")}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={emailError}
            hint={emailError ? t("guests.regulars.invalidEmail") : undefined}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={!canInvite}
            isLoading={invite.isPending}
            loadingText={t("guests.regulars.sending")}
          >
            {t("guests.regulars.invite")}
          </Button>
        </form>

        {failure && (
          <Alert variant="error" title={t("alertTitle.regularsUpdateFailed")}>
            {failure}
          </Alert>
        )}
        {error && !failure && (
          <ErrorRetryBanner
            title={t("alertTitle.regularsLoadFailed")}
            error={describeApiError(error).detail}
            details={describeApiError(error).raw}
            onRetry={() => void refetch()}
          />
        )}

        {isLoading ? (
          showLoading ? (
            <SkeletonGroup>
              <Skeleton variant="card" width="100%" height={80} />
            </SkeletonGroup>
          ) : null
        ) : !members ? null : members.length === 0 ? (
          <EmptyState
            illustration="guests"
            size="sm"
            heading={t("guests.regulars.empty")}
            description={t("guests.regulars.description")}
          />
        ) : (
          <ul className={styles.list}>
            {members.map((member) => (
              <li key={member.id} className={styles.row}>
                <div className={styles.who}>
                  <Text variant="body" color="primary">
                    {member.guestName}
                  </Text>
                  {member.guestEmail && (
                    <Text variant="caption" color="secondary">
                      {member.guestEmail}
                    </Text>
                  )}
                </div>
                <Badge variant={member.status === "ACTIVE" ? "success" : "neutral"} size="sm">
                  {member.status === "ACTIVE"
                    ? t("guests.regulars.statusActive")
                    : t("guests.regulars.statusRevoked")}
                </Badge>
                <Text variant="caption" color="secondary">
                  {t("guests.regulars.invitedOn", {
                    date: fmt.formatInstant(member.invitedAt, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    }),
                  })}
                </Text>
                {member.status === "ACTIVE" && (
                  <ConfirmButton
                    type="button"
                    variant="ghost"
                    disabled={revoke.isPending}
                    aria-label={t("guests.regulars.revokeAria", { name: member.guestName })}
                    ask={{
                      title: t("guests.regulars.revokeAsk.title", { name: member.guestName }),
                      description: t("guests.regulars.revokeAsk.description"),
                      confirmLabel: t("guests.regulars.revokeAsk.confirm"),
                      keepLabel: t("guests.regulars.revokeAsk.keep"),
                    }}
                    onConfirm={() => void handleRevoke(member.guestId)}
                  >
                    {t("guests.regulars.revoke")}
                  </ConfirmButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Stack>
    </Card>
  );
}
