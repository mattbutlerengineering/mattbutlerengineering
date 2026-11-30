import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Heading } from "@mattbutlerengineering/rialto";
import type { NavSection, NavItem } from "../nav-sections.js";
import { useSubnavSlot } from "./availability/rail/subnav-slot.js";
import type { NavAction } from "../nav-actions.js";
import styles from "./DashboardSidebar.module.css";

/* ── Constants ───────────────────────────────── */

const STORAGE_KEY = "hospitality-sidebar-collapsed";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/* ── Inline SVG icon ─────────────────────────── */

function ChevronIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

/**
 * The element the Availability rail portals into. Its own component, so the slot's ref callback is
 * the only thing here that touches the context, and `DashboardSidebar` can read it as a value.
 */
function SubnavPanel() {
  const subnav = useSubnavSlot();
  return <div ref={subnav?.setSlot} className={styles.drillPanel} />;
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
      onAction(action);
      onMobileClose?.();
    },
    [onAction, onMobileClose]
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

  // The host item, pressed on its own page in the full nav, opens its panel and keeps the drawer.
  const handleHostClick = (item: NavItem) => {
    if (mainMenuAt === null) {
      handleItemClick(item.action);
      return;
    }
    focusAfterSwitchRef.current = "back";
    setMainMenuAt(null);
    onAction(item.action);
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
          <div className={styles.sections}>
            <button
              className={styles.backButton}
              onClick={showMainMenu}
              data-nav-back=""
              type="button"
            >
              <BackIcon />
              {t("nav.backToMain")}
            </button>
            <Heading level={2} size={6} className={styles.drillTitle}>
              {hostItem.label}
            </Heading>
            <SubnavPanel />
          </div>
        ) : (
          <div className={styles.sections}>
            {sections.map((section, sectionIndex) => {
              // Collapse state is keyed by the locale-independent id, not the translated label.
              const sectionKey = section.id ?? section.label ?? `section-${String(sectionIndex)}`;

              // Unlabelled sections render flat (no collapsible header)
              if (!section.label) {
                return (
                  <div key={sectionKey} className={styles.section}>
                    <ul className={styles.sectionItemsFlat}>
                      {section.items.map((item) => {
                        const active = isItemActive(item);
                        return (
                          <li key={item.id} className={styles.navItem}>
                            <button
                              className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
                              onClick={() =>
                                subnav && item.id === subnavHost
                                  ? handleHostClick(item)
                                  : handleItemClick(item.action)
                              }
                              aria-current={currentFor(item, active)}
                              data-nav-host={subnav && item.id === subnavHost ? "" : undefined}
                              type="button"
                            >
                              {item.label}
                              {item.badge !== undefined && (
                                <>
                                  {" "}
                                  <span className={styles.navBadge}>{item.badge}</span>
                                </>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              }

              // Named sections are collapsible
              const isExpanded = !collapsed.has(sectionKey);

              return (
                <div key={sectionKey} className={styles.section}>
                  <button
                    className={styles.sectionHeader}
                    onClick={() => toggleSection(sectionKey)}
                    aria-expanded={isExpanded}
                    type="button"
                  >
                    <span
                      className={`${styles.chevron} ${isExpanded ? styles.chevronExpanded : ""}`}
                    >
                      <ChevronIcon />
                    </span>
                    <span className={styles.sectionLabel}>{section.label}</span>
                  </button>

                  {isExpanded && (
                    <ul className={styles.sectionItems}>
                      {section.items.map((item) => {
                        const active = isItemActive(item);
                        return (
                          <li key={item.id} className={styles.navItem}>
                            <button
                              className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
                              onClick={() =>
                                subnav && item.id === subnavHost
                                  ? handleHostClick(item)
                                  : handleItemClick(item.action)
                              }
                              aria-current={currentFor(item, active)}
                              data-nav-host={subnav && item.id === subnavHost ? "" : undefined}
                              type="button"
                            >
                              {item.label}
                              {item.badge !== undefined && (
                                <>
                                  {" "}
                                  <span className={styles.navBadge}>{item.badge}</span>
                                </>
                              )}
                            </button>
                          </li>
                        );
                      })}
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
