import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../utils/class-composer";
import styles from "./InputGroup.module.css";

/**
 * Visually connects adjacent form controls (Input, Button, Select) into a
 * single row by stripping internal border-radii and collapsing double borders.
 * The row is as wide as its controls and never wider than its container.
 *
 * @example
 * <InputGroup>
 *   <Input placeholder="Search..." />
 *   <Button variant="primary">Go</Button>
 * </InputGroup>
 */
export interface InputGroupProps extends HTMLAttributes<HTMLDivElement> {
  /** Adjacent form controls joined into one row. */
  children?: ReactNode;
  /** Extra class names applied to the group wrapper. */
  className?: string;
  /**
   * Accessible name for the group. Pass this when the surrounding context
   * does not already name the joined controls.
   */
  "aria-label"?: string;
  /** ID of the element that names the group. */
  "aria-labelledby"?: string;
}

export const InputGroup = forwardRef<HTMLDivElement, InputGroupProps>(
  ({ className, children, ...props }, ref) => {
    return (
      <div ref={ref} className={cn(styles.group, className)} role="group" {...props}>
        {children}
      </div>
    );
  }
);

InputGroup.displayName = "InputGroup";
