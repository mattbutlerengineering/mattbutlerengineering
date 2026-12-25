import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Heading, StatusLED, type ChatAgentState } from "@mattbutlerengineering/rialto";
import type { NavSection, NavItem } from "../nav-sections.js";
import { useSubnavSlot } from "./availability/rail/subnav-slot.js";
import type { NavAction } from "../nav-actions.js";
import styles from "./DashboardSidebar.module.css";
import { NavMark } from "../resource-identity/nav-mark.js";
import { UtilityIcon } from "../resource-identity/UtilityIcon.js";

/* ── Constants ───────────────────────────────── */

const STORAGE_KEY = "hospitality-sidebar-collapsed";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The element the Availability rail portals into. Its own component, so the slot's ref callback is
 * the only thing here that touches the context, and `DashboardSidebar` can read it as a value.
 */
function SubnavPanel() {
  const subnav = useSubnavSlot();
  return <div ref={subnav?.setSlot} className={styles.drillPanel} />;
}

/** The short status text after a label, e.g. the pre-launch progress count. */
function NavBadge({ badge }: { badge: string | undefined }) {
  if (badge === undefined) return null;
  return (
    <>
      {" "}
      <span className={styles.navBadge}>{badge}</span>
    </>
  );
}

/* ── Helpers ──────────────────────────────────── */

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed as string[]);
      }
    }
  } catch {
    // Ignore corrupted data
  }
  return new Set();
}

function saveCollapsed(collapsed: Set<string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(collapsed)));
  } catch {
    // Ignore storage quota errors
  }
}

/** Collapse state is keyed by the locale-independent id, not the translated label. */
function sectionKeyOf(section: NavSection, index: number): string {
  return section.id ?? section.label ?? `section-${String(index)}`;
}

/** Utility groups (Account, Admin) sit after venue work; order is otherwise as built. */
function orderSections(sections: readonly NavSection[]): readonly NavSection[] {
  return [
    ...sections.filter((section) => section.placement !== "end"),
    ...sections.filter((section) => section.placement === "end"),
  ];
}

/* ── Props ───────────────────────────────────── */

export interface DashboardSidebarProps {
  sections: readonly NavSection[];
  activePath: string;
  onAction: (action: NavAction) => void;
  /** Whether the mobile drawer is open (only affects screens < 768px) */
  isMobileOpen?: boolean;
  /** Called when the mobile drawer should close */
  onMobileClose?: () => void;
  /** Optional slot rendered above all nav sections (e.g. VenueSwitcher) */
  headerSlot?: ReactNode;
  /** Optional slot pinned below all nav sections (e.g. the locale picker) */
  footerSlot?: ReactNode;
  /** Optional live background chat agent status shown on the `chat` nav item. */
  chatAgentState?: ChatAgentState;
}

/* ── Component ───────────────────────────────── */

/** The item whose page the Availability rail replaces the sidebar with, in both readiness states. */
const SUBNAV_HOSTS = ["availability"] as const;

