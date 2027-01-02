import { useCallback, useEffect, useRef, useState } from "react";
import { Button, EmptyState } from "@mattbutlerengineering/rialto";
import type { StoredSpec } from "../types.js";
import { isFailedRefinement, resolveEntry } from "../lib/entry-kind.js";
import { relativeTime } from "../utils/relative-time.js";
import styles from "./HistoryPanel.module.css";

export interface HistoryPanelProps {
  entries: StoredSpec[];
  activeId: string | null;
  filter: "all" | "favorites";
  isLoading: boolean;
  /** Set when the most recent history fetch failed. Only shown when there are
   *  no entries to fall back on — a failed background refresh of an
   *  already-loaded list stays silent rather than hiding real data. */
  error?: Error | null;
  /** Retries the failed fetch. Omit to hide the retry button. */
  onRetry?: () => void;
  onSelect: (id: string) => void;
  onReplay: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onFilterChange: (f: "all" | "favorites") => void;
}

const PROMPT_TRUNCATE_LENGTH = 60;
const DELETE_CONFIRM_TIMEOUT_MS = 3000;

/**
 * Left column showing the API-backed prompt history as a scrollable list.
 * Supports filtering by favorites, star toggle, replay, delete, and search.
 * Active entry is highlighted with an accent border.
 * Keyboard navigation via Arrow Up/Down and Enter.
 */
