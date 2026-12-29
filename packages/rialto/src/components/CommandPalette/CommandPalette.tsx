import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  useId,
  forwardRef,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { searchText } from "../../utils/search-text";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import styles from "./CommandPalette.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Types ───────────────────────────────────── */
/**
 * A single entry in the command palette's item list.
 * Items with the same `group` value are visually grouped under a shared header.
 *
 * @example
 * const item: CommandItem = {
 *   id: "new-file",
 *   label: "New File",
 *   group: "File",
 *   shortcut: ["Ctrl", "N"],
 *   onSelect: () => createFile(),
 * };
 */
export interface CommandItem {
  id: string;
  label: string;
  /** Optional group name — items sharing a group are shown under a header */
  group?: string;
  /** Keyboard shortcut keys, e.g. ["⌘","K"] */
  shortcut?: string[];
  /** Icon element rendered before the label */
  icon?: ReactNode;
  /** Called when the item is selected */
  onSelect?: () => void;
  /** Always surface this item at top rank when a query is entered (e.g. parsed quick commands). */
  alwaysShow?: boolean;
}

/**
 * An uncontrolled, searchable command palette driven by a declarative `CommandItem[]` array.
 * The component owns its own search state, filtering, keyboard navigation, and grouping --
 * the consumer only provides the data and responds to selection via each item's `onSelect`.
 * Globally toggleable with Cmd+K / Ctrl+K.
 *
 * @example
 * <CommandPalette
 *   open={paletteOpen}
 *   onOpenChange={setPaletteOpen}
 *   items={commands}
 *   groups={["File", "Edit", "View"]}
 * />
 * @keyboard Meta+K / Ctrl+K - Opens or closes the palette
 * @keyboard ArrowDown / ArrowUp - Moves through the commands, wrapping
 * @keyboard Home / End - Moves to the first or last command
 * @keyboard Enter - Runs the highlighted command
 * @keyboard Escape - Closes the palette
 * @keyboard focus - Moves to the search field on open, stays trapped, returns to the trigger on close
 */
export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CommandItem[];
  placeholder?: string;
  /**
   * Ordered list of group names — ungrouped items appear first. With a query,
   * groups reorder by the strongest match they contain (see `rankCommandMatch`);
   * this order only breaks ties.
   */
  groups?: string[];
}

/* ── Search helper ───────────────────────────── */
/** How well a label matches a query — lower is stronger. */
export type CommandMatchRank = 0 | 1 | 2 | 3;

/**
 * Ranks `label` against a non-empty `query`, ignoring case and accents:
 * - `0` — the label starts with the query
 * - `1` — a later word starts with the query
 * - `2` — the query appears anywhere in the label
 * - `3` — strict initials: every query character opens the next word, so the
 *   query can be no longer than the label has words
 * - `null` — no match
 *
 * Words split on whitespace: `"wg"` ranks `"Walk-in guest"` at 3, while
 * `"walk"` does not match `"Waitlist"` at all.
 */
export function rankCommandMatch(label: string, query: string): CommandMatchRank | null {
  const q = searchText(query.trim());
  if (!q) return null;
  const lower = searchText(label);
  if (lower.startsWith(q)) return 0;
  const words = lower.split(/\s+/).filter(Boolean);
  if (words.slice(1).some((word) => word.startsWith(q))) return 1;
  if (lower.includes(q)) return 2;
  const opensEachWord =
    q.length <= words.length && Array.from(q).every((ch, i) => words[i]?.startsWith(ch));
  return opensEachWord ? 3 : null;
}

