import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  useCallback,
  type HTMLAttributes,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useDismiss } from "../../hooks/useDismiss";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { ThemeToggle } from "../ThemeToggle/ThemeToggle";
import { cn } from "../../utils/class-composer";
import styles from "./GlobalNav.module.css";

/** Navigation item definition. */
interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly app: "marketing" | "hospitality" | "rialto" | "gen";
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: "Home", href: "/", app: "marketing" },
  { label: "Hospitality", href: "/hospitality", app: "hospitality" },
  { label: "Design System", href: "/rialto", app: "rialto" },
  { label: "Gen Playground", href: "/gen/", app: "gen" },
];

/** A dropdown of same-site links that sits after the app links (a group in the mobile menu). */
interface GlobalNavMenu {
  /** Trigger text and mobile group name. */
  readonly label: string;
  readonly items: readonly { label: string; href: string; current?: boolean }[];
}

/**
 * Cross-app navigation bar for mattbutlerengineering.com.
 *
 * Uses full `<a href>` tags (not React Router `<Link>`) because
 * navigation between apps requires full page loads — each app is
 * served by a separate Cloudflare Worker.
 *
 * @example
 * <GlobalNav currentApp="marketing" theme="dark" onThemeToggle={() => {}} />
 * @keyboard Enter / Space - Opens a dropdown or the mobile menu
 * @keyboard ArrowDown / ArrowUp - Moves through an open dropdown's links, wrapping
 * @keyboard Escape - Closes the open dropdown or mobile menu
 * @keyboard focus - Escape returns it to the button that opened the menu
 */
export interface GlobalNavProps extends Pick<
  HTMLAttributes<HTMLElement>,
  "id" | "aria-label" | "className" | "style"
> {
  /**
   * Which app is currently active — drives the active link indicator.
   */
  currentApp: "marketing" | "hospitality" | "rialto" | "gen";
  /**
   * Path within the current app. Home is the marketing index, so when this is
   * set Home is current only for `"/"`. Omit it and `currentApp="marketing"`
   * keeps marking Home current.
   */
  currentPath?: string;
  /** Current resolved theme for the theme toggle icon. */
  theme?: "light" | "dark";
  /** Called when the user clicks the theme toggle. */
  onThemeToggle?: () => void;
  /** Link labels per app, for consumers that localize them. Omitted apps keep the English defaults. */
  labels?: Partial<Record<NavItem["app"], string>>;
  /** Optional dropdown after the app links. The trigger is marked current when any item is. */
  menu?: GlobalNavMenu;
  /**
   * Mobile menu open state. Omit it and GlobalNav owns the menu.
   * Pass it with `onMobileMenuOpenChange` so a page can close this menu
   * when another overlay opens.
   */
  mobileMenuOpen?: boolean;
  /** Called with the next open state when the hamburger or Escape toggles the menu. */
  onMobileMenuOpenChange?: (open: boolean) => void;
}

/** Product name, not translatable text. */
const BRAND_NAME = "MBE";

