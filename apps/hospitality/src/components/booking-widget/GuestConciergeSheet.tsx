import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, Input, Stack, Text } from "@mattbutlerengineering/rialto";
import type { PublicGuestBotResponse, PublicGuestBotSlotChip } from "@mbe/types";
import styles from "./GuestConciergeSheet.module.css";

interface Turn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly slotChips?: readonly PublicGuestBotSlotChip[];
  readonly citations?: PublicGuestBotResponse["citations"];
  readonly allergenDisclaimer?: string | null;
}

export interface GuestConciergeSheetProps {
  readonly venueSlug: string;
  readonly venueName: string;
  readonly apiBaseUrl: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelectSlotChip?: (chip: PublicGuestBotSlotChip) => void;
  readonly defaultDate?: string;
  readonly defaultPartySize?: number;
}

/**
 * Lazy-loaded read-only Guest Concierge sheet for `/book/:slug` and `/menu/:slug` (#12949).
 * Calls `POST /public/venues/:slug/bot` and hands tapped slot chips to `BookingWidget`
 * prefill callbacks — performs zero writes.
 */
export function GuestConciergeSheet({
  venueSlug,
  venueName,
  apiBaseUrl,
  open,
  onClose,
  onSelectSlotChip,
  defaultDate,
  defaultPartySize,
}: GuestConciergeSheetProps) {
  const { t, i18n } = useTranslation();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || loading) return;

    const userTurn: Turn = { id: `u-${Date.now()}`, role: "user", content: question };
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setInput("");
    setError(null);
    setLoading(true);

    try {
      const response = await fetch(
        `${apiBaseUrl}/public/venues/${encodeURIComponent(venueSlug)}/bot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: nextTurns
              .slice(-8)
              .map((turn) => ({ role: turn.role, content: turn.content })),
            locale: i18n.language,
            ...(defaultDate ? { date: defaultDate } : {}),
            ...(defaultPartySize ? { partySize: defaultPartySize } : {}),
          }),
        }
      );
      if (!response.ok) {
        setError(t("guestBot.error"));
        return;
      }
      const data = (await response.json()) as PublicGuestBotResponse;
      setTurns((current) => [
        ...current,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: data.reply,
          slotChips: data.slotChips,
          citations: data.citations,
          allergenDisclaimer: data.allergenDisclaimer,
        },
      ]);
    } catch {
      setError(t("guestBot.error"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={t("guestBot.title")}
    >
      <section className={styles.sheet}>
        <div className={styles.header}>
          <Stack gap="xs">
            <Text variant="label" as="h2" color="primary">
              {t("guestBot.title")}
            </Text>
            <Text variant="caption" color="secondary">
              {venueName}
            </Text>
          </Stack>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t("guestBot.close")}
          </Button>
        </div>

        <div className={styles.thread} aria-live="polite">
          {turns.length === 0 ? (
            <Text variant="caption" color="secondary">
              {t("guestBot.empty")}
            </Text>
          ) : null}

          {turns.map((turn) => (
            <div
              key={turn.id}
              className={`${styles.message} ${turn.role === "user" ? styles.userMessage : ""}`}
            >
              <Text variant="body" color={turn.role === "user" ? "on-accent" : "primary"}>
                {turn.content}
              </Text>

              {turn.allergenDisclaimer ? (
                <Alert variant="warning">{turn.allergenDisclaimer}</Alert>
              ) : null}

              {turn.citations && turn.citations.length > 0 ? (
                <div className={styles.chips}>
                  {turn.citations.map((citation) => (
                    <Badge key={`${citation.kind}:${citation.title}`} variant="neutral">
                      {citation.title}
                    </Badge>
                  ))}
                </div>
              ) : null}

              {turn.slotChips && turn.slotChips.length > 0 ? (
                <div className={styles.chips}>
                  {turn.slotChips.map((chip) => (
                    <Button
                      key={`${chip.date}-${chip.timeSlot}-${chip.sectionId ?? "any"}`}
                      variant="secondary"
                      size="sm"
                      onClick={() => onSelectSlotChip?.(chip)}
                    >
                      {chip.label}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          ))}

          {loading ? (
            <Text variant="caption" color="secondary">
              {t("guestBot.thinking")}
            </Text>
          ) : null}
        </div>

        {error ? <Alert variant="error">{error}</Alert> : null}

        <form className={styles.composer} onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.inputWrap}>
            <Input
              aria-label={t("guestBot.placeholder")}
              placeholder={t("guestBot.placeholder")}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={loading}
            />
          </div>
          <Button type="submit" variant="primary" disabled={loading || !input.trim()}>
            {t("guestBot.send")}
          </Button>
        </form>
      </section>
    </div>
  );
}

export default GuestConciergeSheet;
