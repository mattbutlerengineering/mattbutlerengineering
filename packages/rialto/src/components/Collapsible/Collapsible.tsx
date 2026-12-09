import { forwardRef, useState, useId, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./Collapsible.module.css";

/**
 * Single expand/collapse section with an animated content region.
 *
 * Works in both controlled (`open` + `onOpenChange`) and uncontrolled
 * (`defaultOpen`) modes. The expand/collapse transition uses spring physics
 * and respects `prefers-reduced-motion`.
 *
 * @example
 * <Collapsible trigger="Show details">
 *   <Text>Hidden content revealed on expand.</Text>
 * </Collapsible>
 * @keyboard Enter / Space - Shows or hides the content
 */
export interface CollapsibleProps {
  /** Controlled open state */
  open?: boolean;
  /** Callback when open state changes */
  onOpenChange?: (open: boolean) => void;
  /** Default open state (uncontrolled) */
  defaultOpen?: boolean;
  /** Trigger element */
  trigger: ReactNode;
  /** Collapsible content */
  children: ReactNode;
  disabled?: boolean;
  /** Wrap the trigger button in a heading element for document structure (a11y) */
  headingTag?: "h2" | "h3" | "h4" | "h5" | "h6";
  className?: string;
}

function Chevron({ open }: { open: boolean }) {
  const motionPreset = useMotionPreset();
  return (
    <motion.svg
      className={styles.chevron}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      animate={{ rotate: open ? 180 : 0 }}
      transition={motionPreset.springGentle}
    >
      <path d="M3 5.5l4 4 4-4" />
    </motion.svg>
  );
}

export const Collapsible = forwardRef<HTMLDivElement, CollapsibleProps>(
  (
    {
      open: controlledOpen,
      onOpenChange,
      defaultOpen = false,
      trigger,
      children,
      disabled = false,
      headingTag: HeadingTag,
      className,
    },
    ref
  ) => {
    const [internalOpen, setInternalOpen] = useState(defaultOpen);
    const isControlled = controlledOpen !== undefined;
    const isOpen = isControlled ? controlledOpen : internalOpen;
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;

    const contentId = useId();
    const triggerId = useId();

    const toggle = () => {
      if (disabled) return;
      const next = !isOpen;
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    };

    const triggerButton = (
      <motion.button
        type="button"
        id={triggerId}
        className={styles.trigger}
        onClick={toggle}
        aria-disabled={disabled || undefined}
        aria-expanded={isOpen}
        aria-controls={isOpen ? contentId : undefined}
        data-open={isOpen}
        layout={shouldReduceMotion ? false : "position"}
        transition={motionPreset.springGentle}
      >
        <span className={styles.triggerLabel}>{trigger}</span>
        <Chevron open={isOpen} />
      </motion.button>
    );

    return (
      <motion.div
        ref={ref}
        className={cn(styles.collapsible, className)}
        layout={shouldReduceMotion ? false : true}
        transition={motionPreset.springGentle}
      >
        {HeadingTag ? (
          <HeadingTag className={styles.heading}>{triggerButton}</HeadingTag>
        ) : (
          triggerButton
        )}

        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div
              className={styles.content}
              id={contentId}
              role="region"
              aria-labelledby={triggerId}
              layout={shouldReduceMotion ? false : "position"}
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0 }}
              transition={motionPreset.springGentle}
            >
              <div className={styles.contentInner}>{children}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    );
  }
);

Collapsible.displayName = "Collapsible";
