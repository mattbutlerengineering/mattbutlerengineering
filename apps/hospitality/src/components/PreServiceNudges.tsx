import { useTranslation } from "react-i18next";
import { Button, Card, Text } from "@mattbutlerengineering/rialto";
import {
  useDismissPreServiceNudge,
  usePreServiceNudges,
  useReenablePreServiceNudge,
} from "../hooks/usePreServiceNudges.js";
import styles from "./PreServiceNudges.module.css";

/**
 * Pre-service heads-ups (#12054): overbooking, VIP arrivals and 86'd items for the next service.
 * The server answers with no service key once service has started, so nothing renders mid-rush.
 * A failed or pending read renders nothing: a nudge is never worth an error banner.
 */
export function PreServiceNudges({ venueId }: { readonly venueId: string }) {
  const { t } = useTranslation();
  const { data } = usePreServiceNudges({ venueId, enabled: Boolean(venueId) });
  const dismiss = useDismissPreServiceNudge();
  const reenable = useReenablePreServiceNudge();

  if (!data || data.serviceKey === null) return null;
  const { serviceKey, nudges, suppressedSignals } = data;

  return (
    <section className={styles.strip} aria-labelledby="pre-service-nudges-title">
      <Card>
        <div className={styles.inner}>
          <Text id="pre-service-nudges-title" variant="label" color="primary">
            {t("briefing.nudges.title")}
          </Text>
          {nudges.length === 0 && (
            <Text variant="caption" color="secondary">
              {t("briefing.nudges.quiet")}
            </Text>
          )}
          {nudges.length > 0 && (
            <ul className={styles.list}>
              {nudges.map((nudge) => (
                <li key={nudge.signal} className={styles.row}>
                  <Text variant="body" color="primary">
                    {t(`briefing.nudges.message.${nudge.signal}`, { count: nudge.count })}
                  </Text>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("briefing.nudges.dismissLabel", {
                      signal: t(`briefing.nudges.signal.${nudge.signal}`),
                    })}
                    onClick={() => dismiss.mutate({ venueId, signal: nudge.signal, serviceKey })}
                  >
                    {t("briefing.nudges.dismiss")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {suppressedSignals.length > 0 && (
            <ul className={styles.list}>
              {suppressedSignals.map((signal) => (
                <li key={signal} className={styles.row}>
                  <Text variant="caption" color="secondary">
                    {t("briefing.nudges.hidden", { signal: t(`briefing.nudges.signal.${signal}`) })}
                  </Text>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => reenable.mutate({ venueId, signal })}
                  >
                    {t("briefing.nudges.reenable", {
                      signal: t(`briefing.nudges.signal.${signal}`),
                    })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </section>
  );
}
