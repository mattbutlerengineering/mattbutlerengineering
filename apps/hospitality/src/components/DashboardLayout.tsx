import { useState, useCallback, useMemo, useEffect } from "react";
import { useNavigate, useLocation, Navigate, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth, useAccessToken } from "@mbe/auth/react";
import {
  Avatar,
  Banner,
  Breadcrumb,
  ErrorBoundary,
  ChatPanel,
  Kbd,
  Button,
  StatusLED,
  Text,
  VisuallyHidden,
} from "@mattbutlerengineering/rialto";
import type { BreadcrumbItem, ChatAgentState } from "@mattbutlerengineering/rialto";
import { registry } from "@mbe/rialto-catalog";
import {
  HOSPITALITY_DOMAIN_CONTEXT,
  useChatScreenContext,
  useChatSuggestions,
  useChatWelcome,
  useDescribeChatAction,
} from "../constants/copilotContext.js";
import { useChatStorageKey } from "../hooks/useChatStorageKey.js";
import { useChatRemote } from "../hooks/useChatRemote.js";
import { useChatHistoryPanel } from "../hooks/useChatHistory.js";
import { openChatNavigation } from "../constants/chatNavigationPath.js";
import { useDescribeChatDenial } from "../constants/chatDenialAction.js";
import { resolveChatRecordRef } from "../constants/chatRecordRef.js";
import { useDescribeChatTool } from "../constants/chatToolLabel.js";
import { useRefreshingChatStream } from "../hooks/useRefreshingChatStream.js";
import { useChatFeedback } from "../hooks/useChatFeedback.js";
import { useChatUndo } from "../hooks/useChatUndo.js";
import { useChatHandoffPanel } from "../hooks/useChatHandoff.js";
import { useChatLaunchListener, type ChatLaunchRequest } from "../hooks/useChatLaunch.js";
import { FloorPlanProposalProvider, useFloorPlanProposal } from "../hooks/useFloorPlanProposal.js";
import { getSessionLapseCopy } from "../constants/session-lapse-copy.js";
import { useCommandPalette } from "../hooks/use-command-palette.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { useTheme } from "../hooks/use-theme.js";
import { useVenueReadiness } from "../hooks/useVenueReadiness.js";
import { useIsManager } from "../hooks/useIsManager.js";
import { useEventRequestNewCount } from "../hooks/useEventRequests.js";
import {
  buildNavSections,
  sectionLabelForSegment,
  ACCOUNT_SECTION_ID,
  type NavItem,
} from "../nav-sections.js";
import { runNavAction } from "../nav-actions.js";
import type { NavAction } from "../nav-actions.js";
import { VenueProvider, useVenue } from "../contexts/VenueContext.js";
import { ChatHighlightProvider, useSetChatHighlight } from "../contexts/ChatHighlightContext.js";
import { VenueThemeProvider } from "../providers/VenueTheme.js";
import { SSESyncProvider, useSSESync } from "../hooks/useSSESync.js";
import { useArrivalAlerts } from "../hooks/useArrivalAlerts.js";
import { useIsAdmin } from "../hooks/useIsAdmin.js";
import { LoadingPage } from "../pages/LoadingPage.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { ErrorRetryBanner } from "./ErrorRetryBanner.js";
import { BrokenPage } from "./error-page/BrokenPage.js";
import { DashboardSidebar } from "./DashboardSidebar.js";
import { CommandPalette } from "./CommandPalette.js";
import { FeedbackControl } from "./FeedbackControl.js";
import { LocalePicker } from "./LocalePicker/index.js";
import { SignedInUser } from "./SignedInUser.js";
import { SystemHealthBadge } from "./SystemHealthBadge.js";
import { availabilityPath, readExplainAddress } from "./availability/availability-address.js";
import { OnlinePausedPill } from "./availability/OnlinePausedPill.js";
import { OpenHandoffsIndicator } from "./chat/OpenHandoffsBanner.js";
import { ChatScopePopover } from "./chat/ChatScopePopover.js";
import { hospitalityToolSkeleton } from "./chat/chatToolSkeleton.js";
import { PreServiceNudgesIndicator } from "./PreServiceNudges.js";
import { RecordCrumbContext, type RecordCrumb } from "./availability/record-crumb.js";
import { SubnavSlotContext, type SubnavSlot } from "./availability/rail/subnav-slot.js";
import { VenueSwitcher } from "./VenueSwitcher.js";
import { PageIdentityScope } from "../resource-identity/PageIdentityScope.js";
import { resourceForPath } from "../resource-identity/resource-for-path.js";
import { conceptForPath } from "../resource-identity/concept-for-path.js";
import { UtilityIcon } from "../resource-identity/UtilityIcon.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import { chatResourceIcon } from "../resource-identity/chat-resource-icon.js";
import styles from "./DashboardLayout.module.css";