/* ── Component ──────────────────────────────── */
export const CommandPalette = forwardRef<HTMLDivElement, CommandPaletteProps>(
  function CommandPalette(
    { open, onOpenChange, items, placeholder: placeholderProp, groups = [] },
    ref
  ) {
    const motionPreset = useMotionPreset();
    const { messages } = useRialtoLocale();
    const placeholder = placeholderProp ?? messages.searchCommandsPlaceholder;
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const pendingFocusRef = useRef(false);

    /* ── Global ⌘K / Ctrl+K shortcut ────────── */
    useEffect(() => {
      const handler = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
          e.preventDefault();
          onOpenChange(!open);
        }
      };
      document.addEventListener("keydown", handler);
      return () => document.removeEventListener("keydown", handler);
    }, [open, onOpenChange]);

    /* ── Filter + rank items ─────────────────── */
    const trimmedQuery = query.trim();
    const ranked = useMemo(() => {
      if (!trimmedQuery) return items.map((item) => ({ item, rank: 0 as CommandMatchRank }));
      return (
        items
          .flatMap((item) => {
            if (item.alwaysShow) return [{ item, rank: 0 as CommandMatchRank }];
            const rank = rankCommandMatch(item.label, trimmedQuery);
            return rank === null ? [] : [{ item, rank }];
          })
          // Array.prototype.sort is stable: equal ranks keep `items` order.
          .sort((a, b) => a.rank - b.rank)
      );
    }, [items, trimmedQuery]);

    /* ── Group items ─────────────────────────── */
    const grouped = useMemo(() => {
      type Section = { group: string | null; items: CommandItem[]; best: CommandMatchRank };
      const sections = new Map<string | null, Section>();

      // `ranked` is rank-ordered, so the first item seen for a section carries its best rank.
      for (const { item, rank } of ranked) {
        const key = item.group ?? null;
        const section = sections.get(key);
        if (section) section.items.push(item);
        else sections.set(key, { group: key, items: [item], best: rank });
      }

      // `groups` controls order only: listed groups lead, any other group that has items follows.
      const unlisted = Array.from(sections.keys()).filter(
        (key): key is string => key !== null && !groups.includes(key)
      );
      const groupOrder = [...groups, ...unlisted];

      const result = [null, ...groupOrder].flatMap((key) => {
        const section = sections.get(key);
        return section ? [section] : [];
      });

      // With a query, the section holding the strongest match leads; ties keep the order above.
      if (trimmedQuery) result.sort((a, b) => a.best - b.best);

      return result.map(({ group, items: sectionItems }) => ({ group, items: sectionItems }));
    }, [ranked, groups, trimmedQuery]);

    /* ── Flat list for keyboard nav ──────────── */
    const flatItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

    /* ── Capture trigger on open; restore focus on close ── */
    useReturnFocus(open);
    useEscapeKey(() => onOpenChange(false), open);

    // Close on the first Escape, including when the query is non-empty.
    // useEscapeKey ignores a key whose default was already prevented (a nested
    // combobox swallowing Escape), so a capture listener claims it first.
    useEffect(() => {
      if (!open) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
      };
      document.addEventListener("keydown", onKeyDown, true);
      return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [open, onOpenChange]);

    /* ── Reset on open/close ─────────────────── */
    useEffect(() => {
      if (open) {
        setQuery("");
        setActiveIndex(0);
        pendingFocusRef.current = true;
      }
    }, [open]);

    // Move DOM focus onto the search input only after it opens — a
    // mount-guarded effect (never requestAnimationFrame, which testing-library
    // does not await).
    useEffect(() => {
      if (!pendingFocusRef.current) return;
      pendingFocusRef.current = false;
      inputRef.current?.focus();
    }, [open]);

    /* ── Focus trap inside panel when open ───── */
    useFocusTrap(panelRef, open);

    const baseId = useId();
    const listboxId = `${baseId}-listbox`;
    const optionId = (id: string) => `${baseId}-item-${id}`;

    /* ── Clamp active index when results change  */
    useEffect(() => {
      setActiveIndex((prev) =>
        flatItems.length === 0
          ? 0
          : Number.isFinite(prev)
            ? Math.max(0, Math.min(prev, flatItems.length - 1))
            : 0
      );
    }, [flatItems.length]);

    /* ── Scroll active item into view ────────── */
    useEffect(() => {
      const el = listRef.current?.querySelector(`[data-index="${activeIndex}"]`);
      el?.scrollIntoView({ block: "nearest" });
    }, [activeIndex]);

    /* ── Select handler ──────────────────────── */
    const selectItem = useCallback(
      (item: CommandItem) => {
        onOpenChange(false);
        item.onSelect?.();
      },
      [onOpenChange]
    );

    /* ── Keyboard nav ────────────────────────── */
    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        switch (e.key) {
          case "ArrowDown":
            e.preventDefault();
            if (flatItems.length === 0) return;
            setActiveIndex((i) => (Number.isFinite(i) ? (i + 1) % flatItems.length : 0));
            break;
          case "ArrowUp":
            e.preventDefault();
            if (flatItems.length === 0) return;
            setActiveIndex((i) =>
              Number.isFinite(i)
                ? (i - 1 + flatItems.length) % flatItems.length
                : flatItems.length - 1
            );
            break;
          case "Home":
            e.preventDefault();
            if (flatItems.length === 0) return;
            setActiveIndex(0);
            break;
          case "End":
            e.preventDefault();
            if (flatItems.length === 0) return;
            setActiveIndex(flatItems.length - 1);
            break;
          case "Enter":
            e.preventDefault();
            if (flatItems[activeIndex]) selectItem(flatItems[activeIndex]);
            break;
          case "Escape":
            e.preventDefault();
            onOpenChange(false);
            break;
          case "Tab":
            // The panel is not one of the trap's ends, so Shift+Tab from it would leave the palette.
            if (e.target === panelRef.current) {
              e.preventDefault();
              inputRef.current?.focus();
            }
            break;
        }
      },
      [flatItems, activeIndex, selectItem, onOpenChange]
    );

    /* ── Render ──────────────────────────────── */
    let itemCounter = 0;

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            ref={ref}
            className={styles.overlay}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={motionPreset.precision}
            onClick={() => onOpenChange(false)}
            onKeyDown={handleKeyDown}
          >
            <motion.div
              ref={panelRef}
              className={styles.panel}
              role="dialog"
              aria-modal="true"
              aria-label={messages.commandPalette}
              /* A click on anything that is not a control keeps focus here, not on the page behind. */
              tabIndex={-1}
              /* Opens 100+ times a day: opacity only, no scale or travel (docs/motion.md). */
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={motionPreset.precision}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Search */}
              <div className={styles.searchWrap}>
                <svg className={styles.searchIcon} viewBox="0 0 18 18" aria-hidden="true">
                  <circle cx="8" cy="8" r="5.5" />
                  <line x1="12" y1="12" x2="16" y2="16" />
                </svg>
                <input
                  ref={inputRef}
                  className={styles.searchInput}
                  type="text"
                  role="combobox"
                  aria-label={messages.searchCommands}
                  aria-expanded={true}
                  aria-controls={listboxId}
                  aria-activedescendant={
                    flatItems[activeIndex] ? optionId(flatItems[activeIndex].id) : undefined
                  }
                  placeholder={placeholder}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              {/* Results */}
              <div
                className={styles.results}
                ref={listRef}
                id={listboxId}
                role="listbox"
                aria-label={messages.commandResults}
              >
                {flatItems.length === 0 ? (
                  <div className={styles.empty}>
                    <svg className={styles.emptyIcon} viewBox="0 0 32 32" aria-hidden="true">
                      <circle cx="14" cy="14" r="9" />
                      <line x1="20.5" y1="20.5" x2="28" y2="28" />
                      <line x1="11" y1="14" x2="17" y2="14" />
                    </svg>
                    <span className={styles.emptyText}>{messages.noResults}</span>
                  </div>
                ) : (
                  grouped.map((section) => {
                    const sectionItems = section.items.map((item) => {
                      const index = itemCounter++;
                      return (
                        <div
                          key={item.id}
                          id={optionId(item.id)}
                          className={styles.item}
                          role="option"
                          tabIndex={-1}
                          data-index={index}
                          data-active={index === activeIndex}
                          aria-selected={index === activeIndex}
                          onClick={() => selectItem(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              selectItem(item);
                            }
                          }}
                          onPointerMove={() => setActiveIndex(index)}
                        >
                          {item.icon && <span className={styles.itemIcon}>{item.icon}</span>}
                          <span className={styles.itemLabel}>{item.label}</span>
                          {item.shortcut && (
                            <span className={styles.itemShortcut}>
                              {item.shortcut.map((k, i) => (
                                <kbd key={i}>{k}</kbd>
                              ))}
                            </span>
                          )}
                        </div>
                      );
                    });

                    return (
                      <div key={section.group ?? "__ungrouped"}>
                        {section.group && <div className={styles.groupLabel}>{section.group}</div>}
                        {sectionItems}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer hints */}
              <div className={styles.footer}>
                <span className={styles.footerHint}>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> {messages.navigateHint}
                </span>
                <span className={styles.footerHint}>
                  <kbd>↵</kbd> {messages.selectHint}
                </span>
                <span className={styles.footerHint}>
                  {/* eslint-disable-next-line mbe-local/no-literal-ui-strings -- physical key legend, same in every locale */}
                  <kbd>esc</kbd> {messages.closeHint}
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);

CommandPalette.displayName = "CommandPalette";
