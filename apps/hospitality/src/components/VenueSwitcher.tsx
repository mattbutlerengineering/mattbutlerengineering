import { useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import styles from "./VenueSwitcher.module.css";

interface VenueSwitcherProps {
  onNavigate: (path: string) => void;
}

export function VenueSwitcher({ onNavigate }: VenueSwitcherProps) {
  const { venues, selectedVenue, setVenueId } = useVenue();
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Roving tabindex (ARIA APG listbox pattern): only `activeIndex` is a Tab
  // stop; arrow keys move it and move DOM focus with it. All option buttons
  // are already mounted while the dropdown is open, so moving the active
  // index can focus the target synchronously — no effect needed here.
  const [activeIndex, setActiveIndex] = useState(0);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const moveActive = useCallback((index: number) => {
    setActiveIndex(index);
    optionRefs.current[index]?.focus();
  }, []);

  // Opening the dropdown activates the currently-selected option in the click
  // handler (state, no effect) and the effect below focuses it (ARIA APG:
  // focus moves into the listbox on open). Runs once per open.
  useEffect(() => {
    if (!isOpen) return;
    optionRefs.current[activeIndex]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, [isOpen]);

  // Opens with one venue too: "Add Venue" lives in the dropdown (#9873).
  const handleToggle = useCallback(() => {
    if (!isOpen) {
      const selectedIndex = venues.findIndex((venue) => venue.id === selectedVenue?.id);
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    }
    setIsOpen(!isOpen);
  }, [isOpen, venues, selectedVenue?.id]);

  const handleListKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      // The listbox renders only with a selected venue, so venues.length >= 1.
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          moveActive((activeIndex + 1) % venues.length);
          break;
        case "ArrowUp":
          e.preventDefault();
          moveActive((activeIndex - 1 + venues.length) % venues.length);
          break;
        case "Home":
          e.preventDefault();
          moveActive(0);
          break;
        case "End":
          e.preventDefault();
          moveActive(venues.length - 1);
          break;
      }
    },
    [activeIndex, venues.length, moveActive]
  );

  const handleSelect = useCallback(
    (id: string) => {
      setVenueId(id);
      setIsOpen(false);
      triggerRef.current?.focus();
    },
    [setVenueId]
  );

  const handleAddVenue = useCallback(() => {
    setIsOpen(false);
    onNavigate("/onboarding");
  }, [onNavigate]);

  const hasMultiVenueGroup =
    venues.length > 1 && venues.some((venue) => venue.venueGroupId !== null);

  const handleAllVenues = useCallback(() => {
    setIsOpen(false);
    onNavigate("/group");
  }, [onNavigate]);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  if (!selectedVenue) return null;

  return (
    <div ref={containerRef} className={styles.root}>
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        className={`${styles.trigger} ${styles.triggerInteractive}`}
        onClick={handleToggle}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={t("venueSwitcher.currentVenue", { name: selectedVenue.name })}
      >
        <span className={styles.venueName}>{selectedVenue.name}</span>
        <svg
          className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ""}`}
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
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </Button>

      {isOpen && (
        <div
          className={styles.dropdown}
          role="listbox"
          aria-label={t("venueSwitcher.selectVenue")}
          tabIndex={-1}
          onKeyDown={handleListKeyDown}
        >
          {venues.map((venue, index) => (
            /* eslint-disable mbe-local/prefer-rialto-components -- listbox option rows must stay native: rialto Button adds a press scale and aluminum chrome that don't belong on role=option rows (visual-regression, #11946) */
            <button
              key={venue.id}
              ref={(el) => {
                optionRefs.current[index] = el;
              }}
              type="button"
              role="option"
              aria-selected={venue.id === selectedVenue.id}
              tabIndex={index === activeIndex ? 0 : -1}
              className={`${styles.option} ${venue.id === selectedVenue.id ? styles.optionSelected : ""}`}
              onClick={() => handleSelect(venue.id)}
            >
              {venue.name}
              {venue.id === selectedVenue.id && (
                <svg
                  className={styles.checkmark}
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
            /* eslint-enable mbe-local/prefer-rialto-components */
          ))}
          <div className={styles.divider} aria-hidden="true" />
          {hasMultiVenueGroup && (
            <Button
              type="button"
              variant="ghost"
              className={styles.addVenue}
              onClick={handleAllVenues}
            >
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
                <rect x="3" y="3" width="7" height="7" />
                <rect x="14" y="3" width="7" height="7" />
                <rect x="3" y="14" width="7" height="7" />
                <rect x="14" y="14" width="7" height="7" />
              </svg>
              {t("venueSwitcher.allVenues")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            className={styles.addVenue}
            onClick={handleAddVenue}
          >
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
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            {t("venueSwitcher.addVenue")}
          </Button>
        </div>
      )}
    </div>
  );
}

VenueSwitcher.displayName = "VenueSwitcher";
