import { useContext, type ReactNode } from "react";
import { Text, Stack } from "@mattbutlerengineering/rialto";
import {
  PageConceptContext,
  PageResourceContext,
} from "../resource-identity/PageResourceContext.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import type { PageWidth } from "./PageBody.js";
import edge from "../resource-identity/identity-edge.module.css";
import styles from "./PageHeader.module.css";

interface PageHeaderProps {
  title: string;
  /** Plain text, or a node that brings its own typography (the Availability Today line). */
  description?: ReactNode;
  /** Inline-end content on the title row; wraps beneath the title below 768px. */
  aside?: ReactNode;
  /** On a phone keep the aside on the title's row (a short action row) instead of a row of its own. */
  asideBesideTitle?: boolean;
  /** The page body's width, so the actions end where the content ends. */
  width?: PageWidth;
}

export function PageHeader({
  title,
  description,
  aside,
  asideBesideTitle = false,
  width = "full",
}: PageHeaderProps) {
  const resource = useContext(PageResourceContext);
  const concept = useContext(PageConceptContext);
  const sticker = resource ?? concept;
  const className = (
    aside
      ? [styles.header, styles.withAside, asideBesideTitle ? styles.asideBesideTitle : ""]
      : [styles.header]
  )
    .concat(resource ? [edge["edge"] ?? ""] : [])
    .filter(Boolean)
    .join(" ");
  return (
    <div className={className} data-width={width} data-identity-edge={resource ? "" : undefined}>
      <Stack gap="xs">
        <div className={styles.titleRow}>
          {sticker && <ResourceChip resource={sticker} size={32} />}
          {/* tabIndex={-1}: useFocusAfter's pageHeading target lands here after a load or Retry. */}
          <Text as="h1" variant="display" color="primary" tabIndex={-1}>
            {title}
          </Text>
        </div>
        {description &&
          (typeof description === "string" ? (
            <Text variant="caption" color="secondary">
              {description}
            </Text>
          ) : (
            description
          ))}
      </Stack>
      {aside && <div className={styles.aside}>{aside}</div>}
    </div>
  );
}
