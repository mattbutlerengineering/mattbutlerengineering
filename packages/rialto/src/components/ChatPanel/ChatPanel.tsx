import {
  forwardRef,
  Fragment,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useMemo,
  type KeyboardEvent,
  type WheelEvent,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, History, ShieldCheck, Square } from "lucide-react";
import { MessageMarkdown } from "./MessageMarkdown.js";
import { ProposalCard, type ProposalImpact } from "./ProposalCard.js";
import { AgentActivity } from "../AgentActivity/AgentActivity.js";
import { AgentMark, type AgentMarkState } from "../AgentMark/AgentMark.js";
import { ChatHistory, type ChatHistoryProps } from "../ChatHistory/ChatHistory.js";
import { Popover } from "../Popover/Popover.js";
import { PlanPreview } from "../PlanPreview/PlanPreview.js";
import { ResourceCard } from "./ResourceCard.js";
import { UndoToast } from "../UndoToast/UndoToast.js";
import { ContextChip } from "../ContextChip/ContextChip.js";
import { HandoffCard, type HandoffConfirmOverrides, type HandoffPhase } from "./HandoffCard.js";
import { ReplyFeedback } from "./ReplyFeedback.js";
import { useReplyFeedback } from "./useReplyFeedback.js";
import { useReplyAnnouncement } from "./useReplyAnnouncement.js";
import { useSpeechInput } from "./useSpeechInput.js";
import { VisuallyHidden } from "../VisuallyHidden/VisuallyHidden.js";
import { Drawer, type DrawerProps } from "../Drawer/Drawer.js";
import { PromptStarters, type Starter } from "../PromptStarters/PromptStarters.js";
import { FollowUpChips } from "../FollowUpChips/FollowUpChips.js";
import { ChoiceCard } from "../ChoiceCard/ChoiceCard.js";
import { Button } from "../Button/Button.js";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";
import type {
  ChatFeedback,
  ChatRemote,
  DomainContext,
  HandoffDraft,
  HandoffRequest,
} from "./types.js";
import type { ChatMessageElement, PendingAction, PermissionDenial } from "./useChatStream.js";
import { sanitizeElementProps } from "./sanitize.js";
import { noteText } from "./noteText.js";
import type { ActivityStep, ChatNavigationTarget, PlanState } from "./types.js";
import styles from "./ChatPanel.module.css";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { Skeleton, SkeletonGroup } from "../Skeleton/Skeleton.js";
import type { ChatRecordRef, FieldDescriptor } from "./types.js";

/**
 * Maps the element types an assistant may render in `ChatPanel` to components.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ComponentRegistry = Record<string, React.ComponentType<any>>;

// Registry components implement json-render's ComponentRenderProps contract
// ({ element, children, emit, on }); ChatPanel has no action system, so events
// are accepted and dropped.
const NOOP_EMIT = () => {};
// Full json-render EventHandle shape — an adapter calling on("press").emit()
// must get a function, not undefined.
const NOOP_ON = () => ({ emit: NOOP_EMIT, bound: false, shouldPreventDefault: false });

function renderElement(
  el: ChatMessageElement,
  registry: ComponentRegistry | undefined,
  elementsById: ReadonlyMap<string, ChatMessageElement>,
  seen: ReadonlySet<string>
): React.ReactNode {
  const Component = registry?.[el.type];
  const nextSeen = new Set(seen).add(el.id);
  const childNodes = (el.children ?? [])
    .filter((childId) => !nextSeen.has(childId))
    .map((childId) => elementsById.get(childId))
    .filter((child): child is ChatMessageElement => child !== undefined)
    .map((child) => renderElement(child, registry, elementsById, nextSeen));
  if (!Component) {
    // Unknown type: placeholder — but its known children still render inside
    // it, so one hallucinated wrapper doesn't swallow real content.
    return (
      <div key={el.id} className={styles.elementCard} data-element-type={el.type}>
        {el.props?.title ? String(el.props.title) : el.type}
        {childNodes}
      </div>
    );
  }
  const safeProps = sanitizeElementProps(el.props ?? {});
  return (
    <Component
      key={el.id}
      element={{ key: el.id, type: el.type, props: safeProps }}
      emit={NOOP_EMIT}
      on={NOOP_ON}
    >
      {childNodes.length > 0 ? childNodes : undefined}
    </Component>
  );
}

/**
 * The agent streams a flat element list whose `children` are ids. Render only
 * the roots (elements no other element references) and nest the rest; if a
 * reference cycle leaves no roots, fall back to rendering every element (the
 * per-path `seen` set in renderElement keeps that finite).
 */
function renderElements(
  elements: readonly ChatMessageElement[],
  registry: ComponentRegistry | undefined
): React.ReactNode {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const referenced = new Set(elements.flatMap((el) => el.children ?? []));
  const roots = elements.filter((el) => !referenced.has(el.id));
  const topLevel = roots.length > 0 ? roots : elements;
  return topLevel.map((el) => renderElement(el, registry, byId, new Set()));
}

/** How the confirm bar presents a pending write: a title, labelled values, and optional impact callout. */
export interface ActionDescription {
  title: string;
  details: ReadonlyArray<{ label: string; value: string }>;
  /** Optional blast-radius indicator rendered above confirm controls. */
  impact?: ProposalImpact;
}

/** An inline recovery action shown on a permission denial alert. */
export interface DenialRecoveryAction {
  label: string;
  /** Navigates to a manual screen via `onNavigate`. */
  target?: ChatNavigationTarget;
  /** Runs a custom callback when clicked. */
  onClick?: () => void;
}

/** Host-provided copy and recovery actions for a refused tool call. */
export interface DenialDescription {
  message?: string;
  primaryAction?: DenialRecoveryAction;
  secondaryAction?: DenialRecoveryAction;
  /** Offers a 1-tap handoff trigger when `onHandoff` and `handoffDraft` are wired. */
  allowHandoff?: boolean;
}

/** Header popover configuration for Agent Scope & Memory transparency. */
export interface ChatAgentScope {
  /** Accessible label for the header trigger button. Defaults to localized "Scope & memory". */
  label?: string;
  /** Popover heading. Defaults to `label` or localized "Scope & memory". */
  title?: string;
  /** Body rendered inside the Popover (autonomy summary, memory notes, deep links). */
  content: ReactNode;
}

/** External summary of ChatPanel status so host shells can show background presence. */
export interface ChatAgentState {
  status: "idle" | "working" | "awaitingApproval" | "error";
  pendingCount: number;
  hasUnread: boolean;
}

/** One-shot pre-seeded draft applied to the composer whenever `id` changes. */
export interface ChatDraftSeed {
  id: string;
  text: string;
}

/** How close to the end of the log still counts as reading along. */
const FOLLOW_SLACK_PX = 24;

/** Where the log was last left: how far down, and how tall its box was. */
interface LogPosition {
  readonly top: number;
  readonly height: number;
}

