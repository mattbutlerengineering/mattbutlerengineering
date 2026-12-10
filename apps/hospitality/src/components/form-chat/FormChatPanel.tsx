import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { streamNDJSON } from "@mbe/api-client/streaming";
import { reportHandledError } from "@mbe/sentry/react";
import { Button, ChatPanel, Text } from "@mattbutlerengineering/rialto";
import { useMotionPreset } from "@mattbutlerengineering/rialto/providers";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useDescribeChatTool } from "../../constants/chatToolLabel.js";
import { useChatFeedback } from "../../hooks/useChatFeedback.js";
import { applyFormPatch } from "./apply-form-patch.js";
import type { FormChatAdapter } from "./form-chat-adapter.js";
import { createFormChatStream, type RejectedOutcome } from "./form-chat-stream.js";
import type { FormChat } from "./useFormChat.js";
import styles from "./FormChatPanel.module.css";

const FORM_CHAT_API = "/api/gen/form-fill";
// ChatPanel's request body does not use the domain schemas; the server owns the prompt.
const NO_DOMAIN_CONTEXT = { schemas: [] };
const NOOP = () => {};
// The server's draft limits (`GenFormFillBodySchema`): longer values would fail the whole turn.
const MAX_DRAFT_VALUE_CHARS = 200;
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

const FIELD_LABEL_KEYS = {
  guestId: "formChat.fields.guestId",
  guestName: "formChat.fields.guestName",
  guestEmail: "formChat.fields.guestEmail",
  guestPhone: "formChat.fields.guestPhone",
  partySize: "formChat.fields.partySize",
  date: "formChat.fields.date",
  startTime: "formChat.fields.startTime",
  endTime: "formChat.fields.endTime",
  tableId: "formChat.fields.tableId",
  occasion: "formChat.fields.occasion",
  seatingPreference: "formChat.fields.seatingPreference",
  notes: "formChat.fields.notes",
  name: "formChat.fields.name",
  email: "formChat.fields.email",
  phone: "formChat.fields.phone",
  tags: "formChat.fields.tags",
  dietaryRestrictions: "formChat.fields.dietaryRestrictions",
  daysAhead: "formChat.fields.daysAhead",
  noticeHours: "formChat.fields.noticeHours",
  largestParty: "formChat.fields.largestParty",
  pacingCovers: "formChat.fields.pacingCovers",
  pacingMinutes: "formChat.fields.pacingMinutes",
  service: "formChat.fields.service",
  services: "formChat.fields.services",
  opens: "formChat.fields.opens",
  lastSeating: "formChat.fields.lastSeating",
  closes: "formChat.fields.closes",
  days: "formChat.fields.days",
  startsOn: "formChat.fields.startsOn",
  endsOn: "formChat.fields.endsOn",
  dates: "formChat.fields.dates",
  message: "formChat.fields.message",
  what: "formChat.fields.what",
  channels: "formChat.fields.channels",
  when: "formChat.fields.when",
  from: "formChat.fields.from",
  to: "formChat.fields.to",
  staffNote: "formChat.fields.staffNote",
  guestMessage: "formChat.fields.guestMessage",
} as const;

/** A stable getter for the newest `value`, safe to call from callbacks that outlive a render. */
function useLatest<T>(value: T): () => T {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);
  return useCallback(() => ref.current, []);
}

/** "Party size: must be a whole number" when the field has a label, else the message alone. */
function describeErrors(errors: RejectedOutcome["errors"], t: TFunction): string {
  return Object.entries(errors)
    .map(([field, message]) => {
      const labelKey = FIELD_LABEL_KEYS[field as keyof typeof FIELD_LABEL_KEYS];
      return labelKey ? `${t(labelKey)}: ${message}` : message;
    })
    .join("; ");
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
    tables: tables.slice(0, MAX_TABLES).map(({ id, name, capacity }) => ({ id, name, capacity })),
    locale: i18n.language,
    ...(serviceDay ? { date: serviceDay } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
  const suggestions = useMemo(() => [t(`formChat.example.${adapter.form}`)], [t, adapter.form]);

  if (!chat.available) return null;

  if (chat.asideReason !== undefined) {
    return (
      <Text role="status" variant="caption" color="secondary">
        {t(`formChat.stepAside.${chat.asideReason}`)}
      </Text>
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
      <Text variant="label">{t("formChat.heading")}</Text>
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
          describeTool={describeTool}
          onFeedback={sendFeedback}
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
