import type { ReactNode } from "react";
import styles from "./PageBody.module.css";

export interface PageBodyProps {
  /** `full` fills the page; `reading` caps prose pages at 48rem; `form` caps settings-style forms at 40rem. */
  width?: "full" | "reading" | "form";
  /** `fill` makes the body take the page's full height (editors, chat) instead of scrolling with the page. */
  layout?: "flow" | "fill";
  children: ReactNode;
}

/**
 * The body of a dashboard page, beneath `PageHeader` (ADR-049). `DashboardLayout`'s `<main>` owns
 * the page padding, so this adds none; it only sets the width cap and the vertical rhythm.
 */
export function PageBody({ width = "full", layout = "flow", children }: PageBodyProps) {
  return (
    <div className={styles.body} data-width={width} data-layout={layout}>
      {children}
    </div>
  );
}
