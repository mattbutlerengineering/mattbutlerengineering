import type { ReactNode } from "react";
import { Skeleton, SkeletonGroup } from "@mattbutlerengineering/rialto";

interface LoadingScopeProps {
  /** The days are still being read (and the read has not failed). */
  readonly pending: boolean;
  /** Renders the days; `placeholder` is what a day without its summary shows, `null` once loaded. */
  readonly children: (placeholder: ReactNode) => ReactNode;
}

/**
 * ADR-057: one announced loading region around a whole grid or list, not one per day cell (a
 * group per cell piled up dozens of role="status" regions).
 */
export function LoadingScope({ pending, children }: LoadingScopeProps) {
  return pending ? (
    <SkeletonGroup>{children(<Skeleton variant="text" width="100%" height={16} />)}</SkeletonGroup>
  ) : (
    <>{children(null)}</>
  );
}