export function DashboardSidebar({
  sections,
  activePath,
  onAction,
  isMobileOpen = false,
  onMobileClose,
  headerSlot,
  footerSlot,
  chatAgentState,
}: DashboardSidebarProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
  // On an Availability page the sidebar becomes the Availability rail's panel (#9944, #10645).
  // `mainMenuAt` is the path where the user asked for the full nav instead; moving to any other
  // path forgets it, so a new page drills back in.
  const subnav = useSubnavSlot();
  const [mainMenuAt, setMainMenuAt] = useState<string | null>(null);
  if (mainMenuAt !== null && mainMenuAt !== activePath) setMainMenuAt(null);
  const focusAfterSwitchRef = useRef<"host" | "back" | null>(null);
  const itemIds = sections.flatMap((section) => section.items.map((item) => item.id));
  const subnavHost = SUBNAV_HOSTS.find((id) => itemIds.includes(id)) ?? null;
  // Under the host the rail's node is the page, so the host only holds it.
  const currentFor = (item: NavItem, active: boolean): "page" | "true" | undefined =>
    !active ? undefined : subnav && item.id === subnavHost ? "true" : "page";
  const sidebarRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Persist collapsed state
  useEffect(() => {
    saveCollapsed(collapsed);
  }, [collapsed]);

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!isMobileOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onMobileClose?.();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isMobileOpen, onMobileClose]);

  // Mobile drawer focus: move focus in on open, keep Tab inside the panel, and return focus to
  // whatever opened it on close.
  useEffect(() => {
    if (!isMobileOpen) return undefined;
    const panel = sidebarRef.current;
    if (!panel) return undefined;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openerRef.current = opener;
    const focusable = (): HTMLElement[] =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    focusable()[0]?.focus();
    const onTab = (event: KeyboardEvent): void => {
      if (event.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const current = document.activeElement;
      if (!panel.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onTab);
    return () => {
      document.removeEventListener("keydown", onTab);
      if (opener?.isConnected) opener.focus();
    };
  }, [isMobileOpen]);

  // Prevent body scroll when mobile drawer is open
  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = "hidden";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isMobileOpen]);

  const toggleSection = useCallback((label: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(label)) {
        next.delete(label);
      } else {
        next.add(label);
      }
      return next;
    });
  }, []);

  const handleItemClick = useCallback(
    (action: NavAction) => {
      // What the action opens returns focus to whatever holds it now, and the drawer's items
      // are about to be hidden.
      if (isMobileOpen) openerRef.current?.focus();
      onAction(action);
      onMobileClose?.();
    },
    [isMobileOpen, onAction, onMobileClose]
  );

  // The longest item path that holds the active path: when one item's path holds another's, only
  // the more specific item is current.
  const activeItemPath = useMemo(
    () =>
      sections
        .flatMap((section) => section.items)
        .flatMap((item) => (item.action.type === "route" ? [item.action.path] : []))
        .filter((path) => activePath === path || activePath.startsWith(path + "/"))
        .reduce<string | null>(
          (best, path) => (best && best.length >= path.length ? best : path),
          null
        ),
    [sections, activePath]
  );
  const isItemActive = useCallback(
    (item: NavItem): boolean => item.action.type === "route" && item.action.path === activeItemPath,
    [activeItemPath]
  );

  // A group holding the open page is never hidden when the page changes (or on first render,
  // whatever was saved). Derived during render, as the other path guard above: no effect.
  // Collapsing it again on the same page is still allowed.
  const [seenPath, setSeenPath] = useState<string | null>(null);
  if (seenPath !== activePath) {
    setSeenPath(activePath);
    const activeKey = sections
      .map((section, index) => ({ section, key: sectionKeyOf(section, index) }))
      .find(({ section }) => section.items.some(isItemActive))?.key;
    if (activeKey !== undefined && collapsed.has(activeKey)) {
      setCollapsed((prev) => new Set([...prev].filter((key) => key !== activeKey)));
    }
  }

  const hostItem = sections
    .flatMap((section) => section.items)
    .find((item) => item.id === subnavHost);
  const drilledIn =
    subnav !== null && hostItem !== undefined && isItemActive(hostItem) && mainMenuAt === null;

  // Move focus to the control that switches back, as the one just pressed is gone. A collapsed
  // section hides the host item, so focus falls back to the sidebar's first control.
  useEffect(() => {
    const target = focusAfterSwitchRef.current;
    const panel = sidebarRef.current;
    if (!target || !panel) return;
    focusAfterSwitchRef.current = null;
    const selector = target === "host" ? "[data-nav-host]" : "[data-nav-back]";
    (
      panel.querySelector<HTMLElement>(selector) ??
      panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
    )?.focus();
  }, [drilledIn]);

  const showMainMenu = () => {
    focusAfterSwitchRef.current = "host";
    setMainMenuAt(activePath);
  };

  // The host item, pressed while its own page is open (full nav shown by "Main menu"), only opens
  // its panel: no route change, so the open page and any unsaved edit on it stay, and the drawer
  // stays open.
  const handleHostClick = (item: NavItem) => {
    if (mainMenuAt === null || !isItemActive(item)) {
      handleItemClick(item.action);
      return;
    }
    focusAfterSwitchRef.current = "back";
    setMainMenuAt(null);
  };

  const renderNavItem = (item: NavItem) => {
    const active = isItemActive(item);
    const isHost = subnav !== null && item.id === subnavHost;
    const isChat = item.id === "chat" && chatAgentState !== undefined;
    const showChatLed =
      isChat && (chatAgentState.status === "working" || chatAgentState.status === "error");
    const showChatPending = isChat && chatAgentState.pendingCount > 0;
    const showChatUnread = isChat && !showChatLed && !showChatPending && chatAgentState.hasUnread;
    return (
      <li key={item.id} className={styles.navItem}>
        <button
          className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
          onClick={() => (isHost ? handleHostClick(item) : handleItemClick(item.action))}
          aria-current={currentFor(item, active)}
          data-nav-host={isHost ? "" : undefined}
          type="button"
        >
          <NavMark navId={item.id} resource={item.resource} />
          <span className={styles.navText}>
            {item.label}
            <NavBadge badge={item.badge} />
          </span>
          {(showChatLed || showChatPending || showChatUnread) && (
            <span className={styles.navPresence} data-testid="chat-nav-presence">
              {showChatLed && (
                <StatusLED
                  variant={chatAgentState.status === "error" ? "danger" : "accent"}
                  size="xs"
                  pulse={chatAgentState.status === "working"}
                  label={
                    chatAgentState.status === "error"
                      ? t("chat.presence.error")
                      : t("chat.presence.working")
                  }
                />
              )}
              {showChatUnread && (
                <StatusLED variant="accent" size="xs" label={t("chat.presence.unread")} />
              )}
              {showChatPending && (
                <span
                  className={styles.navPendingBadge}
                  data-testid="chat-pending-badge"
                  aria-label={t("chat.presence.pendingApproval", {
                    count: chatAgentState.pendingCount,
                  })}
                >
                  {chatAgentState.pendingCount}
                </span>
              )}
            </span>
          )}
        </button>
      </li>
    );
  };

  const rootClassName = `${styles.root} ${isMobileOpen ? styles.mobileOpen : ""}`;

  return (
    <>
      {/* ── Mobile backdrop ────────────────── */}
      {isMobileOpen && (
        <div className={styles.backdrop} onClick={onMobileClose} aria-hidden="true" />
      )}

      <nav ref={sidebarRef} className={rootClassName} aria-label={t("nav.label")}>
        {headerSlot}
        {drilledIn && hostItem ? (
          <div data-sidebar-scroll="rail" className={styles.sections}>
            <button
              className={styles.backButton}
              onClick={showMainMenu}
              data-nav-back=""
              type="button"
            >
              <UtilityIcon glyph="back" context="disclosure" />
              {t("nav.backToMain")}
            </button>
            <Heading level={2} size={6} className={styles.drillTitle}>
              <NavMark navId={hostItem.id} resource={hostItem.resource} />
              {hostItem.label}
              <NavBadge badge={hostItem.badge} />
            </Heading>
            <SubnavPanel />
          </div>
        ) : (
          <div data-sidebar-scroll="menu" className={styles.sections}>
            {orderSections(sections).map((section, orderedIndex, ordered) => {
              const sectionKey = sectionKeyOf(section, sections.indexOf(section));
              const isEnd = section.placement === "end";
              // Only the first end-placed group takes the free space above it.
              const placementProps = isEnd
                ? {
                    "data-placement": "end",
                    className: `${styles.section} ${
                      ordered[orderedIndex - 1]?.placement !== "end" ? styles.sectionEnd : ""
                    }`,
                  }
                : { className: styles.section };

              // Unlabelled sections render flat (no collapsible header)
              if (!section.label) {
                return (
                  <div key={sectionKey} {...placementProps}>
                    <ul className={styles.sectionItemsFlat}>{section.items.map(renderNavItem)}</ul>
                  </div>
                );
              }

              // Named sections are collapsible
              const isExpanded = !collapsed.has(sectionKey);
              const listId = `nav-section-${sectionKey.replace(/\W+/g, "-")}`;

              return (
                <div key={sectionKey} {...placementProps}>
                  <button
                    className={styles.sectionHeader}
                    onClick={() => toggleSection(sectionKey)}
                    aria-expanded={isExpanded}
                    aria-controls={isExpanded ? listId : undefined}
                    type="button"
                  >
                    <span
                      className={`${styles.chevron} ${isExpanded ? styles.chevronExpanded : ""}`}
                    >
                      <UtilityIcon glyph="chevron" context="disclosure" />
                    </span>
                    <span className={styles.sectionLabel}>{section.label}</span>
                  </button>

                  {isExpanded && (
                    <ul id={listId} className={styles.sectionItems}>
                      {section.items.map(renderNavItem)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {footerSlot && <div className={styles.footer}>{footerSlot}</div>}
      </nav>
    </>
  );
}

DashboardSidebar.displayName = "DashboardSidebar";
