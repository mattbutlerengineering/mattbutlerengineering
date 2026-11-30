import type { ReactElement, ReactNode } from "react";
import { identityForTerm } from "./registry.js";

/**
 * An SVG group that takes a resource's identity scope, so a diagram node's stroke can read the
 * identity colors. Any id that is not a resource (an action term) renders a plain group.
 */
export function IdentityGroup({
  resource,
  children,
  testId,
}: {
  readonly resource: string;
  readonly children: ReactNode;
  readonly testId?: string;
}): ReactElement {
  return (
    <g data-testid={testId} data-identity={identityForTerm(resource)?.slot}>
      {children}
    </g>
  );
}
