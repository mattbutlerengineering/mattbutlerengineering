import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { streamNDJSON } from "@mbe/api-client/streaming";
import { reportHandledError } from "@mbe/sentry/react";
import { Button, ChatPanel, Text } from "@mattbutlerengineering/rialto";
import { useMotionPreset } from "@mattbutlerengineering/rialto/providers";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useDescribeChatTool } from "../../constants/chatToolLabel.js";
import { useChatFeedback } from "../../hooks/useChatFeedback.js";
import { ChipBeside } from "../../resource-identity/ChipBeside.js";
import { ResourceChip } from "../../resource-identity/ResourceChip.js";
import { applyFormPatch } from "./apply-form-patch.js";
import type { FormChatAdapter, FormId } from "./form-chat-adapter.js";
import { createFormChatStream } from "./form-chat-stream.js";
import { describeErrors } from "./describe-errors.js";
import { useLatest } from "./useLatest.js";
import type { FormChat } from "./useFormChat.js";
import styles from "./FormChatPanel.module.css";

const FORM_CHAT_API = "/api/gen/form-fill";
// ChatPanel's request body does not use the domain schemas; the server owns the prompt.
const NO_DOMAIN_CONTEXT = { schemas: [] };
const NOOP = () => {};
// The server's draft limits (`GenFormFillBodySchema`): longer values would fail the whole turn.
const MAX_DRAFT_VALUE_CHARS = 500;
/** The agent rejects the whole turn over a longer name; a join's can reach 100. */
const MAX_TABLE_NAME_CHARS = 80;
const MAX_TABLES = 100;

export interface FormChatTable {
  id: string;
  name: string;
  capacity: number;
}

interface FormChatPanelProps {
  chat: FormChat;
  adapter: FormChatAdapter;
  venueId: string;
  /** The tables the form can seat at, so the model can name one without a lookup. */
  tables: readonly FormChatTable[];
  /** The service day the form shows, when the form itself has no `date` field. */
  date?: string;
  /** A line from the form itself, shown in the chat (e.g. that its changes were discarded). */
  notice?: string;
}

const FORM_CHAT_WELCOME_KEYS = {
  newReservation: {
    title: "formChat.welcome.newReservation.title",
    description: "formChat.welcome.newReservation.description",
  },
  walkIn: {
    title: "formChat.welcome.walkIn.title",
    description: "formChat.welcome.walkIn.description",
  },
  editReservation: {
    title: "formChat.welcome.editReservation.title",
    description: "formChat.welcome.editReservation.description",
  },
  guest: {
    title: "formChat.welcome.guest.title",
    description: "formChat.welcome.guest.description",
  },
  bookingRules: {
    title: "formChat.welcome.bookingRules.title",
    description: "formChat.welcome.bookingRules.description",
  },
  regularHours: {
    title: "formChat.welcome.regularHours.title",
    description: "formChat.welcome.regularHours.description",
  },
  seasonalHours: {
    title: "formChat.welcome.seasonalHours.title",
    description: "formChat.welcome.seasonalHours.description",
  },
  specialDates: {
    title: "formChat.welcome.specialDates.title",
    description: "formChat.welcome.specialDates.description",
  },
  closeVenue: {
    title: "formChat.welcome.closeVenue.title",
    description: "formChat.welcome.closeVenue.description",
  },
} as const satisfies Record<FormId, { title: string; description: string }>;

const FORM_CHAT_WELCOME_FALLBACK = {
  title: "formChat.welcome.default.title",
  description: "formChat.welcome.default.description",
} as const;

/** Contextual welcome keys for a form-fill chat, with a form-assistant fallback. */
export function formChatWelcomeKeys(form: string | undefined) {
  return form && Object.hasOwn(FORM_CHAT_WELCOME_KEYS, form)
    ? FORM_CHAT_WELCOME_KEYS[form as FormId]
    : FORM_CHAT_WELCOME_FALLBACK;
}

/**
 * The chat region of a staff form: rialto's `ChatPanel` over a stream that applies typed patches
 * through the form's own validators. Nothing is written to the server here; the form's own save
 * button stays the only write.
 */
