import type { ReactElement, ReactNode } from "react";
import { identityOf, type ResourceId } from "./registry.js";
import { PageResourceContext } from "./PageResourceContext.js";
import styles from "./PageIdentityScope.module.css";

/**
 * Wraps a page's content in its resource's identity scope: `data-identity` makes the page's cards
 * and header edge take that resource's paint, and the context tells `PageHeader` which chip to
 * draw. A page that names no resource gets `none`, the neutral reset, so nothing is tinted.
 * `display: contents`, so the wrapper adds no box to the layout.
 */
export function PageIdentityScope({
  resource,
  children,
}: {
  readonly resource: ResourceId | null;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <PageResourceContext.Provider value={resource}>
      <div
        className={styles["scope"]}
        data-identity-scope=""
        data-identity={resource ? identityOf(resource).slot : "none"}
      >
        {children}
      </div>
    </PageResourceContext.Provider>
  );
}
