import { Text } from "@mattbutlerengineering/rialto";
import styles from "./DoDont.module.css";

export interface DoDontItem {
  /** The recommended practice. */
  do: string;
  /** The anti-pattern it replaces. */
  dont: string;
  /** Why the practice wins; shown under the pair when given. */
  why?: string;
}

export interface DoDontProps {
  items: readonly DoDontItem[];
}

/**
 * Paired best practice and anti-pattern. The words "Do" and "Don't" carry the
 * meaning; colour only reinforces it.
 */
export function DoDont({ items }: DoDontProps) {
  return (
    <ul className={styles.list} aria-label="Do and don't">
      {items.map((item) => (
        <li key={item.do} className={styles.pair}>
          <ul className={styles.pairGrid} aria-label={item.do}>
            <li className={`${styles.side} ${styles.do}`}>
              <Text variant="caption" color="secondary" as="span" className={styles.tag}>
                Do
              </Text>
              <Text variant="body" color="primary" as="span">
                {item.do}
              </Text>
            </li>
            <li className={`${styles.side} ${styles.dont}`}>
              <Text variant="caption" color="secondary" as="span" className={styles.tag}>
                {"Don't"}
              </Text>
              <Text variant="body" color="primary" as="span">
                {item.dont}
              </Text>
            </li>
          </ul>
          {item.why ? (
            <Text variant="caption" color="secondary" as="p" className={styles.why}>
              {item.why}
            </Text>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

DoDont.displayName = "DoDont";
