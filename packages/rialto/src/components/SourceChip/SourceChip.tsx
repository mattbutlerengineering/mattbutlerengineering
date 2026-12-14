import { forwardRef } from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { isSafeSourceHref } from "./safe-href";
import styles from "./SourceChip.module.css";

export interface SourceChipProps {
  /** The citation number shown on the chip (1-based). */
  n: number;
  /** Names the record the chip points to, e.g. "Reservation for Avery Chen". */
  label: string;
  /** The record to open: a same-origin relative path or an https URL. Anything else renders a plain, non-link chip. */
  href?: string;
  className?: string;
}

/**
 * A numbered inline citation. As a link it opens the venue record behind a
 * claim, and its accessible name says which ("Source 1: Reservation for Avery
 * Chen"), not just the number.
 *
 * @keyboard Enter - Opens the record, when the chip is a link
 * @example
 * <SourceChip n={1} label="Reservation for Avery Chen" href="/reservations/42" />
 */
export const SourceChip = forwardRef<HTMLElement, SourceChipProps>(function SourceChip(
  { n, label, href, className },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const body = (
    <>
      <span aria-hidden="true">{n}</span>
      <span className={styles.srOnly}>{t.sourceLabel(n, label)}</span>
    </>
  );
  if (isSafeSourceHref(href)) {
    return (
      <a
        ref={ref as React.Ref<HTMLAnchorElement>}
        className={cn(styles.chip, styles.link, className)}
        href={href}
        title={label}
      >
        {body}
      </a>
    );
  }
  return (
    <span
      ref={ref as React.Ref<HTMLSpanElement>}
      className={cn(styles.chip, className)}
      title={label}
    >
      {body}
    </span>
  );
});
SourceChip.displayName = "SourceChip";