const positionOf = (log: HTMLElement): LogPosition => ({
  top: log.scrollTop,
  height: log.clientHeight,
});

// A box that grows (resize, rotation, a closing keyboard) makes the browser move the log up by
// itself, never by more than it grew. A move larger than that is the reader's.
const readerMovedUp = (log: HTMLElement, left: LogPosition): boolean =>
  left.top - log.scrollTop > Math.max(0, log.clientHeight - left.height);

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The default: the tool name and its raw input, as the server sent them. */
function describeRawAction(action: PendingAction): ActionDescription {
  return {
    title: sentenceCase(action.toolName.replace(/_/g, " ")),
    details: Object.entries(action.toolInput).map(([label, value]) => ({
      label,
      value: String(value),
    })),
  };
}

/** Where a plan stands: unset until staff proceed, then the steps the tools have finished. */
function planProgress(plan: PlanState, activity: readonly ActivityStep[]): number | undefined {
  if (plan.status === "proposed") return undefined;
  if (plan.status === "done") return plan.steps.length;
  const finished = activity.filter((step) => step.status !== "running").length;
  return Math.min(finished, plan.steps.length - 1);
}

const READ_TOOL_PREFIX = /^(list|get|search|lookup|check|find|fetch|explain|estimate)_/;

function defaultToolSkeleton(toolName: string): ReactNode {
  if (!READ_TOOL_PREFIX.test(toolName)) return null;
  return (
    <div className={styles.toolSkeletonCard} data-testid="tool-skeleton">
      <SkeletonGroup className={styles.toolSkeleton}>
        <Skeleton variant="heading" width="55%" />
        <Skeleton variant="text" lines={2} width="100%" />
      </SkeletonGroup>
    </div>
  );
}

/** Information passed to `resolveRecordRef` so hosts can link cards/proposals to live workspace records. */
export interface ChatRecordRefContext {
  toolName: string;
  toolInput?: Record<string, unknown>;
  fields?: readonly FieldDescriptor[];
}

function describeRawTool(toolName: string): string {
  return toolName.replace(/_/g, " ");
}

/**
 * An assistant chat with streamed replies, proposals to confirm and result cards.
 * @keyboard Enter - Sends the message from the composer
 * @keyboard Shift+Enter - Adds a new line
 */
export interface ChatPanelProps {
  onClose: () => void;
  api: string;
  /** Streaming transport the host app injects (see `ChatStreamFn`). */
  stream: ChatStreamFn;
  domainContext: DomainContext;
  getAccessToken: () => string | null | Promise<string | null>;
  standalone?: boolean;
  /**
   * Starts a `standalone` panel with focus in the composer. Leave off where the
   * panel sits beside a form. The drawer always focuses the composer when it opens.
   */
  focusOnMount?: boolean;
  /**
   * Whether the drawer shows. Closing it this way (rather than hiding or
   * unmounting the panel) releases the focus trap and scroll lock while the
   * conversation and drafts are kept. Ignored when `standalone`. Default true.
   */
  open?: boolean;
  /** Resizing preferences for the drawer. Ignored when `standalone`. */
  drawerResize?: DrawerProps["resize"];
  /** Drawer presentation mode (`"modal"` or `"docked"`). Ignored when `standalone`. */
  mode?: DrawerProps["mode"];
  /** Optional header action to expand a sidecar drawer into a full-page view. Ignored when `standalone`. */
  onExpand?: DrawerProps["onExpand"];
  /** Fired when background agent status, pending approval count, or unread state changes. */
  onAgentStateChange?: (state: ChatAgentState) => void;
  /** Pre-seeds the composer text when a new `id` is supplied (e.g. "Ask agent" handoffs). */
  draftSeed?: ChatDraftSeed;
  registry?: ComponentRegistry;
  /** Extra fields merged into every request body (e.g. the selected venue). */
  requestContext?: Readonly<Record<string, unknown>>;
  /**
   * Starters offered on an empty conversation; choosing one sends it. A string is a
   * bare chip; a `Starter` is a card with an icon, label and description.
   */
  suggestions?: readonly (string | Starter)[];
  /**
   * Presents a pending write in the confirm bar (e.g. a table's name instead of
   * its id). Defaults to the tool name and raw input.
   */
  describeAction?: (action: PendingAction) => ActionDescription;
  /** The resource sticker shown on a proposal or resource card. */
  resourceIcon?: (action: PendingAction) => ReactNode;
  /**
   * What to show while a tool runs (e.g. "Checking reservations"). Defaults to
   * the tool name with its underscores as spaces.
   */
  describeTool?: (toolName: string) => string;
  /**
   * Keeps the conversation for the life of the tab and shares it with any other
   * ChatPanel using the same key. Give the panel this as its React `key` too, so
   * a new key starts from that key's conversation.
   */
  storageKey?: string;
  /**
   * The stored copy of the conversation, supplied by the host (needs `storageKey`). The tab
   * copy stays the fast path: a reload or another device shows what is stored, each turn is
   * written through, and a failure never loses text. Omit to keep the tab copy only.
   */
  remote?: ChatRemote;
  /**
   * Saves a thumbs up or down on a reply. Given this, each settled reply that
   * carries a trace id gets a rating control. Reject to say it was not saved.
   */
  onFeedback?: (feedback: ChatFeedback) => Promise<void>;
  /**
   * Names the record open on the host's screen (e.g. "Reservation #123 · Fri 7pm"). Given this,
   * the composer shows a chip with a button to stop using the screen.
   */
  contextLabel?: string;
  /**
   * What the agent is told about that screen, merged into each request body while the chip is
   * on. Left out once staff remove the chip, so the venue in `requestContext` is still sent.
   */
  screenContext?: Readonly<Record<string, unknown>>;
  /**
   * Reverses a saved write by its action id. Rialto cannot undo anything itself: Undo shows
   * only when this is given and the save report says the write is undoable (`undoableUntil`).
   * Reject to say it failed.
   */
  onUndo?: (actionId: string) => Promise<void>;
  /** Called when staff stop sharing the screen with the agent. */
  onContextRemove?: () => void;
  /**
   * Hands the conversation to a manager. Called once, after staff confirm what the manager will
   * receive. Resolve and the panel stops sending messages and shows who it waits for; reject and
   * the composer stays on with an error. Rialto delivers nothing itself. Needs `handoffDraft`.
   */
  onHandoff?: (request: HandoffRequest) => Promise<void>;
  /** What the manager would receive (reason, summary, next step) and who they are. Needs `onHandoff`. */
  handoffDraft?: HandoffDraft;
  /**
   * Adds a microphone button to the composer for dictation. It appears only where the browser
   * can listen. What is heard lands in the composer for staff to review; nothing is sent.
   */
  voiceInput?: boolean;
  /**
   * Called when staff tap a button the agent offered to open a page (the `navigation` event).
   * The host builds the path from the target and moves the router; the panel never navigates
   * itself. Without it no button shows.
   */
  onNavigate?: (target: ChatNavigationTarget) => void;
  /**
   * When true, pauses chat memory reads/writes and skips conversation persistence (#12055).
   * Pass with a distinct React `key` (or remount) when toggling to start a fresh ephemeral thread.
   */
  incognito?: boolean;
  /** Called when staff toggle incognito mode in the toolbar (#12055). */
  onIncognitoChange?: (incognito: boolean) => void;
  /** Called when staff click Manage on a "Memory updated" pill (#12055). */
  onManageMemory?: () => void;
  /** Optional icon or mark rendered in the header inline-start of the title. Defaults to `AgentMark`. */
  headerIcon?: ReactNode;
  /** Optional header title. Defaults to the localized chat title (`messages.chat`). */
  headerTitle?: string;
  /** Optional welcome copy rendered above starters when the conversation is empty. */
  welcome?: { title?: string; description?: string };
  /**
   * Optional shape-matched loading placeholder rendered while a tool runs. Return `null` to
   * suppress the placeholder for a tool, or `undefined` to fall back to the default card skeleton
   * for data-fetching tools.
   */
  toolSkeleton?: (toolName: string) => ReactNode;
  /**
   * Optional callback fired when staff hover or focus a cited `SourceChip`, `ResourceCard`, or
   * `ProposalCard` that carries a record reference (`null` on leave/blur).
   */
  onHighlightRecord?: (ref: ChatRecordRef | null) => void;
  /**
   * Optional resolver turning a resource card or proposal into a `{ kind, id }` record reference
   * for `onHighlightRecord`.
   */
  resolveRecordRef?: (context: ChatRecordRefContext) => ChatRecordRef | undefined;
  /**
   * Built-in toggleable thread history view shown from the header. ChatHistory is rendered
   * without its own live region so ChatPanel keeps strictly one `role="status"` region.
   */
  history?: Omit<ChatHistoryProps, "className" | "announce">;
  /** Optional extra controls rendered inline-end in the header (before Close in drawer mode). */
  headerActions?: ReactNode;
  /** Optional Agent Scope & Memory popover rendered in the header. */
  agentScope?: ChatAgentScope;
  /**
   * Maps a `permission_denied` event to custom message copy and inline recovery actions
   * (direct `onNavigate` link or 1-tap manager handoff) instead of dead-end text.
   */
  describeDenial?: (denial: PermissionDenial) => DenialDescription | undefined;
}

