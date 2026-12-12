import { useMemo, type CSSProperties, type ReactNode } from "react";
import type { VenueTheme } from "@mbe/types";
import { parseVenueTheme, themeToCssVars } from "../../lib/venue-theme.js";

export interface VenueThemeScopeProps {
  /** The public payload's theme (e.g. `PublicVenueConfig.theme`). Absent or unreadable leaves stock rialto. */
  theme?: VenueTheme | null;
  children: ReactNode;
}

/**
 * Guest-facing counterpart to the dashboard's `VenueThemeProvider`: applies a
 * venue's palette by overriding rialto's colour custom properties on a
 * layout-neutral wrapper around the booking widget. Runs the same contrast
 * gate (`parseVenueTheme`), so a theme that fails it leaves stock rialto here too.
 */
export function VenueThemeScope({ theme, children }: VenueThemeScopeProps) {
  const style = useMemo(() => {
    const parsed = parseVenueTheme(theme ? { theme } : null);
    return parsed ? (themeToCssVars(parsed) as CSSProperties) : undefined;
  }, [theme]);
  return <div style={{ display: "contents", ...style }}>{children}</div>;
}