export const GlobalNav = forwardRef<HTMLElement, GlobalNavProps>(
  (
    {
      currentApp,
      currentPath,
      theme,
      onThemeToggle,
      labels,
      menu,
      mobileMenuOpen,
      onMobileMenuOpenChange,
      className,
      ...props
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const [uncontrolledMenuOpen, setUncontrolledMenuOpen] = useState(false);
    const menuOpen = mobileMenuOpen ?? uncontrolledMenuOpen;
    const mobileMenuId = useId();

    const setMenuOpen = useCallback(
      (open: boolean) => {
        if (mobileMenuOpen === undefined) setUncontrolledMenuOpen(open);
        onMobileMenuOpenChange?.(open);
      },
      [mobileMenuOpen, onMobileMenuOpenChange]
    );

    const handleToggle = useCallback(() => {
      setMenuOpen(!menuOpen);
    }, [menuOpen, setMenuOpen]);

    const hamburgerRef = useRef<HTMLButtonElement>(null);

    // Escape from anywhere in the open menu closes it and hands focus back to the toggle.
    const tabbedRef = useRef(false);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === "Tab") tabbedRef.current = true;
        if (e.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          hamburgerRef.current?.focus();
        }
      },
      [menuOpen, setMenuOpen]
    );

    // Keyboard focus that leaves the nav must not land under the still-open sticky header.
    // Pointer taps are left alone: closing on mousedown shifts the layout and the tap misses.
    const handleNavBlur = useCallback(
      (e: FocusEvent<HTMLElement>) => {
        const viaTab = tabbedRef.current;
        tabbedRef.current = false;
        if (menuOpen && viaTab && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
          setMenuOpen(false);
        }
      },
      [menuOpen, setMenuOpen]
    );

    const [dropdownOpen, setDropdownOpen] = useState(false);
    const dropdownId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const dropdownRef = useRef<HTMLUListElement>(null);
    const dropdownWrapRef = useRef<HTMLDivElement>(null);
    const mobileGroupLabelId = useId();
    const menuCurrent = menu?.items.some((item) => item.current) ?? false;

    const closeDropdown = useCallback(() => setDropdownOpen(false), []);
    // Safari does not focus a clicked <button>, so blur alone misses outside clicks.
    useDismiss(dropdownWrapRef, closeDropdown, { enabled: dropdownOpen });

    const handleDropdownKeyDown = useCallback((e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDropdownOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const links = Array.from(dropdownRef.current?.querySelectorAll<HTMLAnchorElement>("a") ?? []);
      if (links.length === 0) return;
      e.preventDefault();
      const at = links.indexOf(document.activeElement as HTMLAnchorElement);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = at === -1 ? (step === 1 ? 0 : links.length - 1) : at + step;
      links[(next + links.length) % links.length]?.focus();
    }, []);

    const handleDropdownBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setDropdownOpen(false);
    }, []);

    // Full <a href> loads can freeze this document in the back-forward cache
    // with the menu still open. Close on pagehide so the frozen page is shut
    // when that update commits in time, and again on a persisted pageshow —
    // the signal that the browser restored the frozen document — so Back
    // never leaves the panel up. The button name and aria-expanded are the
    // same state as the panel, so they stay in sync when it closes.
    useEffect(() => {
      if (!menuOpen && !dropdownOpen) return;

      const closeOverlays = () => {
        if (menuOpen) setMenuOpen(false);
        if (dropdownOpen) setDropdownOpen(false);
      };

      const onPageHide = () => {
        closeOverlays();
      };

      const onPageShow = (event: PageTransitionEvent) => {
        if (event.persisted) closeOverlays();
      };

      // A move within the document (Back, or the microfrontend shell) loads nothing.
      window.addEventListener("popstate", closeOverlays);
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("pageshow", onPageShow);
      return () => {
        window.removeEventListener("popstate", closeOverlays);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow);
      };
    }, [menuOpen, dropdownOpen, setMenuOpen]);

    const classes = cn(styles.globalNav, className);
    const items = NAV_ITEMS.map((item) => ({ ...item, label: labels?.[item.app] ?? item.label }));
    // Home stands for the marketing index only. Engineering pages and the 404
    // live in the same app, and must not light Home up beside them.
    const homeIsCurrent = currentPath === undefined || currentPath === "/";
    const isCurrent = (app: NavItem["app"]) =>
      currentApp === app && (app !== "marketing" || homeIsCurrent);

    return (
      // Handlers only observe Escape and focus leaving events bubbling from the links inside.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
      <nav
        ref={ref}
        className={classes}
        aria-label={messages.globalNavigation}
        onKeyDown={handleKeyDown}
        onBlur={handleNavBlur}
        {...props}
      >
        <div className={styles.inner}>
          {/* ── Brand ──────────────────────────────── */}
          <a href="/" className={styles.brand}>
            {BRAND_NAME}
          </a>

          {/* ── Desktop links ─────────────────────── */}
          <ul className={styles.desktopLinks}>
            {items.map((item) => (
              <li key={item.app}>
                <a
                  href={item.href}
                  className={cn(styles.link, isCurrent(item.app) && styles.active)}
                  aria-current={isCurrent(item.app) ? "page" : undefined}
                >
                  {item.label}
                </a>
              </li>
            ))}
            {menu && (
              <li>
                <div
                  ref={dropdownWrapRef}
                  role="presentation"
                  className={styles.dropdown}
                  onKeyDown={handleDropdownKeyDown}
                  onBlur={handleDropdownBlur}
                >
                  <button
                    ref={triggerRef}
                    type="button"
                    className={cn(styles.link, styles.trigger, menuCurrent && styles.active)}
                    aria-expanded={dropdownOpen}
                    aria-controls={dropdownId}
                    aria-current={menuCurrent ? "true" : undefined}
                    onClick={() => setDropdownOpen((prev) => !prev)}
                  >
                    {menu.label}
                  </button>
                  {dropdownOpen && (
                    <ul id={dropdownId} ref={dropdownRef} className={styles.dropdownList}>
                      {menu.items.map((item) => (
                        <li key={item.href}>
                          <a
                            href={item.href}
                            className={cn(styles.dropdownLink, item.current && styles.active)}
                            aria-current={item.current ? "page" : undefined}
                          >
                            {item.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            )}
          </ul>

          {/* ── Actions (theme toggle) ────────────── */}
          <div className={styles.actions}>
            {theme && onThemeToggle && <ThemeToggle theme={theme} onToggle={onThemeToggle} />}

            {/* ── Mobile hamburger ──────────────────── */}
            <button
              ref={hamburgerRef}
              type="button"
              className={styles.hamburger}
              onClick={handleToggle}
              aria-expanded={menuOpen}
              aria-controls={mobileMenuId}
              aria-label={menuOpen ? messages.closeMenu : messages.openMenu}
            >
              <span className={cn(styles.hamburgerBar, menuOpen && styles.open)} />
            </button>
          </div>
        </div>

        {/* ── Mobile menu ─────────────────────────── */}
        {menuOpen && (
          <ul id={mobileMenuId} className={styles.mobileMenu}>
            {items.map((item) => (
              <li key={item.app}>
                <a
                  href={item.href}
                  className={cn(styles.mobileLink, isCurrent(item.app) && styles.active)}
                  aria-current={isCurrent(item.app) ? "page" : undefined}
                >
                  {item.label}
                </a>
              </li>
            ))}
            {menu && (
              <li>
                <div role="group" aria-labelledby={mobileGroupLabelId}>
                  <span id={mobileGroupLabelId} className={styles.mobileGroupLabel}>
                    {menu.label}
                  </span>
                  <ul className={styles.mobileGroup}>
                    {menu.items.map((item) => (
                      <li key={item.href}>
                        <a
                          href={item.href}
                          className={cn(styles.mobileLink, item.current && styles.active)}
                          aria-current={item.current ? "page" : undefined}
                        >
                          {item.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            )}
          </ul>
        )}
      </nav>
    );
  }
);

GlobalNav.displayName = "GlobalNav";