export function FormChatPanel({
  chat,
  adapter,
  venueId,
  tables,
  date,
  notice,
}: FormChatPanelProps) {
  const { t, i18n } = useTranslation();
  const describeTool = useDescribeChatTool();
  const sendFeedback = useChatFeedback();
  // The venue's IANA time zone, so "Friday at 7" is read on the venue's clock. Read here, not
  // passed in, so no form can leave it out; empty until a venue is selected.
  const { timeZone } = useVenueFormat();
  const { reduced } = useMotionPreset();
  const sectionRef = useRef<HTMLElement>(null);

  // The stream outlives renders (ChatPanel keeps it in a ref), so it reads the form and the chat
  // state as they are when a patch arrives, not as they were when it was built.
  const latest = useLatest({ adapter, chat });

  const stream = useMemo(
    () =>
      createFormChatStream({
        base: streamNDJSON,
        form: adapter.form,
        getDraft: () => latest().adapter.draftOf(),
        gate: (draft, patch) => applyFormPatch(latest().adapter, draft, patch),
        onApplied: ({ data }) => {
          const { adapter: current, chat: currentChat } = latest();
          const before = current.draftOf();
          // Render now: a reply can carry several patches, and a form's commit builds on the
          // state it last rendered, so the next one would otherwise drop this one (#11689).
          // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- at most a few per reply
          flushSync(() => {
            current.commit(data);
            currentChat.marks.noteCommit(before);
          });
        },
        onFallback: (reason) => latest().chat.stepAside(reason),
        onMalformed: () => reportHandledError(new Error("Malformed form patch"), "form-chat"),
        describeRejection: (result) =>
          t("formChat.rejected", { errors: describeErrors(result.errors, t) }),
      }),
    [adapter.form, t, latest]
  );

  const open = chat.open;
  // Focus the input when the chat opens.
  useEffect(() => {
    if (open) sectionRef.current?.querySelector("textarea")?.focus();
  }, [open]);

  const getAccessToken = useCallback(() => chat.accessToken, [chat.accessToken]);
  const draft = adapter.draftOf();
  // Rebuilt every render on purpose: ChatPanel reads the newest one when a message is sent, so a
  // hand edit made after the chat opened reaches the next turn.
  const serviceDay = date ?? draft.date;
  const requestContext = {
    form: adapter.form,
    venueId,
    draft: Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [key, value.slice(0, MAX_DRAFT_VALUE_CHARS)])
    ),
    tables: tables.slice(0, MAX_TABLES).map(({ id, name, capacity }) => ({
      id,
      name: name.slice(0, MAX_TABLE_NAME_CHARS),
      capacity,
    })),
    locale: i18n.language,
    ...(serviceDay ? { date: serviceDay } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
  const suggestions = useMemo(() => [t(`formChat.example.${adapter.form}`)], [t, adapter.form]);
  const welcome = useMemo(() => {
    const keys = formChatWelcomeKeys(adapter.form);
    return { title: t(keys.title), description: t(keys.description) };
  }, [t, adapter.form]);

  if (!chat.available) return null;

  if (chat.asideReason !== undefined) {
    return (
      <div className={styles.fallback} data-testid="form-chat-fallback">
        <Text role="status" variant="caption" color="secondary">
          {t(`formChat.stepAside.${chat.asideReason}`)}
        </Text>
        {chat.asideReason === "error" && (
          <Button type="button" variant="secondary" size="sm" onClick={chat.retry}>
            {t("formChat.tryAgain")}
          </Button>
        )}
      </div>
    );
  }
  if (!open) return null;

  // Escape inside the chat closes the chat only: stopping it here keeps it from the form's own
  // document-level Escape listener, so a second Escape is what closes the form.
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    chat.close();
  };

  const count = chat.marks.count;
  return (
    // The keydown only intercepts Escape for the chat; it is not an interactive element.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      ref={sectionRef}
      className={styles.chat}
      aria-label={t("formChat.region")}
      data-testid="form-chat-region"
      onKeyDown={handleKeyDown}
    >
      <Text variant="label">
        <ChipBeside resource="chat" size={20}>
          {t("formChat.heading")}
        </ChipBeside>
      </Text>
      <div className={styles.panel}>
        <ChatPanel
          standalone
          onClose={NOOP}
          api={FORM_CHAT_API}
          stream={stream}
          domainContext={NO_DOMAIN_CONTEXT}
          getAccessToken={getAccessToken}
          requestContext={requestContext}
          suggestions={suggestions}
          welcome={welcome}
          describeTool={describeTool}
          onFeedback={sendFeedback}
          headerIcon={<ResourceChip resource="chat" size={20} />}
          headerTitle={t("chat.title")}
          voiceInput
        />
      </div>
      {notice && (
        <Text variant="caption" color="secondary" role="status">
          {notice}
        </Text>
      )}
      {count > 0 && (
        // On a phone the form sits below the chat, so say what changed right here.
        <div className={styles.summary} data-testid="form-chat-summary">
          <Text variant="caption" color="secondary" role="status">
            {t("formChat.filledSummary", { count })}
          </Text>
          <Button
            type="button"
            variant="secondary"
            aria-label={t("formChat.reviewLabel")}
            onClick={() => chat.marks.review(reduced)}
          >
            {t("formChat.review")}
          </Button>
        </div>
      )}
    </section>
  );
}