export function HistoryPanel({
  entries,
  activeId,
  filter,
  isLoading,
  error = null,
  onRetry,
  onSelect,
  onReplay,
  onToggleFavorite,
  onDelete,
  onFilterChange,
}: HistoryPanelProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const favoriteFiltered = filter === "favorites" ? entries.filter((e) => e.isFavorite) : entries;

  const filteredEntries = searchTerm
    ? favoriteFiltered.filter((e) => e.prompt.toLowerCase().includes(searchTerm.toLowerCase()))
    : favoriteFiltered;

  const activeFocusedIndex =
    focusedIndex < 0 || filteredEntries.length === 0
      ? -1
      : Math.min(focusedIndex, filteredEntries.length - 1);

  const isFiltered = searchTerm || filter === "favorites";
  const countLabel = isFiltered
    ? `${filteredEntries.length} of ${entries.length} specs`
    : `${entries.length} ${entries.length === 1 ? "spec" : "specs"}`;

  // Clear confirm timer on unmount
  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  // Auto-dismiss delete confirmation after timeout
  useEffect(() => {
    if (confirmingDeleteId === null) return;

    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
    }

    confirmTimerRef.current = setTimeout(() => {
      setConfirmingDeleteId(null);
      confirmTimerRef.current = null;
    }, DELETE_CONFIRM_TIMEOUT_MS);

    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
    };
  }, [confirmingDeleteId]);

  const handleDeleteClick = useCallback((id: string) => {
    setConfirmingDeleteId(id);
  }, []);

  const handleDeleteConfirm = useCallback(
    (id: string) => {
      setConfirmingDeleteId(null);
      onDelete(id);
    },
    [onDelete]
  );

  const handleDeleteCancel = useCallback(() => {
    setConfirmingDeleteId(null);
  }, []);

  const handleListKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLUListElement>) => {
      if (e.target !== e.currentTarget) return;
      const count = filteredEntries.length;
      if (count === 0) return;

      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault();
          const next = activeFocusedIndex < count - 1 ? activeFocusedIndex + 1 : 0;
          setFocusedIndex(next);
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          const prev = activeFocusedIndex > 0 ? activeFocusedIndex - 1 : count - 1;
          setFocusedIndex(prev);
          break;
        }
        case "Home": {
          e.preventDefault();
          setFocusedIndex(0);
          break;
        }
        case "End": {
          e.preventDefault();
          setFocusedIndex(count - 1);
          break;
        }
        case "Enter": {
          e.preventDefault();
          const entry = filteredEntries[activeFocusedIndex];
          if (activeFocusedIndex >= 0 && activeFocusedIndex < count && entry) {
            onSelect(entry.id);
          }
          break;
        }
      }
    },
    [filteredEntries, activeFocusedIndex, onSelect]
  );

  // Scroll focused item into view
  useEffect(() => {
    if (activeFocusedIndex < 0 || !listRef.current) return;
    const items = listRef.current.querySelectorAll("[data-history-item]");
    const target = items[activeFocusedIndex];
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "nearest" });
    }
  }, [activeFocusedIndex]);

  const handleSearchChange = useCallback((value: string) => {
    setSearchTerm(value);
    setFocusedIndex(-1);
  }, []);

  const handleFilterChange = useCallback(
    (f: "all" | "favorites") => {
      setFocusedIndex(-1);
      onFilterChange(f);
    },
    [onFilterChange]
  );

  const focusedEntry = filteredEntries[activeFocusedIndex];
  const focusedEntryId =
    activeFocusedIndex >= 0 && focusedEntry ? `history-item-${focusedEntry.id}` : undefined;

  return (
    <aside className={styles.panel} aria-label="History">
      <div className={styles.filterBar}>
        <Button
          type="button"
          className={[styles.filterTab, filter === "all" ? styles.filterTabActive : ""].join(" ")}
          aria-pressed={filter === "all"}
          onClick={() => handleFilterChange("all")}
        >
          All
        </Button>
        <Button
          type="button"
          className={[styles.filterTab, filter === "favorites" ? styles.filterTabActive : ""].join(
            " "
          )}
          aria-pressed={filter === "favorites"}
          onClick={() => handleFilterChange("favorites")}
        >
          Favorites
        </Button>
      </div>

      <div className={styles.searchBar}>
        <input
          type="text"
          className={styles.searchInput}
          placeholder="Search prompts..."
          aria-label="Search prompts"
          value={searchTerm}
          onChange={(e) => handleSearchChange(e.target.value)}
        />
        {searchTerm && (
          <Button
            type="button"
            className={styles.searchClear}
            onClick={() => handleSearchChange("")}
            aria-label="Clear search"
          >
            {"\u00D7"}
          </Button>
        )}
      </div>

      {entries.length > 0 && <p className={styles.entryCount}>{countLabel}</p>}

      {isLoading && entries.length === 0 ? (
        <p className={styles.empty}>Loading...</p>
      ) : error && entries.length === 0 ? (
        <div className={styles.errorState} role="alert">
          <p className={styles.empty}>Couldn&apos;t load history</p>
          {onRetry && (
            <Button type="button" className={styles.retryButton} onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      ) : filteredEntries.length === 0 ? (
        <EmptyState
          illustration={searchTerm ? "search" : "gen-history"}
          kind={searchTerm ? "no-results" : "first-use"}
          size="sm"
          heading={
            searchTerm
              ? "No matching prompts"
              : filter === "favorites"
                ? "No favorites yet"
                : "No history yet"
          }
          description={
            searchTerm
              ? "Try a different search, or clear it to see every prompt."
              : "Prompts you generate will appear here."
          }
          action={
            searchTerm ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSearchChange("")}
              >
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul
          ref={listRef}
          className={styles.list}
          role="listbox"
          tabIndex={0}
          aria-activedescendant={focusedEntryId}
          aria-label="Prompt history"
          onKeyDown={handleListKeyDown}
        >
          {filteredEntries.map((entry, index) => {
            const { kind, prompt: entryPrompt } = resolveEntry(entry);
            const isTruncated = entryPrompt.length > PROMPT_TRUNCATE_LENGTH;
            const displayPrompt = isTruncated
              ? `${entryPrompt.slice(0, PROMPT_TRUNCATE_LENGTH)}\u2026`
              : entryPrompt;
            const isRefined = kind === "refine";
            const nodeRefineType = entry.refinement
              ? entry.refinement.after.elements[entry.refinement.path]?.type
              : undefined;
            const canReplay =
              (!isRefined || Boolean(entry.refinement)) && !isFailedRefinement(entry);
            const isFailed = kind === "failed";
            const isFocused = index === activeFocusedIndex;
            const isConfirmingDelete = confirmingDeleteId === entry.id;

            return (
              <li
                key={entry.id}
                id={`history-item-${entry.id}`}
                className={[styles.listItem, isFocused ? styles.listItemFocused : ""].join(" ")}
                role="option"
                aria-selected={activeId === entry.id}
                data-history-item
              >
                <Button
                  type="button"
                  className={[styles.item, activeId === entry.id ? styles.itemActive : ""].join(
                    " "
                  )}
                  onClick={() => onSelect(entry.id)}
                  tabIndex={-1}
                >
                  <span
                    className={styles.itemPrompt}
                    title={isTruncated ? entryPrompt : undefined}
                    data-tooltip={isTruncated ? entryPrompt : undefined}
                  >
                    {displayPrompt}
                  </span>
                  <span className={styles.itemMeta}>
                    <span className={styles.itemTime}>
                      {relativeTime(new Date(entry.createdAt))}
                    </span>
                    {isRefined && (
                      <>
                        <span className={styles.metaDot}>{"\u00B7"}</span>
                        <span className={styles.refinedTag}>Refined</span>
                      </>
                    )}
                    {nodeRefineType && (
                      <>
                        <span className={styles.metaDot}>{"\u00B7"}</span>
                        <span className={styles.nodeRefineTag}>
                          {`node refine \u00B7 ${nodeRefineType}`}
                        </span>
                      </>
                    )}
                    {isFailed && (
                      <>
                        <span className={styles.metaDot}>{"\u00B7"}</span>
                        <span className={styles.failedTag}>Failed</span>
                      </>
                    )}
                    {entry.isFavorite && (
                      <>
                        <span className={styles.metaDot}>{"\u00B7"}</span>
                        <span className={styles.metaStar}>{"\u2605"}</span>
                      </>
                    )}
                  </span>
                </Button>

                {isConfirmingDelete ? (
                  <div className={styles.deleteConfirm}>
                    <span className={styles.deleteConfirmLabel}>Delete?</span>
                    <Button
                      type="button"
                      className={styles.deleteConfirmYes}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteConfirm(entry.id);
                      }}
                      aria-label="Confirm delete"
                      title="Confirm delete"
                    >
                      {"\u2713"}
                    </Button>
                    <Button
                      type="button"
                      className={styles.deleteConfirmNo}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCancel();
                      }}
                      aria-label="Cancel delete"
                      title="Cancel delete"
                    >
                      {"\u00D7"}
                    </Button>
                  </div>
                ) : (
                  <div
                    className={[
                      styles.itemActions,
                      entry.isFavorite ? styles.itemActionsHasFavorite : "",
                    ].join(" ")}
                  >
                    <Button
                      type="button"
                      className={[
                        styles.starButton,
                        entry.isFavorite ? styles.starButtonActive : "",
                      ].join(" ")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(entry.id);
                      }}
                      aria-label={entry.isFavorite ? "Unfavorite" : "Favorite"}
                      title={entry.isFavorite ? "Remove from favorites" : "Add to favorites"}
                      tabIndex={-1}
                    >
                      {entry.isFavorite ? "\u2605" : "\u2606"}
                    </Button>
                    <Button
                      type="button"
                      className={styles.replayButton}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReplay(entry.id);
                      }}
                      disabled={!canReplay}
                      aria-label="Replay prompt"
                      title={
                        !canReplay
                          ? "Refinements can't be replayed without their original spec"
                          : "Replay this prompt"
                      }
                      tabIndex={-1}
                    >
                      Replay
                    </Button>
                    <Button
                      type="button"
                      className={styles.deleteButton}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteClick(entry.id);
                      }}
                      aria-label="Delete spec"
                      title="Delete this spec"
                      tabIndex={-1}
                    >
                      {"\u00D7"}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
