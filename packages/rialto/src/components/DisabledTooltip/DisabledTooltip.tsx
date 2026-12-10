import { type ReactNode } from "react";
import { Tooltip } from "../Tooltip/Tooltip";
import { ReasonTarget } from "./ReasonTarget";

/**
 * Wraps a disabled control and says why it is disabled in a tooltip, on hover
 * or keyboard focus. Screen readers get the same reason. The control stays disabled.
 *
 * Not for: hints on enabled controls (use Tooltip).
 * @invalid `disabledReason` without `disabled`: no tooltip is shown.
 * @keyboard Tab - Reaches the control, or its wrapper when natively disabled, and shows the reason
 * @keyboard Escape - Hides the reason
 */
export interface DisabledTooltipProps {
  disabled?: boolean;
  disabledReason?: string;
  children: ReactNode;
}

export function DisabledTooltip({ disabled, disabledReason, children }: DisabledTooltipProps) {
  if (disabled && disabledReason) {
    return (
      <Tooltip content={disabledReason}>
        <ReasonTarget reason={disabledReason}>{children}</ReasonTarget>
      </Tooltip>
    );
  }
  return <>{children}</>;
}
