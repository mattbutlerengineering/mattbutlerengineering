import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import styles from "./PromptStarters.module.css";

/** One starter card: what it is called, and what it sends. */
export interface Starter {
  /** Short name of the starter, shown on the card. */
  label: string;
  /** One line that says what asking will get. */
  description?: string;
  /** Decorative icon above the label; hidden from screen readers. */
  icon?: ReactNode;
  /** The text sent when the card is chosen. Defaults to `label`. */
  prompt?: string;
}

/**
 * Props for PromptStarters, the cards offered on an empty chat. Build them from what is
 * on record (tonight's covers, open tables), not from a fixed script.
 *
 * @example
 * <PromptStarters
 *   starters={[{ label: "Tonight's covers", description: "Who is booked, by time" }]}
 *   onSelect={send}
 * />
 * @keyboard Tab - Moves between starter cards
 * @keyboard Enter - Sends the focused starter
 * @keyboard Space - Sends the focused starter
 */
export interface PromptStartersProps extends Omit<HTMLAttributes<HTMLDivElement>, "onSelect"> {
  /** The cards to offer. A bare string is a card with only a label. */
  starters: readonly (string | Starter)[];
  /** Called with the text of the chosen starter. */
  onSelect: (prompt: string) => void;
}

export const PromptStarters = forwardRef<HTMLDivElement, PromptStartersProps>(
  function PromptStarters({ starters, onSelect, className, ...rest }, ref) {
    const { messages: t } = useRialtoLocale();
    const { reduced } = useMotionPreset();
    if (starters.length === 0) return null;
    return (
      <div
        ref={ref}
        role="group"
        aria-label={t.promptStarters}
        className={cn(styles.starters, !reduced && styles.enter, className)}
        {...rest}
      >
        {starters.map((entry, index) => {
          const starter: Starter = typeof entry === "string" ? { label: entry } : entry;
          return (
            <button
              key={`${index}:${starter.label}`}
              type="button"
              className={styles.card}
              onClick={() => onSelect(starter.prompt ?? starter.label)}
            >
              {starter.icon && (
                <span className={styles.icon} aria-hidden="true">
                  {starter.icon}
                </span>
              )}
              <span className={styles.label}>{starter.label}</span>
              {starter.description && (
                <span className={styles.description}>{starter.description}</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }
);

PromptStarters.displayName = "PromptStarters";
