import { forwardRef, useCallback, type MouseEvent, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn, variantClass } from "../../utils/class-composer";
import styles from "./Tag.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { focusAfterTagDismiss } from "./focus-after-tag-dismiss";

/* ── Types ───────────────────────────────────── */
type TagVariant = "default" | "accent" | "success" | "error";

/** The label is its own box so a long value can wrap without clipping the dismiss control. */
function TagLabel({ children }: { children: string }) {
  return <span data-rialto-tag-label="">{children}</span>;
}

/**
 * A compact label for categorization, filtering, or selection.
 * When `onClick` is provided the tag renders as an interactive button; otherwise it is a static span.
 *
 * @example
 * <Tag variant="accent" dismissible onDismiss={() => remove(id)}>
 *   Telemetry
 * </Tag>
 * @keyboard Enter / Space - Activates a clickable tag, or removes it on the dismiss button
 * @keyboard focus - After removal, moves to a neighbouring tag or the tag group
 */
export interface TagProps {
  children: string;
  variant?: TagVariant;
  /** Show dismiss button */
  dismissible?: boolean;
  /** Called when dismiss is clicked */
  onDismiss?: () => void;
  /** Clickable tag (for filters) */
  onClick?: () => void;
  /** Selected state (gold fill). When set, the button exposes `aria-pressed`. */
  selected?: boolean;
  /** Icon rendered before label */
  icon?: ReactNode;
  /** Full label when the visible text may wrap or clip, such as a long tag. */
  title?: string;
  /** Custom accessible name for the dismiss button. Overrides the default localized "Remove {children}" label. */
  removeLabel?: string;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const Tag = forwardRef<HTMLElement, TagProps>(
  (
    {
      children,
      variant = "default",
      dismissible = false,
      onDismiss,
      onClick,
      selected,
      icon,
      title,
      removeLabel,
      className = "",
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const isInteractive = !!onClick;
    const isSelected = selected === true;
    const pressedProps = selected === undefined ? {} : { "aria-pressed": selected };
    const classes = cn(
      styles.tag,
      variantClass(styles, variant, "default"),
      isInteractive && styles.interactive,
      isSelected && styles.selected,
      className
    );
    // Wrap only when a title is set, so chips that can clip get a shrinkable label
    // and every other tag keeps its original text node.
    const label = title === undefined ? children : <TagLabel>{children}</TagLabel>;
    const dismissTarget = typeof children === "string" ? children : title;
    const dismissAriaLabel =
      removeLabel ?? (dismissTarget ? messages.removeItem(dismissTarget) : messages.dismiss);

    function handleDismiss(event: MouseEvent<HTMLButtonElement>) {
      focusAfterTagDismiss(event.currentTarget);
      onDismiss?.();
    }

    // Interactive + dismissible: render the clickable label and the dismiss
    // control as SIBLINGS inside a non-interactive chip wrapper so we never
    // nest a <button> inside a <button>.
    if (isInteractive && dismissible) {
      return (
        <span className={classes} data-rialto-tag-chip="" title={title}>
          <motion.button
            ref={ref as React.Ref<HTMLButtonElement>}
            className={styles.labelButton}
            onClick={onClick}
            type="button"
            {...pressedProps}
          >
            {icon && <span className={styles.icon}>{icon}</span>}
            {label}
          </motion.button>
          <button
            className={styles.dismiss}
            onClick={handleDismiss}
            data-rialto-tag-dismiss=""
            aria-label={dismissAriaLabel}
            type="button"
          >
            <svg
              width="8"
              height="8"
              viewBox="0 0 8 8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M1 1l6 6M7 1l-6 6" />
            </svg>
          </button>
        </span>
      );
    }

    if (isInteractive) {
      return (
        <motion.button
          ref={ref as React.Ref<HTMLButtonElement>}
          className={classes}
          data-rialto-tag-chip=""
          title={title}
          onClick={onClick}
          type="button"
          {...pressedProps}
        >
          {icon && <span className={styles.icon}>{icon}</span>}
          {label}
        </motion.button>
      );
    }

    return (
      <span
        ref={ref as React.Ref<HTMLSpanElement>}
        className={classes}
        data-rialto-tag-chip=""
        title={title}
      >
        {icon && <span className={styles.icon}>{icon}</span>}
        {label}
        {dismissible && (
          <button
            className={styles.dismiss}
            onClick={(e) => {
              e.stopPropagation();
              handleDismiss(e);
            }}
            data-rialto-tag-dismiss=""
            aria-label={dismissAriaLabel}
            type="button"
          >
            <svg
              width="8"
              height="8"
              viewBox="0 0 8 8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M1 1l6 6M7 1l-6 6" />
            </svg>
          </button>
        )}
      </span>
    );
  }
);
Tag.displayName = "Tag";

/* ── Animated Tag (for dismissible lists) ───── */
/**
 * A Tag wrapped in a Framer Motion enter/exit animation.
 * Use inside a `TagGroup` so that `AnimatePresence` can track additions and removals.
 *
 * @example
 * <TagGroup>
 *   {tags.map((t) => (
 *     <AnimatedTag key={t} id={t} dismissible onDismiss={() => remove(t)}>
 *       {t}
 *     </AnimatedTag>
 *   ))}
 * </TagGroup>
 * @keyboard Enter / Space - Activates a clickable tag, or removes it on the dismiss button
 * @keyboard focus - After removal, moves to a neighbouring tag or the tag group
 */
export interface AnimatedTagProps extends TagProps {
  /** Unique key for AnimatePresence */
  id: string;
}

export const AnimatedTag = forwardRef<HTMLDivElement, AnimatedTagProps>(
  ({ id: _id, ...props }, ref) => {
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;

    return (
      // No `layout` prop. A shared layout slide translates the chips that are
      // still there while a dismiss click is in flight, and the click misses.
      <motion.div
        ref={ref}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
        transition={motionPreset.spring}
        style={{ display: "inline-flex" }}
      >
        <Tag {...props} />
      </motion.div>
    );
  }
);
AnimatedTag.displayName = "AnimatedTag";

/* ── Tag Group ───────────────────────────────── */
/**
 * A flex container that wraps `AnimatedTag` children with `AnimatePresence` for coordinated enter/exit animations.
 *
 * @example
 * <TagGroup>
 *   <AnimatedTag id="a">Alpha</AnimatedTag>
 *   <AnimatedTag id="b">Beta</AnimatedTag>
 * </TagGroup>
 */
export interface TagGroupProps {
  children: ReactNode;
  className?: string;
}

export const TagGroup = forwardRef<HTMLDivElement, TagGroupProps>(
  ({ children, className = "" }, ref) => {
    const setGroupRef = useCallback(
      (node: HTMLDivElement | null) => {
        // Programmatic focus only. Absent from the tab order, so an empty
        // group can hold focus after its last chip is removed.
        if (node && !node.hasAttribute("tabindex")) node.tabIndex = -1;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref]
    );
    return (
      <div ref={setGroupRef} data-rialto-tag-group="" className={cn(styles.group, className)}>
        <AnimatePresence>{children}</AnimatePresence>
      </div>
    );
  }
);
TagGroup.displayName = "TagGroup";
