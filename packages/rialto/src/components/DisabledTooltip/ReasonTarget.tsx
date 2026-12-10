import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { VisuallyHidden } from "../VisuallyHidden/VisuallyHidden";
import {
  addDescription,
  clearTabStop,
  findFocusableControl,
  removeDescription,
  setTabStop,
} from "./reason-dom";
import styles from "./DisabledTooltip.module.css";

export interface ReasonTargetProps {
  reason: string;
  children: ReactNode;
}

/**
 * Makes the disabled reason reachable without a pointer. A control that can
 * still take focus (`aria-disabled`) gets the reason as its description. A
 * natively disabled one cannot be focused, so this wrapper becomes the tab stop;
 * the control itself stays disabled.
 *
 * Takes no other props on purpose: Tooltip clones its child with the bubble's
 * id, which would announce the reason a second time.
 */
export function ReasonTarget({ reason, children }: ReasonTargetProps) {
  const targetRef = useRef<HTMLDivElement>(null);
  const describedRef = useRef<HTMLElement>(undefined);
  const reasonId = useId();

  // Runs after each render, since the child decides which element is focusable.
  // No cleanup: it would run before every re-render (the tooltip opening is one)
  // and blur the focused tab stop. Imperative DOM, not state: rialto bans
  // setState in effects.
  useLayoutEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    const control = findFocusableControl(target);
    const previous = describedRef.current;
    if (previous && previous !== control) removeDescription(previous, reasonId);
    describedRef.current = control;

    if (control) {
      clearTabStop(target);
      addDescription(control, reasonId);
    } else {
      setTabStop(target, reasonId);
    }
  });

  return (
    <div ref={targetRef} className={styles.target}>
      {children}
      <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
    </div>
  );
}