export const ChatPanel = forwardRef<HTMLDivElement, ChatPanelProps>(function ChatPanel(
  {
    onClose,
    api,
    stream,
    domainContext,
    getAccessToken,
    standalone,
    focusOnMount,
    open = true,
    drawerResize,
    mode,
    onExpand,
    onAgentStateChange,
    draftSeed,
    registry,
    requestContext,
    suggestions,
    describeAction = describeRawAction,
    resourceIcon,
    describeTool = describeRawTool,
    storageKey,
    remote,
    onFeedback,
    contextLabel,
    screenContext,
    onContextRemove,
    onUndo,
    onHandoff,
    handoffDraft,
    onNavigate,
    voiceInput = false,
    incognito = false,
    onIncognitoChange,
    onManageMemory,
    headerIcon,
    headerTitle,
    welcome,
    toolSkeleton,
    onHighlightRecord,
    resolveRecordRef,
    history,
    headerActions,
    agentScope,
    describeDenial,
  },
  ref
) {
  const { messages: t, locale } = useRialtoLocale();
  const [inputValue, setInputValue] = useState("");
  const [seenDraftSeedId, setSeenDraftSeedId] = useState<string | undefined>(undefined);
  if (draftSeed && draftSeed.id !== seenDraftSeedId) {
    setSeenDraftSeedId(draftSeed.id);
    setInputValue(draftSeed.text);
  }
  const [showHistory, setShowHistory] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  // null: no handoff started. A finished handoff stays `waiting` for the life of the panel.
  const [handoffPhase, setHandoffPhase] = useState<HandoffPhase | null>(null);
  const handedOff = handoffPhase === "sending" || handoffPhase === "waiting";
  const voice = useSpeechInput(
    voiceInput,
    (phrase) =>
      setInputValue((current) => (current.trim() ? `${current.trimEnd()} ${phrase}` : phrase)),
    handedOff,
    locale
  );
  // Keyed by label: moving to another record shares that screen afresh.
  const [removedLabel, setRemovedLabel] = useState<string | null>(null);
  const contextOn = contextLabel !== undefined && removedLabel !== contextLabel;
  const sentContext = useMemo(() => {
    const base =
      contextOn && screenContext ? { ...requestContext, ...screenContext } : requestContext;
    return incognito ? { ...base, incognito: true } : base;
  }, [contextOn, screenContext, requestContext, incognito]);
  // A queued message that was not sent goes back above anything typed since.
  const handleQueueReturned = useCallback((content: string) => {
    setInputValue((current) => (current.trim() ? `${content}\n${current}` : content));
  }, []);
  const {
    messages,
    isStreaming,
    error,
    pendingAction,
    proposals,
    saved,
    queued,
    activeTool,
    activity,
    plan,
    answerPlan,
    permissionDenials,
    send,
    steer,
    stop,
    retry,
    isConfirming,
    isConfirmingElsewhere,
    reset,
    confirmAction,
    cancelAction,
    hasEarlier,
    isLoadingEarlier,
    loadEarlier,
  } = useChatStream({
    api,
    stream,
    domainContext,
    getAccessToken,
    requestContext: sentContext,
    onQueueReturned: handleQueueReturned,
    storageKey: incognito ? undefined : storageKey,
    remote: incognito ? undefined : remote,
  });

  // Held here because a closed drawer unmounts the proposal cards.
  const [proposalEdits, setProposalEdits] = useState<
    Readonly<Record<string, Readonly<Record<string, unknown>>>>
  >({});
  const feedback = useReplyFeedback(onFeedback);
  // A finished undo toast leaves the log; the saved card it follows stays.
  const [dismissedUndo, setDismissedUndo] = useState<ReadonlySet<string>>(new Set());
  const messagesRef = useRef<HTMLDivElement>(null);
  const savingId = useId();
  const elsewhereId = useId();
  const barHeldId = useId();
  const retryHeldId = useId();
  const { reduced } = useMotionPreset();

  const lastMessage = messages.at(-1);
  const pendingCount =
    (pendingAction && !pendingAction.fields ? 1 : 0) +
    proposals.length +
    (plan?.status === "proposed" ? 1 : 0);
  const externalStatus: ChatAgentState["status"] =
    pendingCount > 0 ? "awaitingApproval" : isStreaming ? "working" : error ? "error" : "idle";
  const activitySig = `${messages.length}:${lastMessage?.content.length ?? 0}:${lastMessage?.cards?.length ?? 0}:${lastMessage?.elements?.length ?? 0}:${pendingCount}:${Boolean(error)}`;
  const streamSig = `${activitySig}:${activity.length}:${plan?.planId ?? ""}:${plan?.status ?? ""}:${pendingAction?.actionId ?? ""}:${saved.length}`;
  const streamSigRef = useRef(streamSig);
  useEffect(() => {
    streamSigRef.current = streamSig;
  }, [streamSig]);

  // Surface live background agent state to host shells without extra renders.
  const seenOpenSigRef = useRef(activitySig);
  const lastEmittedAgentStateRef = useRef<string | null>(null);
  const onAgentStateChangeRef = useRef(onAgentStateChange);
  useEffect(() => {
    onAgentStateChangeRef.current = onAgentStateChange;
  }, [onAgentStateChange]);
  useEffect(() => {
    const isVisible = Boolean(standalone) || open;
    if (isVisible) seenOpenSigRef.current = activitySig;
    const hasUnread = !isVisible && activitySig !== seenOpenSigRef.current;
    const key = `${externalStatus}:${pendingCount}:${hasUnread}`;
    if (lastEmittedAgentStateRef.current === key) return;
    lastEmittedAgentStateRef.current = key;
    onAgentStateChangeRef.current?.({ status: externalStatus, pendingCount, hasUnread });
  }, [standalone, open, externalStatus, pendingCount, activitySig]);

  // The log follows the reply only while staff are at its end: scrolling up to read stops that.
  const followingRef = useRef(true);
  const lastPositionRef = useRef<LogPosition>({ top: 0, height: 0 });
  const seenLogRef = useRef<HTMLDivElement | null>(null);
  // Shrinking content also moves the log up, and leaves it at the very end. The browser reports
  // that a frame later, when a reply may have grown the log again: note the move at the commit.
  useLayoutEffect(() => {
    const log = messagesRef.current;
    if (!log) return;
    // A log that comes back (after the history view, or a reopened drawer) starts at the top.
    if (log !== seenLogRef.current) {
      seenLogRef.current = log;
      lastPositionRef.current = { top: 0, height: log.clientHeight };
    }
    if (log.scrollHeight - log.scrollTop - log.clientHeight < 1) {
      lastPositionRef.current = positionOf(log);
    }
  });
  // A reader's move can render before its scroll event does (#14141): a log that is higher
  // than it was left stays put, and that event then stops the follow.
  const followToEnd = useCallback((behavior: ScrollBehavior) => {
    const log = messagesRef.current;
    if (!log || !followingRef.current || readerMovedUp(log, lastPositionRef.current)) return;
    log.scrollTo?.({ top: log.scrollHeight, behavior });
    // Noted now: the next chunk can render before this scroll is reported.
    lastPositionRef.current = positionOf(log);
  }, []);
  const [unseenAnchorSig, setUnseenAnchorSig] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) setUnseenAnchorSig(null);
  }
  const handleScroll = useCallback(() => {
    const log = messagesRef.current;
    if (!log) return;
    const toEnd = log.scrollHeight - log.scrollTop - log.clientHeight;
    // Only an upward move stops following (a smooth scroll to the end passes through the middle),
    // even one that ends close to the end.
    if (readerMovedUp(log, lastPositionRef.current)) {
      const nextFollow = toEnd < 1;
      followingRef.current = nextFollow;
      setUnseenAnchorSig((prev) => (nextFollow ? null : (prev ?? streamSigRef.current)));
    } else if (toEnd < FOLLOW_SLACK_PX) {
      followingRef.current = true;
      setUnseenAnchorSig(null);
    }
    lastPositionRef.current = positionOf(log);
    // At the top: the older part of a long conversation is the next page.
    if (log.scrollTop <= 0 && hasEarlier && !isLoadingEarlier) void loadEarlier();
  }, [hasEarlier, isLoadingEarlier, loadEarlier]);
  // The wheel arrives before the scroll it causes, and a streaming reply moves the end in
  // between: go by where the wheel is heading.
  const handleWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    const log = e.currentTarget;
    const toEnd = log.scrollHeight - log.scrollTop - log.clientHeight;
    if (e.deltaY < 0 && log.scrollTop > 0) {
      followingRef.current = false;
      setUnseenAnchorSig((prev) => prev ?? streamSigRef.current);
    } else if (e.deltaY > 0 && toEnd - e.deltaY < FOLLOW_SLACK_PX) {
      followingRef.current = true;
      setUnseenAnchorSig(null);
    }
  }, []);
  const handleJumpToLatest = useCallback(() => {
    followingRef.current = true;
    setUnseenAnchorSig(null);
    const log = messagesRef.current;
    log?.scrollTo?.({ top: log.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [reduced]);
  // A reopened drawer starts at the end again.
  useEffect(() => {
    followingRef.current = true;
  }, [open]);

  // Keep the newest message in view as replies stream in.
  useEffect(() => {
    // A smooth scroll per chunk would keep overriding the reader's own scrolling.
    followToEnd(reduced || isStreaming ? "auto" : "smooth");
  }, [
    followToEnd,
    messages,
    activeTool,
    activity,
    plan,
    pendingAction,
    proposals.length,
    saved.length,
    queued,
    error,
    reduced,
    isStreaming,
    open,
  ]);

  // A growing composer shortens the log. Instant, because this runs on every keystroke.
  useEffect(() => {
    followToEnd("auto");
  }, [inputValue, followToEnd]);

  // The drawer has its own h2 title; a standalone panel sits straight under the page's h1.
  const cardHeadingLevel = standalone ? 2 : 3;

  const awaitingReply = isStreaming && !activeTool && messages.at(-1)?.role !== "assistant";
  const streamingAssistant = isStreaming && messages.at(-1)?.role === "assistant";
  const needsApproval =
    Boolean(pendingAction) || proposals.length > 0 || plan?.status === "proposed";
  const hasNewWhileUnfollowed = unseenAnchorSig !== null && unseenAnchorSig !== streamSig;
  const jumpPrompt: "none" | "reply" | "approval" = hasNewWhileUnfollowed
    ? needsApproval
      ? "approval"
      : "reply"
    : "none";
  const agentState: AgentMarkState = needsApproval
    ? "awaiting"
    : activeTool
      ? "working"
      : streamingAssistant
        ? "streaming"
        : isStreaming
          ? "thinking"
          : incognito
            ? "incognito"
            : "idle";
  const headerStatusText = needsApproval
    ? t.chatStatusApproval
    : activeTool
      ? `${sentenceCase(describeTool(activeTool))}…`
      : streamingAssistant
        ? `${t.agentState.streaming}…`
        : isStreaming
          ? `${t.agentState.thinking}…`
          : incognito
            ? t.agentState.incognito
            : t.agentState.idle;
  const resolvedHeaderIcon = headerIcon ?? <AgentMark state={agentState} size="sm" decorative />;
  const resolvedTitle = headerTitle ?? t.chat;
  const resolvedHeaderStatus = (
    <span className={styles.headerStatusText} data-agent-state={agentState}>
      {headerStatusText}
    </span>
  );
  // A reply can be a card or a question with no text: it is still a reply to announce.
  const repliedWithSomething =
    lastMessage?.role === "assistant" &&
    Boolean(
      lastMessage.content ||
      lastMessage.question ||
      lastMessage.cards?.length ||
      lastMessage.elements?.length
    );
  const announcement = useReplyAnnouncement({
    busy: isStreaming,
    progress: activeTool ? `${describeTool(activeTool)}...` : t.chatGenerating,
    done: repliedWithSomething ? t.chatReplyReady : "",
  });
  const showEmptyState = messages.length === 0 && !isStreaming;
  const showSuggestions = showEmptyState && (suggestions?.length ?? 0) > 0;
  const welcomeTitle = welcome?.title ?? t.chatWelcomeTitle;
  const welcomeDescription =
    welcome?.description ??
    (showSuggestions ? t.chatWelcomeDescriptionWithStarters : t.chatWelcomeDescription);
  // The agent's next steps and question belong to the reply that is last, once it has finished.
  const lastReply = !isStreaming && messages.at(-1)?.role === "assistant" ? messages.at(-1) : null;

  // The button that was used unmounts or is disabled, which would drop focus to the page.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const focusComposer = useCallback(() => inputRef.current?.focus(), []);
  // Answering a proposal: the result lands at the end of the log, so follow it there.
  const followResult = useCallback(() => {
    followingRef.current = true;
    setUnseenAnchorSig(null);
    focusComposer();
  }, [focusComposer]);
  // Runs after the drawer's own focus trap, so the composer wins over the first suggestion.
  useEffect(() => {
    if (standalone) {
      if (focusOnMount) focusComposer();
      return;
    }
    // The drawer is still off-screen as it slides in, so scrolling to the composer would drag the
    // page beside a docked panel sideways (#15206).
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [standalone, focusOnMount, open, focusComposer]);

  // A starter, chip or answer is the next user turn.
  const sendGuided = useCallback(
    (text: string) => {
      if (handedOff) return;
      followingRef.current = true;
      setUnseenAnchorSig(null);
      focusComposer();
      void send(text);
    },
    [send, focusComposer, handedOff]
  );

  const handleSubmit = useCallback(() => {
    const trimmed = inputValue.trim();
    if (!trimmed || isConfirmingElsewhere || handedOff) return;
    focusComposer();
    setInputValue("");
    followingRef.current = true;
    setUnseenAnchorSig(null);
    // Mid-stream, send() queues the message until the reply in flight finishes.
    void send(trimmed);
  }, [inputValue, send, focusComposer, isConfirmingElsewhere, handedOff]);

  const handleSteer = useCallback(() => {
    const trimmed = inputValue.trim();
    if (!trimmed || isConfirmingElsewhere || isConfirming || handedOff) return;
    focusComposer();
    setInputValue("");
    followingRef.current = true;
    setUnseenAnchorSig(null);
    void steer(trimmed);
  }, [inputValue, steer, focusComposer, isConfirmingElsewhere, isConfirming, handedOff]);

  // Bumped by handleNewChat so a handoff promise that resolves after the
  // user has already moved on can't resurrect handoffPhase (#12368).
  const handoffGenerationRef = useRef(0);

  const handleHandoffConfirm = useCallback(
    (overrides?: HandoffConfirmOverrides) => {
      if (!onHandoff || !handoffDraft) return;
      const { reason, summary, suggestedNextStep, pendingActions } = handoffDraft;
      const generation = handoffGenerationRef.current;
      setHandoffPhase("sending");
      onHandoff({
        reason,
        summary,
        suggestedNextStep,
        ...(pendingActions && pendingActions.length > 0 ? { pendingActions } : {}),
        ...(overrides?.recipientId !== undefined ? { recipientId: overrides.recipientId } : {}),
        ...(overrides?.recipientLabel !== undefined
          ? { recipientLabel: overrides.recipientLabel }
          : {}),
        ...(overrides?.note !== undefined ? { note: overrides.note } : {}),
      }).then(
        () => {
          if (handoffGenerationRef.current === generation) setHandoffPhase("waiting");
        },
        () => {
          if (handoffGenerationRef.current === generation) setHandoffPhase("failed");
        }
      );
    },
    [onHandoff, handoffDraft]
  );

  const handleNewChat = useCallback(() => {
    setProposalEdits({});
    handoffGenerationRef.current += 1;
    setHandoffPhase(null);
    reset();
    focusComposer();
  }, [reset, focusComposer]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter that confirms an IME candidate must not send the half-typed message.
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit]
  );

  const hasDraft = Boolean(inputValue.trim());
  const resolvedHeaderActions =
    history || agentScope || headerActions ? (
      <div className={styles.headerActions}>
        {headerActions}
        {agentScope && (
          <Popover
            open={scopeOpen}
            onOpenChange={setScopeOpen}
            placement="bottom"
            solid
            title={agentScope.title ?? agentScope.label ?? t.chatScopeButton}
            trigger={
              <button
                type="button"
                className={styles.headerActionButton}
                aria-label={agentScope.label ?? t.chatScopeButton}
                aria-expanded={scopeOpen}
              >
                <ShieldCheck size={16} aria-hidden="true" />
              </button>
            }
          >
            {agentScope.content}
          </Popover>
        )}
        {history && (
          <button
            type="button"
            className={styles.headerActionButton}
            aria-pressed={showHistory}
            aria-label={showHistory ? t.chatHistoryClose : t.chatHistoryToggle}
            onClick={() => setShowHistory((prev) => !prev)}
          >
            <History size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    ) : undefined;

  const content = (
    <div className={styles.body}>
      {((!incognito && storageKey && messages.length > 0) || onIncognitoChange) && !showHistory && (
        <div className={styles.toolbar}>
          {onIncognitoChange && (
            <button
              type="button"
              className={styles.incognitoToggle}
              aria-pressed={incognito}
              disabled={isStreaming || isConfirming}
              onClick={() => onIncognitoChange(!incognito)}
            >
              {t.chatIncognito}
            </button>
          )}
          {isConfirming && (
            <span id={savingId} className={styles.savingNote}>
              {t.chatSaving}
            </span>
          )}
          {!incognito && storageKey && messages.length > 0 && (
            <button
              type="button"
              className={styles.newChat}
              onClick={handleNewChat}
              disabled={isConfirming}
              aria-describedby={isConfirming ? savingId : undefined}
            >
              {t.newChat}
            </button>
          )}
        </div>
      )}
      {incognito && <div className={styles.incognitoBar}>{t.chatIncognitoNotice}</div>}
      {/* The only live region: streamed text is never announced chunk by chunk. */}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
      {showHistory && history ? (
        <div className={styles.historyView}>
          <ChatHistory
            {...history}
            announce={false}
            onOpen={(id) => {
              setShowHistory(false);
              history.onOpen(id);
            }}
            onNew={() => {
              setShowHistory(false);
              history.onNew();
            }}
          />
        </div>
      ) : (
        <>
          <div className={styles.messagesWrap}>
            <div
              ref={messagesRef}
              className={styles.messages}
              role="group"
              aria-label={t.chat}
              // A long reply must be scrollable from the keyboard (axe scrollable-region-focusable).
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              onScroll={handleScroll}
              onWheel={handleWheel}
            >
              {hasEarlier && (
                <button
                  type="button"
                  className={styles.earlier}
                  onClick={() => void loadEarlier()}
                  disabled={isLoadingEarlier}
                >
                  {t.earlierMessages}
                </button>
              )}
              {showEmptyState && (
                <div className={cn(styles.welcome, !showSuggestions && styles.welcomeStandalone)}>
                  <AgentMark state={incognito ? "incognito" : "idle"} size="lg" decorative />
                  <p className={styles.welcomeTitle}>{welcomeTitle}</p>
                  {welcomeDescription && (
                    <p className={styles.welcomeDescription}>{welcomeDescription}</p>
                  )}
                </div>
              )}
              {showSuggestions &&
                (suggestions!.some((entry) => typeof entry !== "string") ? (
                  <PromptStarters
                    className={styles.starters}
                    starters={suggestions!}
                    onSelect={sendGuided}
                  />
                ) : (
                  <div className={styles.suggestions} role="group" aria-label={t.chatSuggestions}>
                    {(suggestions as readonly string[]).map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        className={styles.suggestion}
                        onClick={() => sendGuided(suggestion)}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                ))}
              {messages.map((msg, i) => {
                const isStreamingTurn =
                  msg.role === "assistant" && isStreaming && i === messages.length - 1;
                const article = (
                  <article
                    className={msg.role === "user" ? styles.userMessage : styles.assistantMessage}
                    aria-label={msg.role === "user" ? t.chatYouSaid : t.chatAgentSaid}
                    data-streaming={isStreamingTurn ? "true" : undefined}
                  >
                    {msg.content &&
                      (msg.role === "assistant" ? (
                        <div
                          className={cn(
                            styles.messageText,
                            isStreamingTurn && styles.streamingText
                          )}
                          data-reduced-motion={reduced ? "true" : undefined}
                        >
                          <MessageMarkdown
                            text={msg.content}
                            sources={msg.sources}
                            onHighlightRecord={onHighlightRecord}
                          />
                        </div>
                      ) : (
                        <span className={styles.messageText}>{msg.content}</span>
                      ))}
                    {msg.note && (
                      <span className={styles.messageNote}>{noteText(msg.note, locale)}</span>
                    )}
                    {msg.memoryUpdates && msg.memoryUpdates.length > 0 && (
                      <div className={styles.memoryPill}>
                        <span>{t.chatMemoryUpdated}</span>
                        {onManageMemory && (
                          <button
                            type="button"
                            className={styles.memoryLink}
                            onClick={onManageMemory}
                          >
                            {t.chatManageMemory}
                          </button>
                        )}
                      </div>
                    )}
                    {msg.elements && msg.elements.length > 0 && (
                      <div className={styles.elements} data-testid="chat-elements">
                        {renderElements(msg.elements, registry)}
                      </div>
                    )}
                  </article>
                );
                return (
                  <Fragment key={i}>
                    {msg.role === "assistant" ? (
                      <div className={styles.assistantRow}>
                        <AgentMark
                          state={isStreamingTurn ? "streaming" : "idle"}
                          size="sm"
                          decorative
                          className={styles.assistantMark}
                        />
                        {article}
                      </div>
                    ) : (
                      article
                    )}
                    {msg.cards?.map((card) => (
                      <div key={card.cardId} className={styles.card}>
                        <ResourceCard
                          headingLevel={cardHeadingLevel}
                          title={card.title}
                          fields={card.fields}
                          icon={resourceIcon?.({
                            actionId: card.cardId,
                            toolName: card.toolName,
                            toolInput: {},
                            fields: card.fields,
                          })}
                          recordRef={resolveRecordRef?.({
                            toolName: card.toolName,
                            fields: card.fields,
                          })}
                          onHighlightRecord={onHighlightRecord}
                        />
                      </div>
                    ))}
                    {saved
                      .filter(({ after }) => after === i + 1)
                      .map(({ action, undoableUntil }) => (
                        <div key={action.actionId} className={styles.card}>
                          <ResourceCard
                            headingLevel={cardHeadingLevel}
                            title={describeAction(action).title}
                            fields={action.fields}
                            icon={resourceIcon?.(action)}
                            recordRef={resolveRecordRef?.({
                              toolName: action.toolName,
                              toolInput: action.toolInput,
                              fields: action.fields,
                            })}
                            onHighlightRecord={onHighlightRecord}
                          />
                          {onUndo && undoableUntil && !dismissedUndo.has(action.actionId) && (
                            <UndoToast
                              what={describeAction(action).title}
                              undoableUntil={undoableUntil}
                              onUndo={() => onUndo(action.actionId)}
                              onDismiss={() =>
                                setDismissedUndo((current) => new Set(current).add(action.actionId))
                              }
                            />
                          )}
                        </div>
                      ))}
                    {/* The reply still being written is not rated yet. */}
                    {onFeedback && msg.traceId && !(isStreaming && i === messages.length - 1) && (
                      <ReplyFeedback
                        state={feedback.states[msg.traceId] ?? {}}
                        onVote={(rating) => feedback.vote(msg.traceId!, rating)}
                        onDraftChange={(draft) => feedback.update(msg.traceId!, { draft })}
                        onSendComment={() => {
                          focusComposer();
                          feedback.sendComment(msg.traceId!);
                        }}
                      />
                    )}
                  </Fragment>
                );
              })}
              {proposals.map(({ action, formError, wontResend }) => {
                const description = describeAction(action);
                return (
                  <div key={action.actionId} className={styles.card}>
                    <ProposalCard
                      headingLevel={cardHeadingLevel}
                      title={description.title}
                      impact={description.impact}
                      fields={action.fields ?? []}
                      icon={resourceIcon?.(action)}
                      recordRef={resolveRecordRef?.({
                        toolName: action.toolName,
                        toolInput: action.toolInput,
                        fields: action.fields,
                      })}
                      onHighlightRecord={onHighlightRecord}
                      formError={formError}
                      pending={isStreaming}
                      heldReason={
                        wontResend
                          ? t.actionWontResend
                          : isConfirmingElsewhere
                            ? t.chatHeldElsewhere
                            : undefined
                      }
                      initialEdits={proposalEdits[action.actionId]}
                      onEditsChange={(edits) =>
                        setProposalEdits((current) => ({ ...current, [action.actionId]: edits }))
                      }
                      // `pending` rises in this click (confirmAction sets it before awaiting) and falls
                      // when the reply ends, which re-arms Confirm even after an identical failure.
                      onConfirm={(values) => {
                        followResult();
                        void confirmAction(action.actionId, values);
                      }}
                      onCancel={() => {
                        followResult();
                        cancelAction(action.actionId);
                      }}
                    />
                  </div>
                );
              })}
              {lastReply?.question && (
                <div className={styles.card}>
                  <ChoiceCard
                    key={lastReply.question.id}
                    prompt={lastReply.question.prompt}
                    options={lastReply.question.options}
                    multi={lastReply.question.multi}
                    allowOther={lastReply.question.allowOther}
                    recommended={lastReply.question.recommended}
                    recommendedReason={lastReply.question.recommendedReason}
                    onAnswer={(answer) => sendGuided(answer.text)}
                    onSkip={() => sendGuided(t.choiceSkip)}
                  />
                </div>
              )}
              {onNavigate && lastReply?.navigation && (
                <div className={styles.followUps}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onNavigate(lastReply.navigation!.target)}
                  >
                    {lastReply.navigation.label}
                  </Button>
                </div>
              )}
              {lastReply?.followUps && !lastReply.question && (
                <FollowUpChips
                  className={styles.followUps}
                  suggestions={lastReply.followUps}
                  onSelect={sendGuided}
                />
              )}
              {queued !== null && (
                <div className={styles.queuedMessage}>
                  <span className={styles.messageText}>{queued}</span>
                  <span className={styles.messageNote}>{t.chatQueued}</span>
                </div>
              )}
              {awaitingReply && (
                <div
                  className={styles.thinkingRow}
                  aria-hidden="true"
                  data-reduced-motion={reduced ? "true" : undefined}
                >
                  <AgentMark state="thinking" size="sm" decorative />
                  <span className={styles.thinkingLabel}>{`${t.agentState.thinking}…`}</span>
                </div>
              )}
              {activity.length > 0 && (
                <AgentActivity
                  steps={activity.map(({ id, tool, status }) => ({
                    id,
                    label: sentenceCase(describeTool(tool)),
                    status,
                  }))}
                />
              )}
              {activeTool &&
                (() => {
                  const custom = toolSkeleton?.(activeTool);
                  const node = custom === undefined ? defaultToolSkeleton(activeTool) : custom;
                  return node ? (
                    // Purely visual: ChatPanel keeps one live region (<VisuallyHidden role="status">).
                    <div className={styles.card} aria-hidden="true">
                      {node}
                    </div>
                  ) : null;
                })()}
              {plan && (
                <div className={styles.card}>
                  <PlanPreview
                    headingLevel={cardHeadingLevel}
                    steps={plan.steps}
                    progress={planProgress(plan, activity)}
                    heldReason={isConfirmingElsewhere ? t.chatHeldElsewhere : undefined}
                    onProceed={(selectedStepIds) => {
                      followResult();
                      const allSelected =
                        !selectedStepIds ||
                        (selectedStepIds.length === plan.steps.length &&
                          plan.steps.every((s) => selectedStepIds.includes(s.id)));
                      if (allSelected) {
                        void answerPlan(plan.planId, "proceed");
                      } else {
                        void answerPlan(plan.planId, "proceed", selectedStepIds);
                      }
                    }}
                    onEdit={focusComposer}
                    onCancel={() => {
                      followResult();
                      void answerPlan(plan.planId, "cancel");
                    }}
                  />
                </div>
              )}
              {permissionDenials.map((denial, i) => {
                const described = describeDenial?.(denial);
                const message =
                  described?.message ?? t.toolBlocked(sentenceCase(describeTool(denial.toolName)));
                const runAction = (action: DenialRecoveryAction) => {
                  action.onClick?.();
                  if (action.target && onNavigate) onNavigate(action.target);
                };
                const canShowAction = (action?: DenialRecoveryAction) =>
                  Boolean(action && (action.onClick || (action.target && onNavigate)));
                const showPrimary = canShowAction(described?.primaryAction);
                const showSecondary = canShowAction(described?.secondaryAction);
                const showHandoff = Boolean(
                  described?.allowHandoff && onHandoff && handoffDraft && handoffPhase === null
                );
                return (
                  <div key={i} className={styles.assistantMessage} role="alert">
                    <span className={styles.messageText}>{message}</span>
                    {(showPrimary || showSecondary || showHandoff) && (
                      <div className={styles.confirmActions}>
                        {showPrimary && described?.primaryAction && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => runAction(described.primaryAction!)}
                          >
                            {described.primaryAction.label}
                          </Button>
                        )}
                        {showSecondary && described?.secondaryAction && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => runAction(described.secondaryAction!)}
                          >
                            {described.secondaryAction.label}
                          </Button>
                        )}
                        {showHandoff && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setHandoffPhase("confirm")}
                          >
                            {t.handoffAction}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {error && (
                <div className={styles.assistantMessage} role="alert">
                  <span className={styles.messageText}>{error.message}</span>
                  {isConfirmingElsewhere && (
                    <span id={retryHeldId} className={styles.savingNote}>
                      {t.chatHeldElsewhere}
                    </span>
                  )}
                  <div className={styles.confirmActions}>
                    <button
                      className={styles.confirmButton}
                      onClick={() => {
                        followingRef.current = true;
                        setUnseenAnchorSig(null);
                        focusComposer();
                        void retry();
                      }}
                      disabled={isConfirmingElsewhere}
                      aria-describedby={isConfirmingElsewhere ? retryHeldId : undefined}
                      aria-label={t.tryAgain}
                    >
                      {t.tryAgain}
                    </button>
                  </div>
                </div>
              )}
            </div>
            {jumpPrompt !== "none" && (
              <button
                type="button"
                className={cn(
                  styles.jumpPill,
                  jumpPrompt === "approval" && styles.jumpPillApproval
                )}
                onClick={handleJumpToLatest}
                data-jump-kind={jumpPrompt}
              >
                <span>{jumpPrompt === "approval" ? t.chatJumpApproval : t.chatJumpNewReply}</span>
                <ArrowDown size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          {pendingAction && !pendingAction.fields && (
            <div className={styles.confirmBar} role="alert">
              {(() => {
                const description = describeAction(pendingAction);
                return (
                  <>
                    <div className={styles.confirmLabel}>{description.title}</div>
                    <div className={styles.confirmDetails}>
                      {description.details.map(({ label, value }) => (
                        <span key={label} className={styles.confirmDetail}>
                          <strong>{label}</strong>: {value}
                        </span>
                      ))}
                    </div>
                    {description.impact && (
                      <div
                        className={cn(
                          styles.confirmImpact,
                          description.impact.level === "external" && styles.confirmImpactExternal
                        )}
                        data-impact-level={description.impact.level}
                      >
                        <strong>
                          {description.impact.level === "external"
                            ? t.proposalImpactExternal
                            : t.proposalImpactInternal}
                          :
                        </strong>{" "}
                        {description.impact.label}
                      </div>
                    )}
                  </>
                );
              })()}
              {isConfirmingElsewhere && (
                <span id={barHeldId} className={styles.savingNote}>
                  {t.chatHeldElsewhere}
                </span>
              )}
              <div className={styles.confirmActions}>
                <button
                  className={styles.confirmButton}
                  onClick={() => {
                    followResult();
                    void confirmAction();
                  }}
                  // Confirming now would abort the write or reply in flight.
                  disabled={isStreaming || isConfirmingElsewhere}
                  aria-describedby={isConfirmingElsewhere ? barHeldId : undefined}
                  aria-label={t.confirmAction}
                >
                  {t.confirm}
                </button>
                <button
                  className={styles.cancelButton}
                  onClick={() => {
                    followResult();
                    cancelAction();
                  }}
                  aria-label={t.cancelAction}
                >
                  {t.cancel}
                </button>
              </div>
            </div>
          )}
          {onHandoff && handoffDraft && handoffPhase === null && (
            <div className={styles.contextRow}>
              <button
                type="button"
                className={styles.newChat}
                onClick={() => setHandoffPhase("confirm")}
              >
                {t.handoffAction}
              </button>
            </div>
          )}
          {onHandoff && handoffDraft && handoffPhase !== null && (
            <HandoffCard
              draft={handoffDraft}
              phase={handoffPhase}
              onConfirm={handleHandoffConfirm}
              onCancel={() => setHandoffPhase(null)}
            />
          )}
          {isConfirmingElsewhere && (
            <div id={elsewhereId} className={styles.composerNote}>
              {t.chatSavingElsewhere}
            </div>
          )}
          {contextLabel !== undefined && (
            <div className={styles.contextRow}>
              <ContextChip
                label={contextLabel}
                active={contextOn}
                onActiveChange={(active) => {
                  setRemovedLabel(active ? null : contextLabel);
                  if (!active) onContextRemove?.();
                }}
              />
            </div>
          )}
          {voice.supported && (voice.listening || voice.error) && (
            // Not a status region: the panel has one already, and the pressed button says "listening".
            <div className={styles.composerNote} role={voice.error ? "alert" : undefined}>
              {voice.error === "blocked" ? (
                t.voiceBlocked
              ) : voice.error === "failed" ? (
                t.voiceFailed
              ) : voice.interimTranscript ? (
                <span className={styles.voiceInterim} data-testid="voice-interim-transcript">
                  <span className={styles.voiceInterimLabel}>{t.voiceInterimLabel}</span>{" "}
                  <span className={styles.voiceInterimText}>{voice.interimTranscript}</span>
                </span>
              ) : (
                t.voiceListening
              )}
            </div>
          )}
          <div className={styles.inputBar}>
            <div className={styles.composer} data-sizer={inputValue || t.chatPlaceholder}>
              <textarea
                ref={inputRef}
                className={styles.input}
                aria-label={t.chatInput}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t.chatPlaceholder}
                disabled={handedOff}
                rows={1}
              />
            </div>
            {voice.supported && (
              <button
                type="button"
                className={styles.voiceButton}
                aria-pressed={voice.listening}
                aria-label={voice.listening ? t.voiceStop : t.voiceStart}
                onClick={voice.toggle}
                disabled={handedOff && !voice.listening}
              >
                {voice.listening && (
                  <span
                    className={styles.voicePulse}
                    data-reduced-motion={reduced ? "true" : undefined}
                    aria-hidden="true"
                  />
                )}
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
                  <path
                    d="M6 11a6 6 0 0 0 12 0M12 17v4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            )}
            {isStreaming && hasDraft ? (
              <div className={styles.streamActions}>
                <button
                  type="button"
                  className={styles.sendButton}
                  onClick={handleSteer}
                  disabled={isConfirmingElsewhere || isConfirming || handedOff}
                  aria-label={t.chatSteer}
                >
                  <span>{t.chatSteer}</span>
                </button>
                <button
                  type="button"
                  className={cn(styles.sendButton, styles.stopButton)}
                  onClick={handleSubmit}
                  disabled={isConfirmingElsewhere || handedOff}
                  aria-label={t.chatQueue}
                  title={t.chatQueueHint}
                >
                  <span>{t.chatQueue}</span>
                </button>
                <button
                  type="button"
                  className={cn(styles.sendButton, styles.stopIconButton)}
                  onClick={() => {
                    focusComposer();
                    stop();
                  }}
                  aria-label={t.stop}
                >
                  <Square size={12} fill="currentColor" aria-hidden="true" />
                </button>
              </div>
            ) : isStreaming ? (
              <button
                type="button"
                className={cn(styles.sendButton, styles.stopButton)}
                onClick={() => {
                  focusComposer();
                  stop();
                }}
                aria-label={t.stop}
              >
                <Square size={12} fill="currentColor" aria-hidden="true" />
                <span>{t.stop}</span>
              </button>
            ) : (
              <button
                type="button"
                className={styles.sendButton}
                onClick={handleSubmit}
                disabled={!hasDraft || isConfirmingElsewhere || handedOff}
                aria-describedby={isConfirmingElsewhere ? elsewhereId : undefined}
                aria-label={t.send}
              >
                <ArrowUp size={16} aria-hidden="true" />
                <span>{t.send}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div ref={ref} className={styles.standalone}>
        <div
          className={cn(styles.standaloneHeader, isStreaming && styles.standaloneHeaderActive)}
          data-active={isStreaming ? "true" : undefined}
        >
          <span className={styles.standaloneHeaderIcon}>{resolvedHeaderIcon}</span>
          <div className={styles.standaloneHeaderContent}>
            <span className={styles.standaloneTitle}>{resolvedTitle}</span>
            <div className={styles.standaloneStatus}>{resolvedHeaderStatus}</div>
          </div>
          {resolvedHeaderActions}
        </div>
        {content}
      </div>
    );
  }

  return (
    <Drawer
      ref={ref}
      open={open}
      onClose={onClose}
      title={resolvedTitle}
      icon={resolvedHeaderIcon}
      headerStatus={resolvedHeaderStatus}
      headerActions={resolvedHeaderActions}
      active={isStreaming}
      side="right"
      resize={drawerResize}
      mode={mode}
      onExpand={onExpand}
    >
      {content}
    </Drawer>
  );
});

ChatPanel.displayName = "ChatPanel";
