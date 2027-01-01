import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Button,
  Drawer,
  Input,
  Text,
  useMotionPreset,
} from "@mattbutlerengineering/rialto";
import {
  PUBLIC_GUEST_BOT_MAX_ASSISTANT_CHARS,
  type PublicGuestBotResponse,
  type PublicGuestBotSlotChip,
} from "@mbe/types";
import styles from "./GuestConciergeSheet.module.css";

/** Problem `type` of the 429 for a spent daily budget; any other 429 is asking too fast. */
const DAILY_LIMIT_TYPE = "urn:mbe:problem:gen-spend-ceiling-reached";

/** Odd, so that the turns sent start and end with a question; the server takes at most eight. */
const MAX_SENT_TURNS = 7;

/** Cuts text without leaving half an emoji at the end. */
const cutToFit = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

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
  const motionPreset = useMotionPreset();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const wasLoadingRef = useRef(false);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (wasLoadingRef.current && !loading && open) {
      inputRef.current?.focus();
    }
    wasLoadingRef.current = loading;
  }, [loading, open]);

  useEffect(() => {
    if (!open || turns.length === 0) return;
    bottomRef.current?.scrollIntoView?.({
      block: "end",
      behavior: motionPreset.reduced ? "auto" : "smooth",
    });
  }, [open, turns.length, loading, motionPreset.reduced]);

  /** Why the chat refused, worded here: the service's own sentence is English only (#14787). */
  const refusalText = async (response: Response): Promise<string> => {
    if (response.status !== 429) return t("guestBot.error");
    try {
      const { type } = (await response.json()) as { type?: unknown };
      return type === DAILY_LIMIT_TYPE ? t("guestBot.dailyLimit") : t("guestBot.tooFast");
    } catch {
      return t("guestBot.tooFast");
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || loading || submittingRef.current) return;
    submittingRef.current = true;

    const userTurn: Turn = { id: `u-${Date.now()}`, role: "user", content: question };
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setInput("");
    setError(null);
    setLoading(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const rollback = (message: string) => {
      setTurns((current) => current.filter((turn) => turn.id !== userTurn.id));
      setInput((current) => (current ? current : question));
      setError(message);
    };

    try {
      const response = await fetch(
        `${apiBaseUrl}/public/venues/${encodeURIComponent(venueSlug)}/bot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            messages: nextTurns.slice(-MAX_SENT_TURNS).map((turn) => ({
              role: turn.role,
              content:
                turn.role === "assistant"
                  ? cutToFit(turn.content, PUBLIC_GUEST_BOT_MAX_ASSISTANT_CHARS)
                  : turn.content,
            })),
            locale: i18n.language,
            ...(defaultDate ? { date: defaultDate } : {}),
            ...(defaultPartySize ? { partySize: defaultPartySize } : {}),
          }),
        }
      );
      if (!response.ok) {
        const refusal = await refusalText(response);
        if (controller.signal.aborted) return;
        rollback(refusal);
        return;
      }
      const data = (await response.json()) as PublicGuestBotResponse;
      if (controller.signal.aborted) return;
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
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      rollback(t("guestBot.error"));
    } finally {
      submittingRef.current = false;
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("guestBot.title")}
      description={venueName}
      side="right"
      footer={
        <form className={styles.composer} onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.inputWrap}>
            <Input
              ref={inputRef}
              aria-label={t("guestBot.placeholder")}
              placeholder={t("guestBot.placeholder")}
              value={input}
              maxLength={500}
              onChange={(event) => setInput(event.target.value)}
              readOnly={loading}
            />
          </div>
          <Button type="submit" variant="primary" disabled={loading || !input.trim()}>
            {t("guestBot.send")}
          </Button>
        </form>
      }
    >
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
              {turn.allergenDisclaimer
                ? turn.content.replace(turn.allergenDisclaimer, "").trim()
                : turn.content}
            </Text>

            {turn.allergenDisclaimer ? (
              <Alert variant="warning" title={t("guestBot.allergenTitle")}>
                {turn.allergenDisclaimer}
              </Alert>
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
                    key={`${chip.date}-${chip.timeSlot}-${chip.sectionId ?? "any"}-${chip.tableId ?? "any"}`}
                    variant="secondary"
                    size="sm"
                    onClick={() => onSelectSlotChip?.(chip)}
                  >
                    {`${chip.label} · ${t("bookingWidget.guests", { count: chip.partySize })}`}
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

        {error ? (
          <Alert variant="error" title={t("guestBot.errorTitle")}>
            {error}
          </Alert>
        ) : null}
        <div ref={bottomRef} />
      </div>
    </Drawer>
  );
}
