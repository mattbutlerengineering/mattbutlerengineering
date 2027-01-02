import {
  forwardRef,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
} from "react";
import { cn } from "../../utils/class-composer";
import { searchText } from "../../utils/search-text";
import { findTypeaheadMatch } from "../../utils/typeahead";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { Alert } from "../Alert";
import { Button } from "../Button/Button";
import { EmptyState } from "../EmptyState/EmptyState";
import { Skeleton, SkeletonGroup } from "../Skeleton";
import { VisuallyHidden } from "../VisuallyHidden";
import { formatRelativeTime } from "./relative-time";
import styles from "./ChatHistory.module.css";

const TYPEAHEAD_RESET_MS = 500;

/** One past chat thread the list shows: its id, plain-text title, last update and whether it waits for an answer. */
export interface ChatHistoryConversation {
  id: string;
  /** Plain text. Rendered as text only, never as markdown or HTML. */
  title: string;
  /** When the thread last changed; threads are listed newest first. */
  updatedAt: Date | string | number;
  /** The thread waits for the person's answer (a pending proposal or question). */
  pending?: boolean;
}

/**
 * Props for ChatHistory, a searchable list of past chat threads with resume, a New chat
 * action and an inline delete confirm. Presentational: data and actions come in through
 * props, and it never reads the network or any store.
 *
 * @example
 * <ChatHistory
 *   conversations={threads}
 *   activeId={current}
 *   onOpen={(id) => resume(id)}
 *   onNew={() => startChat()}
 *   onDelete={(id) => remove(id)}
 * />
 * @keyboard Tab - One tab stop in the list, on the open or first thread
 * @keyboard ArrowUp - Moves to the previous thread
 * @keyboard ArrowDown - Moves to the next thread
 * @keyboard Home - Moves to the first thread
 * @keyboard End - Moves to the last thread
 * @keyboard Enter - Opens the focused thread
 * @keyboard Delete - Asks to delete the focused thread
 * @keyboard Escape - Cancels the delete question
 */
export interface ChatHistoryProps extends HTMLAttributes<HTMLElement> {
  conversations: readonly ChatHistoryConversation[];
  /** The thread that is open now; it takes the list's tab stop and `aria-current`. */
  activeId?: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  /** Called only after the person confirms the inline question. */
  onDelete: (id: string) => void;
  /** `loading` shows a skeleton; `error` shows a retry alert. Default `ready`. */
  state?: "ready" | "loading" | "error";
  onRetry?: () => void;
  /** The moment relative times are measured from. Defaults to when the list mounted. */
  now?: Date | number;
  /** When false, omits the internal `role="status"` live region (e.g. inside ChatPanel). Default true. */
  announce?: boolean;
}

interface Row extends ChatHistoryConversation {
  time: number;
}

const toTime = (value: Date | string | number): number => {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
};

interface RowItemProps {
  row: Row;
  label: string;
  time: string;
  isActive: boolean;
  isStop: boolean;
  confirming: boolean;
  registerOpen: (el: HTMLButtonElement | null) => void;
  registerKeep: (el: HTMLButtonElement | null) => void;
  onFocusRow: () => void;
  onOpen: () => void;
  onAskDelete: () => void;
  onConfirm: () => void;
  onKeep: () => void;
}

