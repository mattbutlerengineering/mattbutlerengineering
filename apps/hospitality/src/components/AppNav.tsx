import { useTranslation } from "react-i18next";
import { ThemeToggle } from "@mattbutlerengineering/rialto";
import { SiteNav } from "@mbe/mfe/react";
import { globalNavProps } from "@mbe/site-nav";
import { homeUrl, type HostConfig } from "../lib/host-brand.js";
import styles from "./AppNav.module.css";

interface AppNavProps {
  readonly host: HostConfig;
  /** Staff setting up a venue: the bar carries the wordmark, not the site's other projects (#15402). */
  readonly signedIn?: boolean;
  readonly theme: "light" | "dark";
  readonly onThemeToggle: () => void;
}

/**
 * Top bar for the host serving the app (#7709). On mattbutlerengineering.com
 * the app is one part of the larger site, so a visitor gets the cross-site
 * GlobalNav; staff in venue setup get the brand bar, and after it none (ADR-101). A standalone host
 * (eat-sheet.com) serves only this app: it gets a brand bar whose wordmark
 * links to the host root, and no links to sibling apps that host does not serve.
 */
export function AppNav({ host, signedIn = false, theme, onThemeToggle }: AppNavProps) {
  const { t } = useTranslation();

  if (!host.standalone && !signedIn) {
    return (
      <SiteNav
        currentApp="hospitality"
        theme={theme}
        onThemeToggle={onThemeToggle}
        {...globalNavProps("/hospitality/", {
          marketing: t("shell.globalNav.marketing"),
          hospitality: t("shell.globalNav.hospitality"),
          rialto: t("shell.globalNav.rialto"),
          gen: t("shell.globalNav.gen"),
        })}
      />
    );
  }

  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <a href={homeUrl()} className={styles.brand}>
          {host.brand.logo}
        </a>
        <ThemeToggle theme={theme} onToggle={onThemeToggle} />
      </div>
    </header>
  );
}
