import { ThemeToggle } from "@mattbutlerengineering/rialto";
import { currentHostConfig, homeUrl } from "../lib/host-brand.js";
import styles from "./SiteRow.module.css";

interface SiteRowProps {
  readonly theme: "light" | "dark";
  readonly onThemeToggle: () => void;
}

/** The side nav's last row: the one way back to the site, and the theme (ADR-101). */
export function SiteRow({ theme, onThemeToggle }: SiteRowProps) {
  return (
    <div className={styles.row}>
      <a href={homeUrl()} className={styles.brand}>
        {currentHostConfig().brand.logo}
      </a>
      <ThemeToggle theme={theme} onToggle={onThemeToggle} />
    </div>
  );
}