function RowItem({
  row,
  label,
  time,
  isActive,
  isStop,
  confirming,
  registerOpen,
  registerKeep,
  onFocusRow,
  onOpen,
  onAskDelete,
  onConfirm,
  onKeep,
}: RowItemProps) {
  const { messages: t } = useRialtoLocale();
  return (
    <li className={cn(styles.row, isActive && styles.active)}>
      {confirming ? (
        // Escape cancels the question from either button inside the group.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          role="group"
          aria-label={label}
          className={styles.confirm}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            onKeep();
          }}
        >
          <span className={styles.ask}>{t.chatHistoryDeleteAsk}</span>
          <button type="button" className={styles.danger} onClick={onConfirm}>
            {t.chatHistoryDeleteConfirm}
          </button>
          <button type="button" ref={registerKeep} className={styles.keep} onClick={onKeep}>
            {t.chatHistoryKeep}
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            ref={registerOpen}
            data-chat-open=""
            tabIndex={isStop ? 0 : -1}
            aria-current={isActive ? "true" : undefined}
            className={styles.open}
            onFocus={onFocusRow}
            onClick={onOpen}
          >
            <span className={styles.title}>{label}</span>
            <span className={styles.meta}>
              <time dateTime={new Date(row.time).toISOString()}>{time}</time>
              {row.pending && <span className={styles.pending}>{t.chatHistoryPending}</span>}
            </span>
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={t.chatHistoryDeleteChat(label)}
            className={styles.delete}
            onClick={onAskDelete}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" className={styles.icon}>
              <path
                d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8h5l.5-8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </>
      )}
    </li>
  );
}

