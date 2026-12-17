import type { ReactElement, ReactNode } from "react";
import { identityOf, type ConceptId, type ResourceId } from "./registry.js";
import { PageConceptContext, PageResourceContext } from "./PageResourceContext.js";
import styles from "./PageIdentityScope.module.css";

/**
 * Wraps a page's content in its resource's identity scope: `data-identity` makes the page's cards
 * and header edge take that resource's paint, and the context tells `PageHeader` which chip to
 * draw. A page that names no resource gets `none`, the neutral reset, so nothing is tinted; if it
 * names a concept, the header still draws that concept's sticker (ADR-071).
 * `display: contents`, so the wrapper adds no box to the layout.
 */
export function PageIdentityScope({
  resource,
  concept = null,
  children,
}: {
  readonly resource: ResourceId | null;
  readonly concept?: ConceptId | null;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <PageResourceContext.Provider value={resource}>
      <PageConceptContext.Provider value={concept}>
        <div
          className={styles["scope"]}
          data-identity-scope=""
          data-identity={resource ? identityOf(resource).slot : "none"}
        >
          {children}
        </div>
      </PageConceptContext.Provider>
    </PageResourceContext.Provider>
  );
}
