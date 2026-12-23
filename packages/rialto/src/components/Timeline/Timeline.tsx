import { forwardRef } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { VisuallyHidden } from "../VisuallyHidden";
import { cn } from "../../utils/class-composer";
import styles from "./Timeline.module.css";

/* ── Types ───────────────────────────────────── */
/**
 * A single event entry within a `Timeline`, representing one step in a sequence.
 *
 * @example
 * const event: TimelineEvent = {
 *   title: "Pit Stop",
 *   timestamp: "Lap 24",
 *   status: "completed",
 * };
 */
export interface TimelineEvent {
  /** Optional stable identifier used as the React list key when events reorder. */
  id?: string;
  title: string;
  description?: string;
  timestamp?: string;
  status?: "completed" | "active" | "upcoming" | "error";
}

/**
 * A vertical event sequence with status-colored nodes and a connecting track line.
 * Use for activity logs, process steps, or any ordered event history.
 *
 * @example
 * <Timeline
 *   events={[
 *     { title: "Race Start", status: "completed" },
 *     { title: "Pit Window", status: "active" },
 *     { title: "Finish", status: "upcoming" },
 *   ]}
 * />
 */
export interface TimelineProps {
  events: TimelineEvent[];
  /** Tighter vertical spacing between events */
  compact?: boolean;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const Timeline = forwardRef<HTMLDivElement, TimelineProps>(
  ({ events, compact = false, className = "" }, ref) => {
    const { messages } = useRialtoLocale();
    const containerClass = cn(styles.timeline, compact && styles.compact, className);

    return (
      <div ref={ref} className={containerClass} role="list" aria-label={messages.timeline}>
        {events.map((event, i) => {
          const status = event.status ?? "upcoming";

          const itemClass = cn(
            styles.item,
            status === "completed" && styles.completed,
            status === "active" && styles.active,
            status === "error" && styles.error
          );

          return (
            <div key={event.id ?? i} className={itemClass} role="listitem">
              <span className={styles.timestamp}>{event.timestamp ?? ""}</span>
              <div className={styles.track}>
                <span className={styles.node} aria-hidden="true" />
                <VisuallyHidden>{messages.timelineStatus[status]}</VisuallyHidden>
                {/* Only between two events: the last (or only) one never gets a stub (F31). */}
                {i < events.length - 1 && (
                  <span
                    className={styles.connector}
                    data-timeline-connector=""
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className={styles.content}>
                <span className={styles.title}>{event.title}</span>
                {event.description && (
                  <span className={styles.description}>{event.description}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }
);
Timeline.displayName = "Timeline";