export const ChatHistory = forwardRef<HTMLElement, ChatHistoryProps>(function ChatHistory(
  {
    conversations,
    activeId,
    onOpen,
    onNew,
    onDelete,
    state = "ready",
    onRetry,
    now,
    announce: announceEnabled = true,
    className,
    ...rest
  },
  ref
) {
  const { messages: t, locale } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const listId = useId();
  const hintId = `${listId}-hint`;
  const [mountedAt] = useState(() => Date.now());
  const [query, setQuery] = useState("");
  const [stopId, setStopId] = useState<string | undefined>(undefined);
  const [confirmId, setConfirmId] = useState<string | undefined>(undefined);
  const openRefs = useRef(new Map<string, HTMLButtonElement>());
  const keepRef = useRef<HTMLButtonElement | null>(null);
  const newRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<string | "new" | undefined>(undefined);
  const typed = useRef({ text: "", at: 0 });

  const nowMs = now === undefined ? mountedAt : toTime(now);
  const labelOf = (row: ChatHistoryConversation) => row.title.trim() || t.chatHistoryUntitled;

  const sorted = useMemo(
    () =>
      conversations
        .map((c) => ({ ...c, time: toTime(c.updatedAt) }))
        .sort((a, b) => b.time - a.time),
    [conversations]
  );
  const needle = searchText(query.trim());
  const rows = needle ? sorted.filter((r) => searchText(labelOf(r)).includes(needle)) : sorted;

  // The tab stop: the person's last pick, else the open thread, else the first row.
  const stop = [stopId, activeId].find((id) => rows.some((r) => r.id === id)) ?? rows[0]?.id;

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === undefined) return;
    if (target === "new") newRef.current?.focus();
    else openRefs.current.get(target)?.focus();
    pendingFocus.current = undefined;
  });

  useEffect(() => {
    if (confirmId !== undefined) keepRef.current?.focus();
  }, [confirmId]);

  const focusRow = (index: number) => {
    const row = rows[index];
    if (!row) return;
    setStopId(row.id);
    openRefs.current.get(row.id)?.focus();
  };

  const keep = (id: string) => {
    pendingFocus.current = id;
    setConfirmId(undefined);
  };

  const confirmDelete = (id: string) => {
    const at = rows.findIndex((r) => r.id === id);
    const next = rows[at + 1] ?? rows[at - 1];
    pendingFocus.current = next?.id ?? "new";
    if (next) setStopId(next.id);
    setConfirmId(undefined);
    onDelete(id);
  };

  const typeahead = (key: string, from: number) => {
    const t0 = Date.now();
    const state0 = typed.current;
    state0.text = t0 - state0.at > TYPEAHEAD_RESET_MS ? key : state0.text + key;
    state0.at = t0;
    const match = findTypeaheadMatch(
      searchText(state0.text),
      from,
      rows.length,
      (i, prefix) => !!rows[i] && searchText(labelOf(rows[i])).startsWith(prefix)
    );
    if (match >= 0) focusRow(match);
  };

  const onListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute("data-chat-open")) return;
    const index = rows.findIndex((r) => r.id === stop);
    const current = rows.findIndex((r) => openRefs.current.get(r.id) === e.target);
    const at = current >= 0 ? current : index;
    if (e.key === "ArrowDown") focusRow(Math.min(at + 1, rows.length - 1));
    else if (e.key === "ArrowUp") focusRow(Math.max(at - 1, 0));
    else if (e.key === "Home") focusRow(0);
    else if (e.key === "End") focusRow(rows.length - 1);
    else if (e.key === "Delete") setConfirmId(rows[at]?.id);
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== " ") {
      typeahead(e.key, at);
    } else return;
    e.preventDefault();
  };

  const body = () => {
    if (state === "loading") {
      return (
        <SkeletonGroup>
          <Skeleton variant="text" lines={3} width="100%" />
        </SkeletonGroup>
      );
    }
    if (state === "error") {
      return (
        <Alert
          variant="error"
          actions={
            onRetry && (
              <button type="button" className={styles.retry} onClick={onRetry}>
                {t.chatHistoryRetry}
              </button>
            )
          }
        >
          {t.chatHistoryError}
        </Alert>
      );
    }
    if (conversations.length === 0) {
      return (
        <EmptyState
          illustration="chat-history"
          size="sm"
          heading={t.chatHistoryEmpty}
          description={t.chatHistoryEmptyDescription}
        />
      );
    }
    if (rows.length === 0) {
      return (
        <EmptyState
          illustration="search"
          kind="no-results"
          size="sm"
          heading={t.chatHistoryNoResults}
          description={t.chatHistoryNoResultsDescription}
          action={
            <Button variant="secondary" size="sm" onClick={() => setQuery("")}>
              {t.chatHistoryClearSearch}
            </Button>
          }
        />
      );
    }
    return (
      <>
        <VisuallyHidden id={hintId}>{t.chatHistoryDeleteHint}</VisuallyHidden>
        {/* Keyboard is handled on the list for its rows (roving tabindex, APG list pattern). */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <ul
          id={listId}
          className={styles.list}
          aria-label={t.chatHistory}
          aria-describedby={hintId}
          onKeyDown={onListKeyDown}
        >
          {rows.map((row) => (
            <RowItem
              key={row.id}
              row={row}
              label={labelOf(row)}
              isActive={row.id === activeId}
              isStop={row.id === stop}
              confirming={row.id === confirmId}
              registerOpen={(el) => {
                if (el) openRefs.current.set(row.id, el);
                else openRefs.current.delete(row.id);
              }}
              registerKeep={(el) => {
                keepRef.current = el;
              }}
              onFocusRow={() => setStopId(row.id)}
              onOpen={() => onOpen(row.id)}
              onAskDelete={() => setConfirmId(row.id)}
              onConfirm={() => confirmDelete(row.id)}
              onKeep={() => keep(row.id)}
              time={formatRelativeTime(row.time, nowMs, locale)}
            />
          ))}
        </ul>
      </>
    );
  };

  const showSearch = state === "ready" && conversations.length > 0;
  const announce = !needle
    ? ""
    : rows.length === 0
      ? t.chatHistoryNoResults
      : t.chatHistoryCount(rows.length);

  return (
    <section
      ref={ref}
      aria-label={t.chatHistory}
      className={cn(styles.root, !reduced && styles.enter, className)}
      {...rest}
    >
      <button type="button" ref={newRef} className={styles.new} onClick={onNew}>
        {t.chatHistoryNew}
      </button>
      {showSearch && (
        <input
          type="search"
          className={styles.search}
          aria-label={t.chatHistorySearch}
          placeholder={t.chatHistorySearch}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && rows.length > 0) {
              e.preventDefault();
              focusRow(
                Math.max(
                  rows.findIndex((r) => r.id === stop),
                  0
                )
              );
            }
          }}
        />
      )}
      {showSearch && announceEnabled && (
        <div role="status" aria-live="polite" className={styles.live}>
          {announce}
        </div>
      )}
      {body()}
    </section>
  );
});

ChatHistory.displayName = "ChatHistory";
