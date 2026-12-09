import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { VisuallyHidden } from "../VisuallyHidden/VisuallyHidden";
import styles from "./DisabledTooltip.module.css";

const CONTROLS = "button, input, select, textarea, [tabindex]";

function findFocusableControl(root: HTMLElement): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>(CONTROLS)).find(
    (el) => el.tabIndex >= 0 && !el.matches(":disabled")
  );
}

function describedByIds(el: HTMLElement): string[] {
  return (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
}

/** Adds `id` to the element's description and returns the undo. */
function addDescription(el: HTMLElement, id: string): () => void {
  el.setAttribute("aria-describedby", [...describedByIds(el), id].join(" "));
  return () => {
    const rest = describedByIds(el).filter((other) => other !== id);
    if (rest.length > 0) el.setAttribute("aria-describedby", rest.join(" "));
    else el.removeAttribute("aria-describedby");
  };
}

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
  const reasonId = useId();

  // Runs after each render, since the child decides which element is focusable.
  // Imperative DOM, not state: rialto bans setState in effects.
  useLayoutEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    const control = findFocusableControl(target);
    if (control) return addDescription(control, reasonId);

    target.tabIndex = 0;
    target.setAttribute("role", "group");
    target.setAttribute("aria-labelledby", reasonId);
    return () => {
      target.removeAttribute("tabindex");
      target.removeAttribute("role");
      target.removeAttribute("aria-labelledby");
    };
  });

  return (
    <div ref={targetRef} className={styles.target}>
      {children}
      <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
    </div>
  );
}
