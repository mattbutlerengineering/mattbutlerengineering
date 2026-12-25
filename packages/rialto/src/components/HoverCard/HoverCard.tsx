import {
  forwardRef,
  useState,
  useRef,
  useCallback,
  useLayoutEffect,
  cloneElement,
  isValidElement,
  Fragment,
  type ReactNode,
  type ReactElement,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { shiftIntoViewport } from "../../hooks/floating-position";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./HoverCard.module.css";

/* ── Types ───────────────────────────────────── */
type Placement = "top" | "bottom";

/**
 * A rich hover preview card that appears when the user hovers or focuses the trigger.
 * Unlike Tooltip, HoverCard is intended for richer content (images, metadata, links)
 * and remains open while the pointer is inside the card itself.
 *
 * Not for: anything touch users must reach (use Popover) or a short label (use Tooltip).
 * @example
 * <HoverCard content={<UserProfilePreview user={user} />} placement="bottom">
 *   <a href={`/users/${user.id}`}>{user.name}</a>
 * </HoverCard>
 * @keyboard Tab - Focusing the trigger opens the card
 * @keyboard Escape - Closes the card
 * @keyboard focus - Stays on the trigger when the card opens
 */
export interface HoverCardProps {
  /** The trigger element — hovered to open the card */
  children: ReactElement;
  /** Rich content rendered inside the glass panel */
  content: ReactNode;
  /** Placement relative to trigger */
  placement?: Placement;
  /** Delay in ms before showing (default 400ms) */
  openDelay?: number;
  /** Delay in ms before hiding after mouse leaves (default 200ms) */
  closeDelay?: number;
  /** Render inline phrasing elements (`<span>`) so the card can live inside a `<p>` without invalid HTML nesting. */
  inline?: boolean;
  /** Additional class on the panel */
  className?: string;
}

const NATIVE_FOCUSABLE = new Set(["button", "input", "select", "textarea", "summary"]);

/**
 * HoverCard opens from focus on its trigger, but it used to render whatever
 * element it was given. A `<span>`, `<p>`, or Text (a paragraph) is not in the
 * tab order, so keyboard users could never focus it. Native buttons and links
 * already are; an explicit tabIndex is left alone (including -1).
 */
function withFocusableTrigger(child: ReactElement): ReactElement {
  if (!isValidElement(child) || child.type === Fragment) return child;
  const props = child.props as { tabIndex?: number; href?: unknown };
  if (props.tabIndex != null) return child;
  if (typeof child.type === "string") {
    if (child.type === "a" && typeof props.href === "string" && props.href.length > 0) {
      return child;
    }
    if (NATIVE_FOCUSABLE.has(child.type)) return child;
  }
  return cloneElement(child as ReactElement<{ tabIndex?: number }>, { tabIndex: 0 });
}

/* ── Motion origins per placement ────────────── */
const motionOrigin: Record<Placement, { y: number; scale: number }> = {
  top: { y: 6, scale: 0.96 },
  bottom: { y: -6, scale: 0.96 },
};

/* ── Component ──────────────────────────────── */
export const HoverCard = forwardRef<HTMLElement, HoverCardProps>(
  (
    {
      children,
      content,
      placement = "bottom",
      openDelay = 400,
      closeDelay: closeDelayMs = 200,
      inline = false,
      className,
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const [open, setOpen] = useState(false);
    const openTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);
    const closeTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const panelRef = useRef<HTMLElement>(null);

    // The panel is centred on its trigger (`translate: -50%`). On a 375px
    // screen a short trigger near the left edge opens the card at a negative
    // x and the viewport clips the text. Nudge it by the same physical
    // margin Tooltip uses. A card that already fits keeps its stylesheet
    // position, so desktop previews do not move. `offsetWidth` ignores the
    // opening scale, so the shift is the position the card lands on.
    useLayoutEffect(() => {
      const panel = panelRef.current;
      if (!open || !panel) return;

      const fit = () => {
        panel.style.marginLeft = "";
        const width = panel.offsetWidth;
        if (width === 0) return;
        const box = panel.getBoundingClientRect();
        const shift = shiftIntoViewport(
          box.left + box.width / 2 - width / 2,
          width,
          document.documentElement.clientWidth
        );
        if (shift !== 0) panel.style.marginLeft = `${shift}px`;
      };

      fit();
      window.addEventListener("resize", fit);
      return () => {
        window.removeEventListener("resize", fit);
        panel.style.marginLeft = "";
      };
    }, [open]);

    const scheduleOpen = useCallback(() => {
      clearTimeout(closeTimeoutRef.current);
      openTimeoutRef.current = setTimeout(() => setOpen(true), openDelay);
    }, [openDelay]);

    const scheduleClose = useCallback(() => {
      clearTimeout(openTimeoutRef.current);
      closeTimeoutRef.current = setTimeout(() => setOpen(false), closeDelayMs);
    }, [closeDelayMs]);

    const cancelClose = useCallback(() => {
      clearTimeout(closeTimeoutRef.current);
    }, []);

    const closeImmediate = useCallback(() => {
      clearTimeout(openTimeoutRef.current);
      clearTimeout(closeTimeoutRef.current);
      setOpen(false);
    }, []);

    useEscapeKey(closeImmediate, open);

    const origin = motionOrigin[placement];

    const Wrapper = inline ? "span" : "div";
    const MotionPanel = inline ? motion.span : motion.div;

    return (
      <Wrapper
        ref={ref as React.Ref<never>}
        className={cn(styles.wrapper, className)}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={scheduleOpen}
        onBlur={scheduleClose}
      >
        {withFocusableTrigger(children)}
        <AnimatePresence>
          {open && (
            <MotionPanel
              ref={panelRef as React.Ref<never>}
              className={cn(styles.panel, styles[placement])}
              role="dialog"
              aria-label={messages.preview}
              onMouseEnter={cancelClose}
              onMouseLeave={scheduleClose}
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, ...origin }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, ...origin }}
              transition={motionPreset.springGentle}
            >
              {content}
            </MotionPanel>
          )}
        </AnimatePresence>
      </Wrapper>
    );
  }
);
HoverCard.displayName = "HoverCard";
