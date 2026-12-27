import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, PaperEnvelope, Stack, Text } from "@mattbutlerengineering/rialto";
import type { ManagedInviteSummary } from "@mbe/api-client";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import { appUrl } from "../../lib/host-brand.js";
import styles from "./PartyInviteCard.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export interface PartyInviteCardProps {
  /** The manage token; authorises minting the invite and reading the RSVP counts. */
  token: string;
}

/**
 * "Invite your party" (The Invitation, #8665): lazily mints a forwardable invite link on first
 * share, hands it to the native share sheet (or copies it), and shows how many have said yes.
 * The invite link never grants manage or cancel rights.
 */
export function PartyInviteCard({ token }: PartyInviteCardProps) {
  const { t } = useTranslation();
  const api = usePublicApiClient({ baseUrl: API_BASE });
  const [summaryEntry, setSummaryEntry] = useState<{
    token: string;
    data: ManagedInviteSummary;
  } | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [shareOutcome, setShareOutcome] = useState<{
    token: string;
    kind: "copied" | "failed";
  } | null>(null);
  const inviteCacheRef = useRef<{ token: string; url: string } | null>(null);
  const activeTokenRef = useRef<string | null>(token);

  const summary = summaryEntry?.token === token ? summaryEntry.data : null;
  const pending = pendingToken === token;
  const copied = shareOutcome?.token === token && shareOutcome.kind === "copied";
  const failed = shareOutcome?.token === token && shareOutcome.kind === "failed";

  useEffect(() => {
    let live = true;
    activeTokenRef.current = token;
    api.reservations
      .getManagedInviteSummary(token)
      .then((s) => {
        if (live) setSummaryEntry({ token, data: s });
      })
      .catch(() => {
        // The count is a nicety; the share action still works without it.
      });
    return () => {
      live = false;
      activeTokenRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the client is rebuilt each render; the token is the only input
  }, [token]);

  const share = async (): Promise<void> => {
    const shareToken = token;
    setPendingToken(shareToken);
    setShareOutcome((prev) => (prev?.token === shareToken ? null : prev));
    try {
      let url = inviteCacheRef.current?.token === shareToken ? inviteCacheRef.current.url : null;
      if (url === null) {
        const inviteToken = await api.reservations.createManagedInvite(shareToken);
        if (activeTokenRef.current !== shareToken) return;
        url = appUrl(`/i/${encodeURIComponent(inviteToken)}`);
        inviteCacheRef.current = { token: shareToken, url };
        api.reservations
          .getManagedInviteSummary(shareToken)
          .then((s) => {
            if (activeTokenRef.current === shareToken) {
              setSummaryEntry({ token: shareToken, data: s });
            }
          })
          .catch(() => undefined);
      }
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title: t("partyInvite.shareTitle"), url });
        } catch (err) {
          // Dismissing the share sheet is not a failure.
          if (!(err instanceof DOMException && err.name === "AbortError")) throw err;
        }
      } else {
        await navigator.clipboard.writeText(url);
        if (activeTokenRef.current === shareToken) {
          setShareOutcome({ token: shareToken, kind: "copied" });
        }
      }
    } catch {
      if (activeTokenRef.current === shareToken) {
        setShareOutcome({ token: shareToken, kind: "failed" });
      }
    } finally {
      setPendingToken((prev) => (prev === shareToken ? null : prev));
    }
  };

  return (
    <Card>
      <Stack gap="md" className={styles.body}>
        <Text as="h2" variant="label">
          {t("partyInvite.heading")}
        </Text>
        <PaperEnvelope className={styles.envelope}>
          <Text variant="body" color="secondary">
            {t("partyInvite.hint")}
          </Text>
        </PaperEnvelope>
        {summary?.invited && (
          <Text variant="body" className={styles.summary}>
            {t("partyInvite.summary", { confirmed: summary.confirmed, total: summary.partySize })}
          </Text>
        )}
        <Button variant="secondary" onClick={() => void share()} disabled={pending}>
          {t("partyInvite.share")}
        </Button>
        {failed && (
          <Alert variant="error" title={t("partyInvite.failedTitle")}>
            {t("partyInvite.failed")}
          </Alert>
        )}
        <div role="status">{copied ? t("partyInvite.copied") : null}</div>
      </Stack>
    </Card>
  );
}
