import { useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, Card, Text } from "@mattbutlerengineering/rialto";
import type { NudgeActionKind, PreServiceNudge, PreServiceNudgeAction } from "@mbe/types";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  useDismissPreServiceNudge,
  usePreServiceNudges,
  useReenablePreServiceNudge,
} from "../hooks/usePreServiceNudges.js";
import { useIsManager } from "../hooks/useIsManager.js";
import { launchChat } from "../hooks/useChatLaunch.js";
import { availabilityPath } from "./availability/availability-address.js";
import styles from "./PreServiceNudges.module.css";

const ACTION_LABEL_KEYS = {
  pause_online_booking: "briefing.nudges.action.pause_online_booking",
  view_vip_arrivals: "briefing.nudges.action.view_vip_arrivals",
  open_menu_items: "briefing.nudges.action.open_menu_items",
} as const satisfies Record<NudgeActionKind, string>;

function resolveAction(nudge: PreServiceNudge): PreServiceNudgeAction {
  if (nudge.action) return nudge.action;
  switch (nudge.signal) {
    case "overbooking":
      return { kind: "pause_online_booking", path: availabilityPath({ view: "hub", pause: true }) };
    case "vip_arrivals":
      return { kind: "view_vip_arrivals", path: "/briefing" };
    case "eighty_sixed_items":
      return { kind: "open_menu_items", path: "/menus" };
  }
}

function isIndicatorPath(pathname: string): boolean {
  const normalized = pathname.replace(/^\/hospitality/, "");
  return (
    normalized === "/host" ||
    normalized.startsWith("/host/") ||
    normalized === "/timeline" ||
    normalized.startsWith("/timeline/") ||
    normalized === "/" ||
    normalized === ""
  );
}

/**
 * Pre-service heads-ups (#12054, #12944): overbooking, VIP arrivals and 86'd items for the next
 * service, each paired with a 1-tap primary action and dismiss. The server answers with no
 * service key once service has started, so nothing renders mid-rush.
 */
export function PreServiceNudges({ venueId }: { readonly venueId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isManager = useIsManager();
  const { data } = usePreServiceNudges({ venueId, enabled: Boolean(venueId) });
  const dismiss = useDismissPreServiceNudge();
  const reenable = useReenablePreServiceNudge();
  const mutationError = dismiss.error ?? reenable.error;

  if (!data || data.serviceKey === null) return null;
  const { serviceKey, nudges, suppressedSignals } = data;

  return (
    <section className={styles.strip} aria-labelledby="pre-service-nudges-title">
      <Card>
        <div className={styles.inner}>
          <Text id="pre-service-nudges-title" variant="label" color="primary">
            {t("briefing.nudges.title")}
          </Text>
          {mutationError && (
            <Alert variant="error" title={t("alertTitle.nudgeUpdateFailed")}>
              {describeApiError(mutationError, t).detail}
            </Alert>
          )}
          {nudges.length === 0 && (
            <Text variant="caption" color="secondary">
              {t("briefing.nudges.quiet")}
            </Text>
          )}
          {nudges.length > 0 && (
            <ul className={styles.list}>
              {nudges.map((nudge) => {
                const action = resolveAction(nudge);
                const canAct = action.kind !== "pause_online_booking" || isManager;
                return (
                  <li key={nudge.signal} className={styles.row}>
                    <Text variant="body" color="primary">
                      {t(`briefing.nudges.message.${nudge.signal}`, { count: nudge.count })}
                    </Text>
                    <div className={styles.actions}>
                      {canAct && (
                        <Button variant="secondary" size="sm" onClick={() => navigate(action.path)}>
                          {t(ACTION_LABEL_KEYS[action.kind])}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("briefing.nudges.dismissLabel", {
                          signal: t(`briefing.nudges.signal.${nudge.signal}`),
                        })}
                        disabled={dismiss.isPending}
                        onClick={() =>
                          dismiss.mutate({ venueId, signal: nudge.signal, serviceKey })
                        }
                      >
                        {t("briefing.nudges.dismiss")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {suppressedSignals.length > 0 && (
            <ul className={styles.list}>
              {suppressedSignals.map((signal) => (
                <li key={signal} className={styles.row}>
                  <Text variant="caption" color="secondary">
                    {t("briefing.nudges.hidden", {
                      signal: t(`briefing.nudges.signal.${signal}`),
                    })}
                  </Text>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={reenable.isPending}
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

/**
 * Compact, non-intrusive pre-service nudge badge mounted in `DashboardLayout` for `/host` and
 * `/timeline` (#12944). Renders nothing on `/briefing` (where the full card lives) or when quiet.
 */
export function PreServiceNudgesIndicator({ venueId }: { readonly venueId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isManager = useIsManager();
  const onTargetRoute = isIndicatorPath(pathname);
  const { data } = usePreServiceNudges({
    venueId,
    enabled: Boolean(venueId) && onTargetRoute,
  });
  const dismiss = useDismissPreServiceNudge();

  if (!venueId || !onTargetRoute || !data || data.serviceKey === null || data.nudges.length === 0) {
    return null;
  }

  const top = data.nudges[0]!;
  const action = resolveAction(top);
  const canAct = action.kind !== "pause_online_booking" || isManager;
  const serviceKey = data.serviceKey;

  return (
    <aside
      className={styles.indicator}
      aria-label={t("briefing.nudges.indicatorRegion")}
      data-testid="pre-service-nudges-indicator"
    >
      <div className={styles.indicatorInfo}>
        <Badge variant={top.signal === "overbooking" ? "warning" : "accent"}>
          {t("briefing.nudges.indicatorBadge", { count: data.nudges.length })}
        </Badge>
        <Text variant="caption" color="primary" className={styles.indicatorMessage}>
          {t(`briefing.nudges.message.${top.signal}`, { count: top.count })}
        </Text>
      </div>
      {dismiss.error && (
        <Alert variant="error" title={t("alertTitle.nudgeUpdateFailed")}>
          {describeApiError(dismiss.error, t).detail}
        </Alert>
      )}
      <div className={styles.actions}>
        {canAct && (
          <Button variant="secondary" size="sm" onClick={() => navigate(action.path)}>
            {t(ACTION_LABEL_KEYS[action.kind])}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            launchChat({
              prompt: t(`briefing.nudges.askAgentPrompt.${top.signal}`, { count: top.count }),
              contextLabel: `${t("briefing.nudges.title")} · ${t(`briefing.nudges.message.${top.signal}`, { count: top.count })}`,
              nudge: { signal: top.signal, count: top.count, serviceKey },
            })
          }
        >
          {t("briefing.nudges.askAgent")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("briefing.nudges.dismissLabel", {
            signal: t(`briefing.nudges.signal.${top.signal}`),
          })}
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate({ venueId, signal: top.signal, serviceKey })}
        >
          {t("briefing.nudges.dismiss")}
        </Button>
      </div>
    </aside>
  );
}
