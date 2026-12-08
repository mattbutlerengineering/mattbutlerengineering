import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperFold.module.css";

/**
 * A tri-fold sheet of paper — a menu card, an invitation, a booking keepsake.
 * The two side flaps swing open in 3D around their creases, the end flap first.
 * It unfolds once when it first appears and again whenever `open` flips back to
 * true. For rare reveal moments, not for something a person opens all day.
 *
 * While folded only the `cover` is readable; the three panels are `inert`.
 *
 * @example
 * <PaperFold cover="Dinner" start={<Starters />} end={<Desserts />}>
 *   <Mains />
 * </PaperFold>
 */
export interface PaperFoldProps extends HTMLAttributes<HTMLDivElement> {
  /** Content of the flap on the inline-start side. */
  start: ReactNode;
  /** Content of the center panel. */
  children: ReactNode;
  /** Content of the flap on the inline-end side. */
  end: ReactNode;
  /** Printed on the outside of the top flap, readable while folded. */
  cover?: ReactNode;
  /** Whether the sheet is unfolded. @default true */
  open?: boolean;
  /** Panel width preset. @default "md" */
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASS = { sm: styles.sizeSm, md: styles.sizeMd, lg: styles.sizeLg } as const;

/** Removes a face from the tab order and the accessibility tree while it is turned away. */
const concealed = (hidden: boolean) =>
  hidden ? ({ inert: true, "aria-hidden": true } as const) : {};

/**
 * `:dir()` is a DOM query here. getComputedStyle would style the flaps before
 * the direction is known and start the mount swing from the inherited side, so
 * it is only the fallback for engines without `:dir()`.
 */
function resolvedDirection(node: Element) {
  try {
    return node.matches(":dir(rtl)") ? "rtl" : "ltr";
  } catch {
    return getComputedStyle(node).direction;
  }
}

/**
 * CSS cannot select on what `dir="auto"` resolved to (see the stylesheet), so
 * copy it to `data-direction`. Reread on every render: the content decides it.
 */
function useAutoDirection(dir: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = ref.current!;
    if (dir === "auto") node.dataset.direction = resolvedDirection(node);
    else delete node.dataset.direction;
  });

  return ref;
}

export const PaperFold = forwardRef<HTMLDivElement, PaperFoldProps>(
  ({ start, children, end, cover, open = true, size = "md", className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();
    const rootRef = useAutoDirection(rest.dir);
    useImperativeHandle(ref, () => rootRef.current!, [rootRef]);

    return (
      <div
        ref={rootRef}
        data-open={open}
        data-reduced-motion={reduced}
        className={cn(styles.paperFold, SIZE_CLASS[size], reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={cn(styles.flap, styles.start)} data-panel="start">
          <div className={styles.face} {...concealed(!open)}>
            {start}
          </div>
          <div className={styles.back} aria-hidden="true" />
        </div>
        <div className={styles.center} data-panel="center">
          <div className={styles.face} {...concealed(!open)}>
            {children}
          </div>
        </div>
        <div className={cn(styles.flap, styles.end)} data-panel="end">
          <div className={styles.face} {...concealed(!open)}>
            {end}
          </div>
          <div className={styles.back} {...concealed(open)}>
            {cover}
          </div>
        </div>
      </div>
    );
  }
);

PaperFold.displayName = "PaperFold";
