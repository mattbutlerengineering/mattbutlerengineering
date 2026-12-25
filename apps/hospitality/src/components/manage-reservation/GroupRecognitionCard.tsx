import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, Card, Stack, Text } from "@mattbutlerengineering/rialto";
import type { GroupGuestConsentStatus } from "@mbe/types";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import styles from "./GroupRecognitionCard.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export interface GroupRecognitionCardProps {
  /** The manage token; authorizes reading, granting, and revoking group consent. */
  token: string;
}

/**
 * Opt-in cross-venue group recognition toggle on the guest manage page (#13703).
 *
 * Renders nothing unless the venue belongs to a `VenueGroup` with
 * `settings.crossVenueRecognitionEnabled === true` and the reservation has an email.
 * Guests can opt in or revoke in 1 tap; only Regulars Club status and dietary
 * restrictions are shared — never staff notes, visit history, or contact details.
 */
export function GroupRecognitionCard({ token }: GroupRecognitionCardProps) {
  const { t } = useTranslation();
  const api = usePublicApiClient({ baseUrl: API_BASE });
  const apiRef = useRef(api);
  const [statusEntry, setStatusEntry] = useState<{
    token: string;
    data: GroupGuestConsentStatus;
  } | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    token: string;
    kind: "enabled" | "revoked" | "failed";
  } | null>(null);
  const activeTokenRef = useRef<string | null>(token);

  const status = statusEntry?.token === token ? statusEntry.data : null;
  const pending = pendingToken === token;
  const enabledNotice = outcome?.token === token && outcome.kind === "enabled";
  const revokedNotice = outcome?.token === token && outcome.kind === "revoked";
  const failed = outcome?.token === token && outcome.kind === "failed";

  useEffect(() => {
    apiRef.current = api;
  });

  useEffect(() => {
    let live = true;
    activeTokenRef.current = token;
    apiRef.current.reservations
      .getManagedGroupRecognition(token)
      .then((data) => {
        if (live) setStatusEntry({ token, data });
      })
      .catch(() => {
        // Optional card: hide cleanly when unavailable or failing to load.
      });
    return () => {
      live = false;
      activeTokenRef.current = null;
    };
  }, [token]);

  if (!status?.available || !status.groupName) {
    return null;
  }

  const toggleConsent = async (): Promise<void> => {
    const targetToken = token;
    const nextConsented = !status.consented;
    setPendingToken(targetToken);
    setOutcome((prev) => (prev?.token === targetToken ? null : prev));
    try {
      const updated = nextConsented
        ? await api.reservations.enableManagedGroupRecognition(targetToken)
        : await api.reservations.revokeManagedGroupRecognition(targetToken);
      if (activeTokenRef.current !== targetToken) return;
      setStatusEntry({ token: targetToken, data: updated });
      setOutcome({ token: targetToken, kind: updated.consented ? "enabled" : "revoked" });
    } catch {
      if (activeTokenRef.current === targetToken) {
        setOutcome({ token: targetToken, kind: "failed" });
      }
    } finally {
      setPendingToken((prev) => (prev === targetToken ? null : prev));
    }
  };

  return (
    <Card data-testid="group-recognition-card">
      <Stack gap="md" className={styles.cardInset}>
        <div className={styles.statusRow}>
          <Text as="h2" variant="label">
            {t("groupRecognition.heading")}
          </Text>
          {status.consented && (
            <Badge variant="success">{t("groupRecognition.statusActive")}</Badge>
          )}
        </div>
        <Text variant="body" color="secondary" className={styles.hint}>
          {t("groupRecognition.hint", { group: status.groupName })}
        </Text>
        <Text variant="caption" color="secondary">
          {t("groupRecognition.privacyNote")}
        </Text>
        <Button
          variant={status.consented ? "ghost" : "secondary"}
          onClick={() => void toggleConsent()}
          disabled={pending}
        >
          {status.consented ? t("groupRecognition.revoke") : t("groupRecognition.enable")}
        </Button>
        {failed && (
          <Alert variant="error" title={t("groupRecognition.failedTitle")}>
            {t("groupRecognition.failed")}
          </Alert>
        )}
        <div role="status">
          {enabledNotice
            ? t("groupRecognition.enabledNotice")
            : revokedNotice
              ? t("groupRecognition.revokedNotice")
              : null}
        </div>
      </Stack>
    </Card>
  );
}
