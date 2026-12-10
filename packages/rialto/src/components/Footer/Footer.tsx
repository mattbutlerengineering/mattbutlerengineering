import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../utils/class-composer";
import styles from "./Footer.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Types ───────────────────────────────────── */

/**
 * One link in a `Footer` column or its bottom row: label and href.
 */
export interface FooterLink {
  label: string;
  href: string;
}

/**
 * A titled column of links in the `Footer` component.
 */
export interface FooterColumn {
  title: string;
  links: FooterLink[];
}

/**
 * Page footer with two layout variants.
 *
 * - **minimal** (default) — horizontal flex row for utility bars, kbd hints, inline links.
 * - **rich** — centered column with logo, multi-column link groups, and copyright.
 *
 * @example
 * // Minimal
 * <Footer>
 *   <span>&copy; 2026 Rialto</span>
 *   <a href="/privacy">Privacy</a>
 * </Footer>
 *
 * // Rich
 * <Footer
 *   variant="rich"
 *   columns={[{ title: 'Product', links: [{ label: 'Docs', href: '/docs' }] }]}
 *   copyright="&copy; 2026 Rialto Design System"
 * />
 * @keyboard Enter - Follows the focused link
 */
export interface FooterProps extends HTMLAttributes<HTMLElement> {
  variant?: "minimal" | "rich";
  /** Logo element for the rich variant. Defaults to "Rialto" text. */
  logo?: ReactNode;
  /** Multi-column link groups (rich variant). */
  columns?: FooterColumn[];
  /** Accessible name for the link-columns nav (rich variant). Override to keep names unique when several footers share a page. */
  linksLabel?: string;
  /** Bottom-line copyright text (rich variant). */
  copyright?: string;
  /** Arbitrary content for the minimal variant. */
  children?: ReactNode;
}

/* ── Component ───────────────────────────────── */

export const Footer = forwardRef<HTMLElement, FooterProps>(
  (
    {
      variant = "minimal",
      logo,
      columns,
      linksLabel: linksLabelProp,
      copyright,
      children,
      className,
      ...props
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const linksLabel = linksLabelProp ?? messages.footerLinks;
    const classes = cn(styles.footer, variant === "rich" ? styles.rich : styles.minimal, className);

    if (variant === "rich") {
      return (
        <footer ref={ref} className={classes} {...props}>
          <div className={styles.logo}>
            {logo ?? (
              /* eslint-disable mbe-local/no-literal-ui-strings -- brand wordmark, not translated */
              <>
                Ri<span className={styles.logoAccent}>a</span>lto
              </>
              /* eslint-enable mbe-local/no-literal-ui-strings */
            )}
          </div>

          {columns && columns.length > 0 && (
            <nav aria-label={linksLabel} className={styles.columns}>
              {columns.map((col) => (
                <div key={col.title} className={styles.column}>
                  <div className={styles.columnTitle}>{col.title}</div>
                  <ul className={styles.columnLinks}>
                    {col.links.map((link) => (
                      <li key={link.href}>
                        <a href={link.href} className={styles.link}>
                          {link.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          )}

          {copyright && <p className={styles.copyright}>{copyright}</p>}
        </footer>
      );
    }

    return (
      <footer ref={ref} className={classes} {...props}>
        {children}
      </footer>
    );
  }
);

Footer.displayName = "Footer";
