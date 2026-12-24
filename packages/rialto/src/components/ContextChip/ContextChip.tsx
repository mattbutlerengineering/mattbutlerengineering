import { forwardRef } from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./ContextChip.module.css";

/**
 * A chip that names the screen the agent can see (e.g. "Reservation #123 · Fri 7pm")
 * with a button to stop sharing it. Controlled: the parent owns `active` and must
 * omit the screen from the next request when it is off. Rialto sends nothing itself.
 *
 * Not for: a removable filter or tag (use Tag).
 * @example
 * <ContextChip label="Reservation #123 · Fri 7pm" active={shared} onActiveChange={setShared} />
 * @keyboard Enter / Space - Stops or resumes sharing the screen
 */
export interface ContextChipProps {
  /** The open record, as staff would name it. */
  label: string;
  /** Whether the agent can see this screen. */
  active: boolean;
  /** Called with the requested next state. */
  onActiveChange: (active: boolean) => void;
  className?: string;
}

export const ContextChip = forwardRef<HTMLDivElement, ContextChipProps>(function ContextChip(
  { label, active, onActiveChange, className },
  ref
) {
  const { messages: t } = useRialtoLocale();
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t.contextChipGroup}
      data-active={active ? "true" : "false"}
      className={cn(styles.chip, !active && styles.off, className)}
    >
      {active && <span className={styles.activeDot} aria-hidden="true" />}
      <span className={styles.label}>{label}</span>
      {!active && <span className={styles.note}>{t.contextOff}</span>}
      {/* One button for both states, so focus stays put when it is pressed. */}
      <button
        type="button"
        className={cn(styles.toggle, !active && styles.resume)}
        aria-label={active ? t.contextStop : undefined}
        onClick={() => onActiveChange(!active)}
      >
        {active ? (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M1 1l8 8M9 1l-8 8" />
          </svg>
        ) : (
          t.contextResume
        )}
      </button>
    </div>
  );
});

ContextChip.displayName = "ContextChip";
