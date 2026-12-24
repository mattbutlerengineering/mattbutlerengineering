import type { ReactNode } from "react";
import { Skeleton, SkeletonGroup } from "@mattbutlerengineering/rialto";
import styles from "./chatToolSkeleton.module.css";

function ReservationsSkeleton() {
  return (
    <div className={styles.card} data-testid="tool-skeleton-reservations">
      <SkeletonGroup className={styles.stack}>
        <Skeleton variant="heading" width="52%" />
        {[0, 1, 2].map((i) => (
          <div key={i} className={styles.row}>
            <Skeleton variant="circle" width={28} />
            <div className={styles.grow}>
              <Skeleton variant="text" width="68%" />
              <Skeleton variant="text" width="44%" />
            </div>
          </div>
        ))}
      </SkeletonGroup>
    </div>
  );
}

function TablesSkeleton() {
  return (
    <div className={styles.card} data-testid="tool-skeleton-tables">
      <SkeletonGroup className={styles.stack}>
        <Skeleton variant="heading" width="46%" />
        <div className={styles.tableGrid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} variant="rect" height={44} />
          ))}
        </div>
      </SkeletonGroup>
    </div>
  );
}

function GuestsSkeleton() {
  return (
    <div className={styles.card} data-testid="tool-skeleton-guests">
      <SkeletonGroup className={styles.stack}>
        <Skeleton variant="heading" width="44%" />
        {[0, 1].map((i) => (
          <div key={i} className={styles.row}>
            <Skeleton variant="circle" width={36} />
            <div className={styles.grow}>
              <Skeleton variant="text" width="60%" />
              <Skeleton variant="text" width="80%" />
            </div>
          </div>
        ))}
      </SkeletonGroup>
    </div>
  );
}

function WaitlistSkeleton() {
  return (
    <div className={styles.card} data-testid="tool-skeleton-waitlist">
      <SkeletonGroup className={styles.stack}>
        <Skeleton variant="heading" width="48%" />
        {[0, 1, 2].map((i) => (
          <div key={i} className={styles.row}>
            <Skeleton variant="rect" width={36} height={24} />
            <div className={styles.grow}>
              <Skeleton variant="text" width="58%" />
            </div>
            <Skeleton variant="rect" width={48} height={20} />
          </div>
        ))}
      </SkeletonGroup>
    </div>
  );
}

/**
 * Shape-matched Rialto `Skeleton` placeholders for high-frequency hospitality read tools so
 * settled `ResourceCard`s slide in without jarring layout jumps. Returns `undefined` for other
 * tools so `ChatPanel` uses its default read-tool skeleton (and shows nothing for write tools).
 */
export function hospitalityToolSkeleton(toolName: string): ReactNode | undefined {
  switch (toolName) {
    case "list_today_reservations":
      return <ReservationsSkeleton />;
    case "get_table_status":
      return <TablesSkeleton />;
    case "search_guests":
      return <GuestsSkeleton />;
    case "list_waitlist":
      return <WaitlistSkeleton />;
    default:
      return undefined;
  }
}
