import type { ReactNode } from "react";
import { Footer, Text, useTheme } from "@mattbutlerengineering/rialto";
import { SiteNav } from "@mbe/mfe/react";
import { globalNavProps, siteCopyright, siteFooterColumns } from "@mbe/site-nav";
import styles from "./SiteChrome.module.css";

/**
 * The shared mattbutlerengineering.com header (brand link home, Engineering menu)
 * and footer (project and contact links) around a page body — the body's
 * The body's `<main>` must use `mainContentProps` (`id="main-content"` and
 * `tabIndex={-1}`) so the skip link can move focus into it — for Gen's
 * signed-out, auth-failure, and not-found screens.
 */
export function SiteChrome({ children }: { readonly children: ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <div className={styles.page}>
      <a href="#main-content" className={styles.skipLink}>
        Skip to main content
      </a>
      <SiteNav
        currentApp="gen"
        theme={theme}
        onThemeToggle={toggleTheme}
        {...globalNavProps("/gen/")}
      />
      <div className={styles.body}>{children}</div>
      <Footer
        variant="rich"
        logo={<Text>MBE</Text>}
        columns={siteFooterColumns()}
        copyright={siteCopyright(new Date().getFullYear())}
      />
    </div>
  );
}
