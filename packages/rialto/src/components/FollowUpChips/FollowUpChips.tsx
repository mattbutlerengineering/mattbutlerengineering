import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import styles from "./FollowUpChips.module.css";

/** More than this many next steps is a menu, not a nudge. */
export const MAX_FOLLOW_UPS = 3;

/**
 * Props for FollowUpChips, one to three next steps offered after a reply. Each chip's text
 * is sent as the next user turn.
 *
 * @example
 * <FollowUpChips suggestions={["Move them to 8pm", "Email the party"]} onSelect={send} />
 * @keyboard Tab - Moves between chips
 * @keyboard Enter - Sends the focused chip
 * @keyboard Space - Sends the focused chip
 */
export interface FollowUpChipsProps extends Omit<HTMLAttributes<HTMLDivElement>, "onSelect"> {
  /** The next steps. Blanks and repeats are dropped; only the first three show. */
  suggestions: readonly string[];
  /** Called with the text of the chosen chip. */
  onSelect: (text: string) => void;
}

function tidy(suggestions: readonly string[]): string[] {
  const seen = new Set<string>();
  return suggestions
    .map((s) => s.trim())
    .filter((s) => s !== "" && !seen.has(s) && seen.add(s))
    .slice(0, MAX_FOLLOW_UPS);
}

export const FollowUpChips = forwardRef<HTMLDivElement, FollowUpChipsProps>(function FollowUpChips(
  { suggestions, onSelect, className, ...rest },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const chips = tidy(suggestions);
  if (chips.length === 0) return null;
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t.followUpChips}
      className={cn(styles.chips, !reduced && styles.enter, className)}
      {...rest}
    >
      {chips.map((chip) => (
        <button key={chip} type="button" className={styles.chip} onClick={() => onSelect(chip)}>
          {chip}
        </button>
      ))}
    </div>
  );
});

FollowUpChips.displayName = "FollowUpChips";
