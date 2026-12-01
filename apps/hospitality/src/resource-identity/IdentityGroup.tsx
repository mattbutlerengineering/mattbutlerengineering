import type { ReactElement, ReactNode, SVGProps } from "react";
import { identityForTerm } from "./registry.js";

/**
 * An SVG group that takes a resource's identity scope, so a diagram node's stroke can read the
 * identity colors. Any id that is not a resource (an action term) renders a plain group.
 */
export function IdentityGroup({
  resource,
  children,
  testId,
  groupProps,
}: {
  readonly resource: string;
  readonly children: ReactNode;
  readonly testId?: string;
  /** Extra attributes for the group, such as a state hook or pointer handlers. */
  readonly groupProps?: SVGProps<SVGGElement> & Record<`data-${string}`, string>;
}): ReactElement {
  return (
    <g {...groupProps} data-testid={testId} data-identity={identityForTerm(resource)?.slot}>
      {children}
    </g>
  );
}
