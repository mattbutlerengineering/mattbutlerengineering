import type { MouseEvent as ReactMouseEvent } from "react";
import { useEffect, useCallback, useMemo, useRef } from "react";
import { Kbd, Shortcut } from "@mattbutlerengineering/rialto";
import { SHORTCUTS, SHORTCUT_SECTIONS, displayKeys } from "../lib/shortcuts.js";
import styles from "./KeyboardShortcuts.module.css";

export interface KeyboardShortcutsProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Modal overlay displaying all keyboard shortcuts grouped by category.
 * Close via Escape, backdrop click, or the close button.
 */
export function KeyboardShortcuts({ open, onClose }: KeyboardShortcutsProps) {
  if (!open) return null;
  return <KeyboardShortcutsDialog onClose={onClose} />;
}

function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const sections = useMemo(
    () =>
      SHORTCUT_SECTIONS.map((title) => ({
        title,
        items: SHORTCUTS.filter((s) => s.section === title).map((s) => ({
          label: s.label,
          keys: displayKeys(s),
        })),
      })),
    []
  );

  // Move focus into the dialog on open and restore prior focus on close.
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => {
      if (previousFocus && previousFocus.isConnected && previousFocus !== document.body) {
        previousFocus.focus();
      }
    };
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
        return;
      }
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    },
    [onClose]
  );

  const handleOverlayClick = useCallback(
    (e: ReactMouseEvent) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- backdrop overlay; Escape key handled separately
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts"
      >
        <div className={styles.header}>
          <h2 className={styles.title}>Keyboard Shortcuts</h2>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close"
          >
            &#x2715;
          </button>
        </div>

        <div className={styles.body}>
          {sections.map((section) => (
            <div key={section.title}>
              <h3 className={styles.sectionTitle}>{section.title}</h3>
              <div className={styles.shortcutList}>
                {section.items.map((item) => {
                  const firstKey = item.keys[0];
                  return (
                    <div key={item.label} className={styles.row}>
                      <span className={styles.label}>{item.label}</span>
                      <span className={styles.keys}>
                        {item.keys.length === 1 && firstKey ? (
                          <Kbd>{firstKey}</Kbd>
                        ) : (
                          <Shortcut keys={item.keys} />
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className={styles.footer}>
          <p className={styles.footerText}>
            Press <Kbd>Esc</Kbd> to close
          </p>
        </div>
      </div>
    </div>
  );
}

export interface HelpButtonProps {
  onClick: () => void;
}

/**
 * Header "?" button that opens the keyboard-shortcuts dialog.
 * Hidden on mobile via CSS media query.
 */
export function HelpButton({ onClick }: HelpButtonProps) {
  return (
    <button
      type="button"
      className={styles.helpButton}
      onClick={onClick}
      aria-label="Keyboard shortcuts"
    >
      ?
    </button>
  );
}
