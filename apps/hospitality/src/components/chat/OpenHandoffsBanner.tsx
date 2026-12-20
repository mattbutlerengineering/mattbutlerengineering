import { useTranslation } from "react-i18next";
import { Badge, Button, Heading, Text } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import {
  useClaimChatHandoff,
  useOpenChatHandoffs,
  useResolveChatHandoff,
} from "../../hooks/useChatHandoff.js";
import styles from "./OpenHandoffsBanner.module.css";

export function OpenHandoffsBanner() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const { data: handoffs = [] } = useOpenChatHandoffs({ venueId: selectedVenueId });
  const claim = useClaimChatHandoff();
  const resolve = useResolveChatHandoff();

  if (!selectedVenueId || handoffs.length === 0) return null;

  return (
    <section className={styles.container} aria-labelledby="open-handoffs-heading">
      <Heading id="open-handoffs-heading" level={3}>
        {t("chat.handoff.queueTitle", { count: handoffs.length })}
      </Heading>
      <ul className={styles.list}>
        {handoffs.map((handoff) => (
          <li key={handoff.id} className={styles.card}>
            <div className={styles.header}>
              <Text variant="body">{handoff.toLabel || t("chat.handoff.openQueue")}</Text>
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
