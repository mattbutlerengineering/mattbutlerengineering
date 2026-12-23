import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { Breadcrumb, type BreadcrumbItem } from "../Breadcrumb/Breadcrumb";
import { Heading, type HeadingLevel } from "../Heading/Heading";
import { cn } from "../../utils/class-composer";
import styles from "./PageHeader.module.css";

/* ── Types ───────────────────────────────────── */

/**
 * Dark header band with breadcrumbs, title, and optional action buttons.
 * Uses `darkSurface` token override so child components (Badge, Button, etc.)
 * adapt automatically.
 *
 * @example
 * <PageHeader
 *   breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Settings' }]}
 *   title="Account Settings"
 *   actions={<Button size="sm">Save</Button>}
 * />
 * @keyboard Enter - Follows a breadcrumb link
 */
export interface PageHeaderProps extends HTMLAttributes<HTMLElement> {
  /** Page title. */
  title: string;
  /** Semantic heading level for the page title. @default 1 */
  headingLevel?: HeadingLevel;
  /** Breadcrumb trail rendered above the title. */
  breadcrumbs?: BreadcrumbItem[];
  /**
   * Accessible name of the breadcrumb `<nav>`. Give each header on a page its own
   * name when more than one renders, so the landmarks stay unique.
   * @default "Breadcrumb" (localized)
   */
  breadcrumbLabel?: string;
  /** Right-aligned action buttons. Wraps below the title on narrow screens. */
  actions?: ReactNode;
  /** Badges or avatars displayed beside the title. */
  meta?: ReactNode;
  /** Extra content rendered below the title row. */
  children?: ReactNode;
}

/* Re-export BreadcrumbItem for consumer convenience */
export type { BreadcrumbItem };

/* ── Component ───────────────────────────────── */

export const PageHeader = forwardRef<HTMLElement, PageHeaderProps>(
  (
    {
      title,
      headingLevel = 1,
      breadcrumbs,
      breadcrumbLabel,
      actions,
      meta,
      children,
      className,
      ...props
    },
    ref
  ) => {
    const classes = cn(styles.header, className);

    return (
      <header ref={ref} className={classes} {...props}>
        <div className={styles.atmosphere} />
        <div className={styles.grain} />

        <div className={styles.inner}>
          {breadcrumbs && breadcrumbs.length > 0 && (
            <Breadcrumb
              items={breadcrumbs}
              {...(breadcrumbLabel ? { "aria-label": breadcrumbLabel } : {})}
            />
          )}

          <div className={styles.titleRow}>
            <Heading level={headingLevel} size={3} className={styles.title}>
              {title}
            </Heading>
            {meta && <div className={styles.meta}>{meta}</div>}
            {actions && <div className={styles.actions}>{actions}</div>}
          </div>

          {children && <div className={styles.extra}>{children}</div>}
        </div>
      </header>
    );
  }
);

PageHeader.displayName = "PageHeader";
