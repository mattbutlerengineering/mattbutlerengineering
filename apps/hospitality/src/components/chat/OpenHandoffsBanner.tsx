import { useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Alert, Badge, Button, Heading, Text } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import {
  buildTeamHandoffRecipients,
  isOpaqueAuthSubject,
  useClaimChatHandoff,
  useOpenChatHandoffs,
  useResolveChatHandoff,
  type TeamMemberWithIdentity,
} from "../../hooks/useChatHandoff.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import styles from "./OpenHandoffsBanner.module.css";

function displayHandoffRecipient(
  toLabel: string | null | undefined,
  toUserId: string | null | undefined,
  recipientMap: ReadonlyMap<string, string>,
  t: TFunction
): string {
  const trimmed = toLabel?.trim() ?? "";
  if (trimmed && !isOpaqueAuthSubject(trimmed)) return trimmed;
  if (toUserId) {
    const resolved = recipientMap.get(toUserId);
    if (resolved) return resolved;
  }
  return t("chat.handoff.openQueue");
}

function isChatPathname(pathname: string): boolean {
  const normalized = pathname.replace(/^\/hospitality/, "");
  return normalized === "/chat" || normalized.startsWith("/chat/");
}

export function OpenHandoffsBanner() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const { data: handoffs = [] } = useOpenChatHandoffs({ venueId: selectedVenueId });
  const { data: team } = useVenueTeam({ venueId: selectedVenueId });
  const claim = useClaimChatHandoff();
  const resolve = useResolveChatHandoff();
  const mutationError = claim.error ?? resolve.error;

  if (!selectedVenueId || handoffs.length === 0) return null;

  const recipientMap = new Map(
    buildTeamHandoffRecipients(
      team?.members as readonly TeamMemberWithIdentity[] | undefined,
      t
    ).map((r) => [r.id, r.label])
  );

  return (
    <section className={styles.container} aria-labelledby="open-handoffs-heading">
      <Heading id="open-handoffs-heading" level={2} size={5}>
        {t("chat.handoff.queueTitle", { count: handoffs.length })}
      </Heading>
      {mutationError && (
        <Alert variant="error" title={t("alertTitle.handoffUpdateFailed")}>
          {describeApiError(mutationError, t).detail}
        </Alert>
      )}
      <ul className={styles.list}>
        {handoffs.map((handoff) => (
          <li key={handoff.id} className={styles.card}>
            <div className={styles.header}>
              <Text variant="body">
                {displayHandoffRecipient(handoff.toLabel, handoff.toUserId, recipientMap, t)}
              </Text>
              <Badge variant={handoff.status === "claimed" ? "accent" : "warning"}>
                {t(
                  handoff.status === "claimed"
                    ? "chat.handoff.statusClaimed"
                    : "chat.handoff.statusOpen"
                )}
              </Badge>
            </div>
            <Text variant="caption" color="secondary">
              {handoff.note || handoff.summary}
            </Text>
            <div className={styles.actions}>
              {handoff.status === "open" && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={claim.isPending}
                  onClick={() => claim.mutate({ venueId: selectedVenueId, id: handoff.id })}
                >
                  {t("chat.handoff.claim")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={resolve.isPending}
                onClick={() => resolve.mutate({ venueId: selectedVenueId, id: handoff.id })}
              >
                {t("chat.handoff.resolve")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Compact, glanceable open-handoff bar mounted in `DashboardLayout` across dashboard routes
 * (`/host`, `/timeline`, `/briefing`, etc.) without duplicating `OpenHandoffsBanner` on `/chat`.
 */
export function OpenHandoffsIndicator() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedVenueId } = useVenue();
  const onChatRoute = isChatPathname(location.pathname);
  const { data: handoffs = [] } = useOpenChatHandoffs({
    venueId: onChatRoute ? null : selectedVenueId,
  });
  const { data: team } = useVenueTeam({
    venueId: onChatRoute ? null : selectedVenueId,
  });
  const claim = useClaimChatHandoff();

  if (!selectedVenueId || onChatRoute || handoffs.length === 0) return null;

  const recipientMap = new Map(
    buildTeamHandoffRecipients(
      team?.members as readonly TeamMemberWithIdentity[] | undefined,
      t
    ).map((r) => [r.id, r.label])
  );
  // Newest first, but one that still needs someone comes ahead of one already claimed.
  const top = handoffs.find((h) => h.status === "open") ?? handoffs[0]!;
  const recipient = displayHandoffRecipient(top.toLabel, top.toUserId, recipientMap, t);
  const detail = top.note || top.summary;

  return (
    <aside
      className={styles.indicator}
      aria-label={t("chat.handoff.indicatorRegion")}
      data-testid="open-handoffs-indicator"
    >
      <div className={styles.indicatorInfo}>
        <Badge variant={top.status === "claimed" ? "accent" : "warning"}>
          {t("chat.handoff.indicatorLabel", { count: handoffs.length })}
        </Badge>
        <Text variant="caption" color="primary" className={styles.indicatorPreview}>
          {t("chat.handoff.indicatorDetail", { recipient, detail })}
        </Text>
      </div>
      {claim.error && (
        <Alert variant="error" title={t("alertTitle.handoffUpdateFailed")}>
          {describeApiError(claim.error, t).detail}
        </Alert>
      )}
      <div className={styles.indicatorActions}>
        {top.status === "open" && (
          <Button
            size="sm"
            variant="secondary"
            disabled={claim.isPending}
            onClick={() => claim.mutate({ venueId: selectedVenueId, id: top.id })}
          >
            {t("chat.handoff.claim")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => navigate("/chat")}>
          {t("chat.handoff.openChat")}
        </Button>
      </div>
    </aside>
  );
}
