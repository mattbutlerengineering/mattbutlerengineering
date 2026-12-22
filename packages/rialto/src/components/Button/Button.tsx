import { forwardRef, type ButtonHTMLAttributes } from "react";
import { motion, type HTMLMotionProps } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { Loader2 } from "lucide-react";
import { cn, variantClass } from "../../utils/class-composer";
import styles from "./Button.module.css";

type MotionButtonProps = HTMLMotionProps<"button">;

/**
 * Primary action trigger with tactile press feedback.
 * Use for any clickable action -- forms, dialogs, toolbar controls, etc.
 * The button scales down slightly on press to simulate physical depth change.
 *
 * @example
 * <Button variant="primary" size="md" onClick={handleSave}>
 *   Save changes
 * </Button>
 * @keyboard Enter / Space - Activates the button
 */
export interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "style" | "className"
> {
  /** Visual style: `"primary"` (gold fill), `"secondary"` (aluminum outline), `"ghost"` (no border). */
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  /** When true, shows a spinner and disables the button */
  isLoading?: boolean;
  /** Optional text to show while loading. If omitted, original children are shown. */
  loadingText?: string;
  /** Announce the loading label (and the restored label) in a polite live region. Off by default: a live region on every button would be noisy. */
  announce?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "secondary",
      size = "md",
      className,
      children,
      disabled,
      isLoading,
      loadingText,
      announce,
      onClick,
      type = "button",
      ...props
    },
    ref
  ) => {
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const useStatic = useStaticReducedMotion(shouldReduceMotion);

    const classes = cn(
      styles.button,
      styles[variant],
      variantClass(styles, size, "md"),
      isLoading && styles.isLoading,
      className
    );

    const isDisabled = disabled || isLoading;
    const isAriaDisabled = props["aria-disabled"] === true || props["aria-disabled"] === "true";
    const groupControl = variant === "ghost" ? "button-ghost" : "button";

    const content = (
      <>
        {isLoading && (
          <Loader2 className={styles.spinner} size={size === "sm" ? 14 : 18} aria-hidden />
        )}
        <span
          className={isLoading ? styles.contentHidden : undefined}
          aria-live={announce ? "polite" : undefined}
          aria-atomic={announce ? true : undefined}
        >
          {isLoading && loadingText ? loadingText : children}
        </span>
      </>
    );

    if (useStatic) {
      return (
        <button
          ref={ref}
          type={type}
          data-rialto-group-control={groupControl}
          className={classes}
          disabled={isDisabled}
          aria-busy={isLoading || undefined}
          onClick={onClick}
          {...props}
        >
          {content}
        </button>
      );
    }

    return (
      <motion.button
        ref={ref}
        type={type}
        data-rialto-group-control={groupControl}
        className={classes}
        disabled={isDisabled}
        aria-busy={isLoading || undefined}
        onClick={onClick}
        whileTap={isDisabled || isAriaDisabled || shouldReduceMotion ? undefined : "pressed"}
        variants={{
          pressed: {
            scale: 0.975,
            y: 1,
          },
        }}
        transition={motionPreset.precision}
        {...(props as MotionButtonProps)}
      >
        {content}
      </motion.button>
    );
  }
);

Button.displayName = "Button";
