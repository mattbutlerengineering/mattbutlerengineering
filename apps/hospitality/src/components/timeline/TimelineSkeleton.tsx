import { useTranslation } from "react-i18next";
import { Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import styles from "./TimelineSkeleton.module.css";

// Tracks HEADER_HEIGHT in TimelineGrid.tsx (hour band + now strip), so loading does not shift rows.
const HEADER_HEIGHT = 68;
const ROW_HEIGHT = 60;
const ROW_COUNT = 5;

/**
 * The grid's loading state (ux.md Screen 7): one busy status region holding a header row and five
 * table rows. The text is content, not a label, so it is announced once — and it never carries a
 * count, because there is nothing to count yet (A9.1).
 */
export function TimelineSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true" data-testid="timeline-skeleton" className={styles.root}>
      <Text as="span" className={styles.visuallyHidden}>
        {t("timeline.skeleton.loading")}
      </Text>
      <SkeletonGroup>
        <Skeleton variant="rect" height={HEADER_HEIGHT} />
        {Array.from({ length: ROW_COUNT }, (_, row) => (
          <Skeleton key={row} variant="rect" height={ROW_HEIGHT} />
        ))}
      </SkeletonGroup>
    </div>
  );
}