/** Route segment -> catalog key for its breadcrumb / document-title label. */
export const ROUTE_LABEL_KEYS = {
  "": "layout.routes.timeline",
  timeline: "layout.routes.timeline",
  reservations: "layout.routes.reservations",
  guests: "layout.routes.guests",
  host: "layout.routes.host",
  waitlist: "layout.routes.waitlist",
  events: "layout.routes.events",
  briefing: "layout.routes.briefing",
  night: "layout.routes.night",
  "floor-plans": "layout.routes.floorPlan",
  availability: "layout.routes.availability",
  menus: "layout.routes.menus",
  "booking-widget": "layout.routes.bookingWidget",
  onboarding: "layout.routes.onboarding",
  profile: "layout.routes.profile",
  settings: "layout.routes.settings",
  terminology: "layout.routes.terminology",
  help: "layout.routes.help",
  admin: "layout.routes.admin",
  dashboard: "layout.routes.dashboard",
  group: "layout.routes.group",
  activity: "layout.routes.activity",
  // `/setup` and `/setup/hours` only redirect to the Availability hub (#10032).
  setup: "layout.routes.availability",
  chat: "layout.routes.chat",
  // The children of `availability`. A key with a slash names a segment under that parent, where
  // the segment alone does not say what the page is; `*` stands for an id.
  "help/availability": "availabilityHub.guide.title",
  "availability/hours": "availabilityHub.routes.regularHours",
  "availability/schedules": "availabilityV2.routes.schedules",
  "availability/exceptions": "availabilityV2.routes.exceptions",
  "availability/blocks": "availabilityV2.routes.blocks",
  seasonal: "availabilityHub.routes.seasonalHours",
  "seasonal/new": "availabilityHub.routes.seasonalNew",
  "seasonal/compare": "availabilityHub.routes.seasonalCompare",
  "seasonal/*": "availabilityHub.routes.seasonalEdit",
  "availability/floor-plans": "availabilityHub.rail.groups.sit",
  "floor-plans/*": "layout.routes.floorPlan",
  "special-dates": "availabilityHub.routes.specialDates",
  closures: "availabilityHub.closuresPage.title",
  calendar: "availabilityHub.routes.calendar",
  "booking-rules": "availabilityHub.routes.bookingRules",
  history: "availabilityHub.routes.history",
  explain: "availabilityHub.routes.explain",
  "explain/walk": "availabilityHub.routes.explainWalk",
} as const;

/** The label for a route segment: under its parent first, then by itself, then as an id (or not found at the top level). */
function routeLabel(t: TFunction, segment: string, parent?: string): string {
  const keys = ROUTE_LABEL_KEYS as Record<
    string,
    (typeof ROUTE_LABEL_KEYS)[keyof typeof ROUTE_LABEL_KEYS]
  >;
  const key =
    (parent !== undefined ? keys[`${parent}/${segment}`] : undefined) ??
    keys[segment] ??
    (parent !== undefined ? keys[`${parent}/*`] : undefined);
  if (key) return t(key);
  // A top-level segment with no parent cannot be a record id, so it is a path no route matched.
  return parent === undefined ? t("layout.notFound") : t("layout.details");
}

/** The label of the whole page at `segments`: the Availability hub is its sidebar item, Overview. */
function pageLabelFor(t: TFunction, segments: string[]): string {
  if (segments.length === 1 && segments[0] === "availability")
    return t("availabilityHub.rail.overview");
  if (isUnmatchedNonRouteSegment(segments, segments.length - 1)) return t("layout.notFound");
  return routeLabel(t, segments.at(-1) ?? "", segments.at(-2));
}

/** The search-hint key cap; a key name, not translatable text. */
const SEARCH_KEY = "K";

const CHAT_OPEN_STORAGE_KEY = "hospitality-chat-open";
const DOCKED_MEDIA_QUERY = "(min-width: 1024px)";
const IDLE_CHAT_AGENT_STATE: ChatAgentState = {
  status: "idle",
  pendingCount: 0,
  hasUnread: false,
};

