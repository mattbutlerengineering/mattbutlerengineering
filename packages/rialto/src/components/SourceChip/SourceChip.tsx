import { forwardRef, type MouseEventHandler, type FocusEventHandler } from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { HoverCard } from "../HoverCard/HoverCard";
import { isSafeSourceHref } from "./safe-href";
import styles from "./SourceChip.module.css";

/** One labelled detail row inside a `SourceChip` preview card. */
export interface SourceChipPreviewDetail {
  label: string;
  value: string;
}

/** Structured preview metadata rendered inside `HoverCard` on hover or focus. */
export interface SourceChipPreview {
  title: string;
  subtitle?: string;
  badge?: string;
  details?: ReadonlyArray<SourceChipPreviewDetail>;
}

/** Identifies the live workspace record a citation points to. */
export interface SourceChipRecordRef {
  kind: string;
  id: string;
}

export interface SourceChipProps {
  /** The citation number shown on the chip (1-based). */
  n: number;
  /** Names the record the chip points to, e.g. "Reservation for Avery Chen". */
  label: string;
  /** The record to open: a same-origin relative path or an https URL. Anything else renders a plain, non-link chip. */
  href?: string;
  /** Optional structured preview rendered inside a `HoverCard` on hover/focus. Falls back to `title` when omitted. */
  preview?: SourceChipPreview;
  /** Record identifier forwarded to `onHighlightRecord` while hovered or focused. */
  recordRef?: SourceChipRecordRef;
  /** Called with `recordRef` on hover/focus and `null` on leave/blur so consumers can highlight the live record. */
  onHighlightRecord?: (ref: SourceChipRecordRef | null) => void;
  className?: string;
}

// A SourceChip can sit inside a <p> (a chat citation), and HoverCard's `inline`
// wraps the panel in a <span> for that reason — but a <div>/<p>/<dl> inside it
// is still invalid there (#13815): React warns and a browser would close the
// outer <p> early. Every element here is a phrasing-content <span> instead;
// the classes still set `display: flex/block` so the layout is unchanged.
function renderPreviewContent(preview: SourceChipPreview) {
  return (
    <span className={styles.preview}>
      <span className={styles.previewHeader}>
        <strong className={styles.previewTitle}>{preview.title}</strong>
        {preview.badge && <span className={styles.previewBadge}>{preview.badge}</span>}
      </span>
      {preview.subtitle && <span className={styles.previewSubtitle}>{preview.subtitle}</span>}
      {preview.details && preview.details.length > 0 && (
        <span className={styles.previewDetails}>
          {preview.details.map((detail) => (
            <span key={`${detail.label}:${detail.value}`} className={styles.previewDetailRow}>
              <span className={styles.previewDetailLabel}>{detail.label}</span>
              <span className={styles.previewDetailValue}>{detail.value}</span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * A numbered inline citation. As a link it opens the venue record behind a
 * claim, and its accessible name says which ("Source 1: Reservation for Avery
 * Chen"), not just the number. When `preview` metadata is provided, hovering
 * or focusing opens a structured `HoverCard` preview.
 *
 * @keyboard Enter - Opens the record, when the chip is a link
 * @example
 * <SourceChip n={1} label="Reservation for Avery Chen" href="/reservations/42" />
 */
export const SourceChip = forwardRef<HTMLElement, SourceChipProps>(function SourceChip(
  { n, label, href, preview, recordRef, onHighlightRecord, className },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const canHighlight = Boolean(onHighlightRecord && recordRef);
  const handleEnter: MouseEventHandler<HTMLElement> | undefined = canHighlight
    ? () => onHighlightRecord!(recordRef!)
    : undefined;
  const handleLeave: MouseEventHandler<HTMLElement> | undefined = canHighlight
    ? () => onHighlightRecord!(null)
    : undefined;
  const handleFocus: FocusEventHandler<HTMLElement> | undefined = canHighlight
    ? () => onHighlightRecord!(recordRef!)
    : undefined;
  const handleBlur: FocusEventHandler<HTMLElement> | undefined = canHighlight
    ? () => onHighlightRecord!(null)
    : undefined;

  const body = (
    <>
      <span aria-hidden="true">{n}</span>
      <span className={styles.srOnly}>{t.sourceLabel(n, label)}</span>
    </>
  );

  const chip = isSafeSourceHref(href) ? (
    <a
      ref={ref as React.Ref<HTMLAnchorElement>}
      className={cn(styles.chip, styles.link, className)}
      href={href}
      title={preview ? undefined : label}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {body}
    </a>
  ) : (
    <span
      ref={ref as React.Ref<HTMLSpanElement>}
      className={cn(styles.chip, preview && styles.interactive, className)}
      title={preview ? undefined : label}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {body}
    </span>
  );

  if (!preview) return chip;

  return (
    <HoverCard
      inline
      content={renderPreviewContent(preview)}
      placement="top"
      openDelay={150}
      closeDelay={120}
    >
      {chip}
    </HoverCard>
  );
});
SourceChip.displayName = "SourceChip";
