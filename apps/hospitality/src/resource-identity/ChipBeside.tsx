import type { ReactElement, ReactNode } from "react";
import { ResourceChip, type ResourceChipSize } from "./ResourceChip.js";
import styles from "./ChipBeside.module.css";

/**
 * A resource's chip leading its name, for a card title or a table name cell. The chip is
 * decorative (`aria-hidden`), so the name beside it stays the accessible text.
 */
export function ChipBeside({
  resource,
  size = 20,
  children,
}: {
  readonly resource: string;
  readonly size?: ResourceChipSize;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span className={styles["beside"]}>
      <ResourceChip resource={resource} size={size} />
      <span className={styles["name"]}>{children}</span>
    </span>
  );
}