function readChatOpenPreference(): boolean {
  try {
    return window.localStorage.getItem(CHAT_OPEN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeChatOpenPreference(open: boolean): boolean {
  try {
    window.localStorage.setItem(CHAT_OPEN_STORAGE_KEY, String(open));
    return true;
  } catch {
    // Storage may be unavailable (e.g. private browsing restrictions).
    return false;
  }
}

function readIsDockedViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia(DOCKED_MEDIA_QUERY).matches;
}

function useIsDockedViewport(): boolean {
  const [isDocked, setIsDocked] = useState(readIsDockedViewport);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DOCKED_MEDIA_QUERY);
    const onChange = () => setIsDocked(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDocked;
}

/** Intermediate path segments with no route of their own (e.g. "/help" only
 * exists as a parent of "/help/availability"), so their crumb must not link
 * anywhere (#12429). */
const NON_ROUTE_CRUMB_SEGMENTS = new Set(["help"]);

/** For each `NON_ROUTE_CRUMB_SEGMENTS` parent, the children that are real declared routes under
 * it (see main.tsx) — currently only "/help/availability". Any other child of that parent matches
 * no route either, so it must read "Page not found" too, not fall through to the generic
 * record-id-style "Details" label (#12429). */
const NON_ROUTE_CRUMB_CHILDREN: Readonly<Record<string, ReadonlySet<string>>> = {
  help: new Set(["availability"]),
};

/** True when `segments[index]` matches no route: either it is a `NON_ROUTE_CRUMB_SEGMENTS` entry
 * with nothing after it (bare "/help"), or it is a child of one that isn't itself a declared
 * route under that parent (e.g. "/help/nope", as opposed to "/help/availability"). Either way the
 * segment must read like every other unmatched URL, not its parent's label or "Details" (#12429). */
function isUnmatchedNonRouteSegment(segments: string[], index: number): boolean {
  const segment = segments[index]!;
  if (index === segments.length - 1 && NON_ROUTE_CRUMB_SEGMENTS.has(segment)) return true;
  const parent = segments[index - 1];
  if (parent !== undefined && NON_ROUTE_CRUMB_SEGMENTS.has(parent)) {
    return !(NON_ROUTE_CRUMB_CHILDREN[parent]?.has(segment) ?? false);
  }
  return false;
}

/** Operational pages that should redirect to the Availability hub when not yet ready */
const OPERATIONAL_ONLY_PATHS = ["/timeline", "/reservations", "/guests"];

/**
 * Inner layout that has access to VenueProvider context.
 * Uses useVenueReadiness to build dynamic nav sections and enforce redirects.
 */
function DashboardLayoutInner() {
  const { t } = useTranslation();
  const sessionCopy = getSessionLapseCopy(t);
  const navigate = useNavigate();
  // The agent offers; staff tap. Nothing here moves the page on its own (#12619).
  const onChatNavigate = useCallback(
    (target: Parameters<typeof openChatNavigation>[0]) => openChatNavigation(target, navigate),
    [navigate]
  );
  const location = useLocation();
  const { signIn, signOut, accessToken, activeNavigator, user } = useAuth();
  const userName = user?.name?.trim() || user?.email;
  const { refreshError } = useAccessToken();
  const { resolvedTheme, setTheme } = useTheme();
  const readiness = useVenueReadiness();
  const isAdmin = useIsAdmin();
  const { selectedVenue, venuesError, refetchVenues } = useVenue();
  // The Events entry (The Big Table inbox) is Manager-only, like its API.
  const isManager = useIsManager();
  const canSeeEvents = isManager || isAdmin;
  const eventsNew = useEventRequestNewCount({
    venueId: selectedVenue?.id,
    enabled: canSeeEvents,
  });
  const newEventCount = eventsNew.data ?? 0;
  const navOptions = useMemo(
    () => (canSeeEvents ? { events: { newCount: newEventCount } } : {}),
    [canSeeEvents, newEventCount]
  );
  const {
    baseContext: chatBaseContext,
    contextLabel: chatContextLabel,
    screenContext: chatScreenContext,
  } = useChatScreenContext();
  const chatSuggestions = useChatSuggestions();
  const chatWelcome = useChatWelcome();
  const setChatHighlight = useSetChatHighlight();
  const describeChatAction = useDescribeChatAction();
  const describeChatDenial = useDescribeChatDenial();
  const describeChatTool = useDescribeChatTool();
  const chatStorageKey = useChatStorageKey();
  const {
    history: chatHistory,
    sessionRevision: chatSessionRevision,
    skipAutoLoad: chatSkipAutoLoad,
  } = useChatHistoryPanel(chatStorageKey);
  const chatRemote = useChatRemote({ skipAutoLoad: chatSkipAutoLoad });
  const chatStream = useRefreshingChatStream();
  const sendChatFeedback = useChatFeedback();
  const onChatUndo = useChatUndo();
  const { handoffDraft: chatHandoffDraft, onHandoff: onChatHandoff } = useChatHandoffPanel();
  useSSESync();
  useArrivalAlerts();

  const isDockedViewport = useIsDockedViewport();
  const [chatOpen, setChatOpen] = useState(() =>
    readIsDockedViewport() ? readChatOpenPreference() : false
  );
  const [chatIncognito, setChatIncognito] = useState(false);
  const [chatMounted, setChatMounted] = useState(() =>
    readIsDockedViewport() ? readChatOpenPreference() : false
  );
  const [chatAgentState, setChatAgentState] = useState<ChatAgentState>(IDLE_CHAT_AGENT_STATE);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const setChatOpenPersisted = useCallback((next: boolean) => {
    setChatOpen(next);
    writeChatOpenPreference(next);
  }, []);
  const handleOpenChatSettings = useCallback(
    (hash: "#chat-autonomy" | "#chat-memory") => {
      setChatOpenPersisted(false);
      navigate(`/settings${hash}`);
    },
    [navigate, setChatOpenPersisted]
  );
  const chatAgentScope = useMemo(
    () => ({
      label: t("chat.scope.label"),
      title: t("chat.scope.label"),
      content: <ChatScopePopover onOpenSettings={handleOpenChatSettings} />,
    }),
    [t, handleOpenChatSettings]
  );

  // Silent-refresh failure banner: dismissal is tracked per error instance so
  // a NEW failure after dismissal surfaces again (render-time derivation, no
  // effect-driven state sync).
  const [dismissedRefreshError, setDismissedRefreshError] = useState<Error | null>(null);
  const showRefreshBanner = refreshError !== null && refreshError !== dismissedRefreshError;

  const path = location.pathname.replace(/^\/hospitality/, "");
  const [chatLaunchEntry, setChatLaunchEntry] = useState<{
    request: ChatLaunchRequest;
    path: string;
    baseContextLabel: string | undefined;
  } | null>(null);
  const handleChatLaunch = useCallback(
    (request: ChatLaunchRequest) => {
      setChatLaunchEntry({ request, path, baseContextLabel: chatContextLabel });
      setChatMounted(true);
      setChatOpenPersisted(true);
    },
    [path, chatContextLabel, setChatOpenPersisted]
  );
  useChatLaunchListener(handleChatLaunch);
  const activeChatLaunch =
    chatLaunchEntry !== null &&
    chatLaunchEntry.path === path &&
    chatLaunchEntry.baseContextLabel === chatContextLabel
      ? chatLaunchEntry.request
      : null;
  const effectiveChatContextLabel = activeChatLaunch?.contextLabel ?? chatContextLabel;
  const effectiveChatScreenContext = useMemo(
    () =>
      activeChatLaunch?.nudge
        ? { ...chatScreenContext, nudge: activeChatLaunch.nudge }
        : chatScreenContext,
    [activeChatLaunch, chatScreenContext]
  );
  const chatDraftSeed = useMemo(
    () =>
      activeChatLaunch ? { id: activeChatLaunch.id, text: activeChatLaunch.prompt } : undefined,
    [activeChatLaunch]
  );

  // Per-route document title (#4973): every dashboard route previously
  // inherited the static "Dashboard - Matt Butler Engineering" title, so tab
  // switching, browser history, and screen-reader page announcements
  // couldn't distinguish one page from another. Reuses the same
  // last-segment -> ROUTE_LABELS lookup as the breadcrumbs below, so the two
  // can't silently diverge.
  const pageSegments = path.replace(/^\//, "").split("/").filter(Boolean);
  const pageLabel = pageLabelFor(t, pageSegments);
  useDocumentTitle(
    t("layout.documentTitle", {
      page: pageLabel,
      venue: selectedVenue?.name ?? t("layout.venueFallback"),
    })
  );

  // Single source of truth for the two render-time-gate branches below —
  // computed once and reused by the instrumentation effect so the two can't
  // silently drift apart.
  const isLoadingGate = readiness.status === "loading";
  const isNoVenueRedirectGate =
    readiness.status === "no-venue" &&
    !path.startsWith("/onboarding") &&
    !path.startsWith("/callback");

  // Readiness-based redirect guard for "setup" and "operational" statuses.
  // "loading" and "no-venue" are handled by the render-time gate below
  // instead of here: an effect runs after commit and paint, so routing those
  // two through an effect would paint the full dashboard chrome for at least
  // one frame before bouncing away (#3889).
  useEffect(() => {
    if (readiness.status === "setup") {
      const isOperationalPage = OPERATIONAL_ONLY_PATHS.some(
        (p) => path === p || path.startsWith(p + "/")
      );
      if (isOperationalPage) {
        // The hub shows the launch steps to a venue whose readiness is `setup`.
        navigate(availabilityPath({ view: "hub" }), { replace: true });
      }
      return;
    }

    if (readiness.status === "operational") {
      // Availability is a standing page for every venue: only the root bounces.
      if (path === "/" || path === "") {
        navigate("/timeline", { replace: true });
      }
    }
  }, [readiness.status, path, navigate]);

  // E2E-only instrumentation: records that the full-chrome branch below is
  // about to render, rather than the loading/no-venue render-time gate
  // (#3918). A plain render-body write here would violate React's render
  // purity (and this repo's lint rule for it), so this reports the fact via
  // an effect instead — mutating `window` directly is only safe from an
  // effect. It stays a same-mount-cycle signal, not a return to
  // effect-driven redirects: no navigate() call was reintroduced, and the
  // gate branches below are unchanged. Mirrors the "test harness reads a
  // window global" pattern of window.__e2eNoRetry in QueryProvider.tsx.
  useEffect(() => {
    if (!isLoadingGate && !isNoVenueRedirectGate) {
      (window as unknown as { __e2eChromePainted?: boolean }).__e2eChromePainted = true;
    }
  }, [isLoadingGate, isNoVenueRedirectGate]);

  // Toggle theme between light and dark
  const toggleTheme = useCallback(() => {
    setTheme(resolvedTheme === "light" ? "dark" : "light");
  }, [resolvedTheme, setTheme]);

  // Stable token getter — passes latest token without recreating on every render
  const getAccessToken = useCallback(() => accessToken, [accessToken]);

  const handleMobileClose = useCallback(() => {
    setIsMobileMenuOpen(false);
  }, []);

  const handleMobileToggle = useCallback(() => {
    setIsMobileMenuOpen((prev) => !prev);
  }, []);

  // The element under the sidebar's Availability item that the Availability rail renders into.
  const [subnavElement, setSubnavElement] = useState<HTMLElement | null>(null);
  const subnav = useMemo<SubnavSlot>(
    () => ({ slot: subnavElement, setSlot: setSubnavElement, onPick: handleMobileClose }),
    [subnavElement, handleMobileClose]
  );

  // The record name a record page gives its last crumb (e.g. "Edit Brunch").
  const [recordLabel, setRecordLabel] = useState<string | null>(null);
  const recordCrumb = useMemo<RecordCrumb>(
    () => ({ label: recordLabel, setLabel: setRecordLabel }),
    [recordLabel]
  );

  // Re-authenticate after a failed silent refresh, preserving the current
  // page (app-relative, so the post-login restore doesn't double-prefix the
  // /hospitality basename) through the OIDC round-trip.
  const handleSignInAgain = useCallback(() => {
    signIn({ returnTo: (path || "/") + location.search + location.hash });
  }, [signIn, path, location.search, location.hash]);

  const toggleChat = useCallback(() => {
    setChatMounted(true);
    setChatOpen((prev) => {
      const next = !prev;
      writeChatOpenPreference(next);
      return next;
    });
  }, []);

  // Global Cmd+J / Ctrl+J chat sidecar toggle (mirrors Cmd+K guardrails).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.repeat && e.key.toLowerCase() === "j") {
        if (path === "/chat") return;
        e.preventDefault();
        toggleChat();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [path, toggleChat]);

  const { setChatOpener } = useFloorPlanProposal();
  useEffect(
    () =>
      setChatOpener(() => {
        setChatMounted(true);
        setChatOpenPersisted(true);
      }),
    [setChatOpener, setChatOpenPersisted]
  );

  // One resolver for every surface (sidebar, command palette) — no sentinel paths to intercept.
  const runAction = useCallback(
    (action: NavAction) => runNavAction(action, { navigate, toggleChat, signOut }),
    [navigate, toggleChat, signOut]
  );

  const sections = useMemo(
    () => buildNavSections(readiness, isAdmin, t, navOptions),
    [readiness, isAdmin, t, navOptions]
  );

  const onChatPage = path === "/chat";

  // The palette also lists what the chrome offers outside the nav list: Sign Out with the account
  // pages, and the chat panel after the chat page (which has no panel of its own).
  const paletteSections = useMemo(() => {
    const chatPanel: NavItem = {
      id: "chat-panel",
      label: t("chat.presence.open"),
      action: { type: "chat" },
    };
    const signOutItem: NavItem = {
      id: "signout",
      label: t("nav.items.signOut"),
      action: { type: "signout" },
    };
    return sections.map((section) => ({
      ...section,
      items: [
        ...section.items.flatMap((item) =>
          item.id === "chat" && !onChatPage ? [item, chatPanel] : [item]
        ),
        ...(section.id === ACCOUNT_SECTION_ID ? [signOutItem] : []),
      ],
    }));
  }, [sections, t, onChatPage]);

  // Command palette state — receives dynamic sections so items stay in sync
  const {
    open: paletteOpen,
    setOpen: setPaletteOpen,
    items: paletteItems,
    groups: paletteGroups,
  } = useCommandPalette({ sections: paletteSections, runAction, toggleTheme, isManager });

  const activePath = location.pathname;
  const pageResource = resourceForPath(location.pathname, location.search);

  // Build breadcrumb items from current route
  const breadcrumbs = useMemo((): BreadcrumbItem[] => {
    const pathname = location.pathname;
    // Strip the basename "/hospitality" if present
    const path = pathname.replace(/^\/hospitality/, "").replace(/^\//, "");
    const segments = path.split("/").filter(Boolean);

    // On the root or the dashboard, "Home" is the sole current-page crumb
    if (segments.length === 0 || (segments.length === 1 && segments[0] === "dashboard")) {
      return [{ label: t("layout.home") }];
    }

    // Always start with a clickable "Home" linking to /dashboard, the canonical Home
    const items: BreadcrumbItem[] = [
      { label: t("layout.home"), onClick: () => navigate("/dashboard") },
    ];

    // The owning sidebar section, as a label (not a link: a section has no page of its own)
    const sectionLabel = sectionLabelForSegment(sections, segments[0]!);
    if (sectionLabel) items.push({ label: sectionLabel });

    const { date, partySize } = readExplainAddress(location);
    const explained = { partySize, ...(date ? { date } : {}) };

    // Build intermediate + final crumbs
    let accumulated = "";
    for (let i = 0; i < segments.length; i++) {
      accumulated += `/${segments[i]}`;
      const isLast = i === segments.length - 1;
      const label =
        (isLast && recordLabel) ||
        (isUnmatchedNonRouteSegment(segments, i)
          ? t("layout.notFound")
          : routeLabel(t, segments[i]!, segments[i - 1]));

      if (isLast || NON_ROUTE_CRUMB_SEGMENTS.has(segments[i]!)) {
        items.push({ label });
      } else {
        // The walk replays one day and party, so its way back returns to them.
        const target =
          accumulated === availabilityPath({ view: "explain" })
            ? availabilityPath({ view: "explain", ...explained })
            : accumulated;
        items.push({ label, onClick: () => navigate(target) });
      }
    }

    // The guide explains the hub, and "/help" has no page of its own, so its way back is the hub.
    if (segments.join("/") === "help/availability") {
      items.splice(-2, 1, {
        label: t("layout.routes.availability"),
        onClick: () => navigate(availabilityPath({ view: "hub" })),
      });
    }

    // The hub is the section and, as its own page, Overview: one crumb per route level.
    if (segments.length === 1 && segments[0] === "availability") {
      const last = items.pop()!;
      items.push({ label: last.label, onClick: () => navigate(availabilityPath({ view: "hub" })) });
      items.push({ label: t("availabilityHub.rail.overview") });
    }

    return items;
  }, [location, navigate, t, recordLabel, sections]);

  // Render-time gate: decide before painting any dashboard chrome, instead of
  // in a post-commit effect (#3889). All hooks above must still run
  // unconditionally on every render for the Rules of Hooks.
  // A failed venues fetch also reads as "no-venue" downstream; show a retry
  // state rather than sending an existing operator into onboarding.
  if (venuesError && !selectedVenue) {
    const { detail, raw } = describeApiError(venuesError);
    return (
      <ErrorRetryBanner
        title={t("layout.venuesNotLoaded")}
        error={detail}
        details={raw}
        onRetry={() => void refetchVenues()}
      />
    );
  }

  if (readiness.loadError) {
    const { detail, raw } = describeApiError(readiness.loadError.error);
    // The sidebar (and its venue switcher) is not mounted here; without this a
    // multi-venue user whose selected venue fails is stuck on Retry (#11245).
    return (
      <>
        <VenueSwitcher onNavigate={navigate} />
        <ErrorRetryBanner
          title={t("layout.floorPlansNotLoaded")}
          error={detail}
          details={raw}
          onRetry={readiness.loadError.retry}
        />
      </>
    );
  }

  if (isLoadingGate) {
    return <LoadingPage />;
  }

  if (isNoVenueRedirectGate) {
    return <Navigate to="/onboarding" replace />;
  }

  return (
    <RecordCrumbContext.Provider value={recordCrumb}>
      <SubnavSlotContext.Provider value={subnav}>
        <div className={styles.root} data-testid="dashboard-layout">
          <a href="#main-content" className={styles.skipLink}>
            {t("shell.skipToContent")}
          </a>

          {/* ── Command palette ── */}
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            items={paletteItems}
            groups={paletteGroups}
            placeholder={t("layout.searchPlaceholder")}
          />

          <div className={styles.body}>
            <div className={styles.sidebarColumn}>
              <DashboardSidebar
                sections={sections}
                activePath={activePath}
                onAction={runAction}
                isMobileOpen={isMobileMenuOpen}
                onMobileClose={handleMobileClose}
                chatAgentState={chatAgentState}
                headerSlot={<VenueSwitcher onNavigate={navigate} />}
                footerSlot={
                  <>
                    <FeedbackControl />
                    <LocalePicker variant="sidebar" />
                    <SignedInUser name={userName} onSignOut={() => void signOut()} />
                  </>
                }
              />
              <Button
                type="button"
                className={styles.commandHint}
                onClick={() => setPaletteOpen(true)}
              >
                {/* No aria-label: the name is the visible "<modifier> K Search" (WCAG 2.5.3). The
                trailing spaces keep the words apart in the name; a trailing space in an
                inline-flex keycap collapses, so nothing shifts visually. */}
                <Text as="span" className={styles.commandHintContent}>
                  <UtilityIcon glyph="search" context="inline" />
                  <Kbd>
                    {navigator.platform?.includes("Mac") ? "\u2318 " : `${t("layout.ctrlKey")} `}
                  </Kbd>
                  <Kbd>{`${SEARCH_KEY} `}</Kbd>
                  <Text>{t("layout.search")}</Text>
                </Text>
              </Button>
            </div>

            <main id="main-content" tabIndex={-1} className={styles.content}>
              {showRefreshBanner && (
                <Banner
                  variant="warning"
                  dismissible
                  onDismiss={() => setDismissedRefreshError(refreshError)}
                  action={
                    <Button
                      variant="secondary"
                      onClick={handleSignInAgain}
                      isLoading={activeNavigator === "signinRedirect"}
                      loadingText={sessionCopy.actionBusy}
                    >
                      {sessionCopy.action}
                    </Button>
                  }
                >
                  {sessionCopy.refreshFailedLead} {sessionCopy.body}
                </Banner>
              )}
              <div className={styles.breadcrumbBar}>
                <Breadcrumb items={breadcrumbs} />
                <SystemHealthBadge />
                <OnlinePausedPill />
                {/* Opens the panel beside the page; the side nav's Chat goes to the full page (#15209). */}
                {!onChatPage && (
                  <Button
                    type="button"
                    className={styles.chatToggle}
                    onClick={toggleChat}
                    aria-expanded={chatOpen}
                  >
                    <Text as="span" className={styles.chatToggleContent}>
                      <ResourceChip resource="chat" size={20} />
                      <Text as="span" className={styles.chatToggleLabel}>
                        {t("chat.presence.open")}
                      </Text>{" "}
                      {(chatAgentState.status === "working" ||
                        chatAgentState.status === "error") && (
                        <Text as="span" className={styles.chatToggleLed}>
                          <StatusLED
                            variant={chatAgentState.status === "error" ? "danger" : "accent"}
                            size="xs"
                            pulse={chatAgentState.status === "working"}
                          />
                        </Text>
                      )}
                      {chatAgentState.pendingCount > 0 && (
                        <>
                          <Text
                            as="span"
                            aria-hidden="true"
                            className={styles.chatToggleBadge}
                            data-testid="chat-toggle-badge"
                          >
                            {chatAgentState.pendingCount}
                          </Text>{" "}
                          <VisuallyHidden>
                            {t("chat.presence.pendingApproval", {
                              count: chatAgentState.pendingCount,
                            })}
                          </VisuallyHidden>
                        </>
                      )}
                      {chatAgentState.status === "idle" &&
                        chatAgentState.pendingCount === 0 &&
                        chatAgentState.hasUnread && (
                          <Text as="span" className={styles.chatToggleLed}>
                            <StatusLED variant="accent" size="xs" />
                          </Text>
                        )}
                    </Text>
                  </Button>
                )}
                {userName && (
                  <Button
                    className={styles.mobileSidebarToggle}
                    onClick={handleMobileToggle}
                    aria-expanded={isMobileMenuOpen}
                    type="button"
                  >
                    <Avatar name={userName} alt="" size="sm" title="" />{" "}
                    <VisuallyHidden>{t("layout.signedInAs", { name: userName })}</VisuallyHidden>
                  </Button>
                )}
                {/* In the bar rather than floating, so it never sits over the page (visible < 768px). */}
                <Button
                  className={styles.mobileSidebarToggle}
                  onClick={handleMobileToggle}
                  aria-label={isMobileMenuOpen ? t("layout.closeSidebar") : t("layout.openSidebar")}
                  aria-expanded={isMobileMenuOpen}
                  type="button"
                >
                  <UtilityIcon glyph="menu" />
                </Button>
              </div>
              <OpenHandoffsIndicator />
              {selectedVenue && <PreServiceNudgesIndicator venueId={selectedVenue.id} />}
              <ErrorBoundary fallback={<BrokenPage />}>
                <PageIdentityScope
                  resource={pageResource}
                  concept={pageResource ? null : conceptForPath(location.pathname)}
                >
                  <Outlet />
                </PageIdentityScope>
              </ErrorBoundary>
            </main>

            {chatMounted && !onChatPage && (
              <div
                data-chat-wrapper=""
                className={isDockedViewport && chatOpen ? styles.dockedChatWrapper : undefined}
                style={
                  isDockedViewport && chatOpen ? undefined : { zIndex: "var(--rialto-z-overlay)" }
                }
              >
                <ChatPanel
                  key={`${chatIncognito ? `${chatStorageKey}:incognito` : chatStorageKey}:${chatSessionRevision}`}
                  storageKey={chatStorageKey}
                  drawerResize={{
                    storageKey: "hospitality-chat-width",
                    label: t("layout.resizeChat"),
                  }}
                  mode={isDockedViewport ? "docked" : "modal"}
                  onExpand={() => {
                    setChatOpenPersisted(false);
                    navigate("/chat");
                  }}
                  onAgentStateChange={setChatAgentState}
                  draftSeed={chatDraftSeed}
                  remote={chatRemote}
                  open={chatOpen}
                  onClose={() => setChatOpenPersisted(false)}
                  api="/api/gen/agent"
                  stream={chatStream}
                  domainContext={HOSPITALITY_DOMAIN_CONTEXT}
                  getAccessToken={getAccessToken}
                  registry={registry}
                  requestContext={chatBaseContext}
                  contextLabel={effectiveChatContextLabel}
                  screenContext={effectiveChatScreenContext}
                  suggestions={chatSuggestions}
                  describeAction={describeChatAction}
                  describeDenial={describeChatDenial}
                  describeTool={describeChatTool}
                  toolSkeleton={hospitalityToolSkeleton}
                  onHighlightRecord={setChatHighlight}
                  resolveRecordRef={resolveChatRecordRef}
                  onFeedback={sendChatFeedback}
                  onUndo={onChatUndo}
                  resourceIcon={chatResourceIcon}
                  headerIcon={<ResourceChip resource="chat" size={24} />}
                  headerTitle={t("chat.title")}
                  welcome={chatWelcome}
                  history={chatHistory}
                  agentScope={chatAgentScope}
                  onNavigate={onChatNavigate}
                  voiceInput
                  handoffDraft={chatHandoffDraft}
                  onHandoff={onChatHandoff}
                  incognito={chatIncognito}
                  onIncognitoChange={setChatIncognito}
                  onManageMemory={() => {
                    setChatOpenPersisted(false);
                    navigate("/settings#chat-memory");
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </SubnavSlotContext.Provider>
    </RecordCrumbContext.Provider>
  );
}

/**
 * Outer shell: wraps VenueProvider + SSESyncProvider around DashboardLayoutInner.
 * SSESyncProvider must be inside VenueProvider because useSSESync calls useVenue.
 */
export function DashboardLayout() {
  return (
    <VenueProvider>
      <SSESyncProvider>
        <VenueThemeProvider>
          <FloorPlanProposalProvider>
            <ChatHighlightProvider>
              <DashboardLayoutInner />
            </ChatHighlightProvider>
          </FloorPlanProposalProvider>
        </VenueThemeProvider>
      </SSESyncProvider>
    </VenueProvider>
  );
}
