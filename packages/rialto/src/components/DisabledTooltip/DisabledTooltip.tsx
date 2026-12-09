import { type ReactNode } from "react";
import { Tooltip } from "../Tooltip/Tooltip";

/**
 * Wraps a disabled control and says why it is disabled in a tooltip.
 *
 * Not for: hints on enabled controls (use Tooltip).
 * @invalid `disabledReason` without `disabled`: no tooltip is shown.
 */
export interface DisabledTooltipProps {
  disabled?: boolean;
  disabledReason?: string;
  children: ReactNode;
}

export function DisabledTooltip({ disabled, disabledReason, children }: DisabledTooltipProps) {
  if (disabled && disabledReason) {
    return (
      <Tooltip content={disabledReason} showOnFocus={false}>
        {children}
      </Tooltip>
    );
  }
  return <>{children}</>;
}
