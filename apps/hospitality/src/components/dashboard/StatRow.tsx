import { useTranslation } from "react-i18next";
import { Skeleton, SkeletonGroup } from "@mattbutlerengineering/rialto";
import type { DashboardStats } from "../../hooks/useDashboardStatsQuery.js";
import { formatPercent } from "../../utils/format.js";
import { KpiStat } from "../KpiStat.js";
import styles from "./StatRow.module.css";

interface StatRowProps {
  readonly stats: DashboardStats;
}

/** The dashboard's six figures, in the tile every page uses (ADR-086 rule 6). */
export function StatRow({ stats }: StatRowProps) {
  const { t, i18n } = useTranslation();
  return (
    <div className={styles.container}>
      <div className={styles.statsRow}>
        <KpiStat label={t("home.stats.reservations")} value={stats.totalReservations} />
        <KpiStat label={t("home.stats.covers")} value={stats.expectedCovers} />
        <KpiStat label={t("home.stats.upcoming")} value={stats.upcomingCount} />
        <KpiStat label={t("home.stats.waitlist")} value={stats.waitlistCount} />
        <KpiStat label={t("home.stats.longestWait")} value={stats.longestWaitMinutes} />
        <KpiStat
          label={t("home.stats.cancellationRate")}
          value={formatPercent(stats.cancellationRate, i18n.language)}
        />
      </div>
    </div>
  );
}

/** Holds the row's place, tile for tile, while the figures load. */
export function StatRowSkeleton() {
  return (
    <div className={styles.container}>
      <SkeletonGroup className={styles.statsRow}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={styles.skeletonTile} />
        ))}
      </SkeletonGroup>
    </div>
  );
}
