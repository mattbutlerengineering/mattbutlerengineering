import {
  forwardRef,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  type HTMLAttributes,
} from "react";
import { motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn, variantClass } from "../../utils/class-composer";
import { useDirection } from "../../hooks/useDirection";
import styles from "./SegmentedControl.module.css";

/**
 * Describes a single option within a `SegmentedControl`.
 */
export interface Segment {
  id: string;
  label: string;
  /**
   * Accessible name for the segment, when `label` is shortened to fit and a
   * screen reader needs the full wording. Keep the visible `label` inside it
   * (WCAG 2.5.3 Label in Name). Defaults to `label`.
   */
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Pill-style toggle for switching between a small set of mutually exclusive options.
 * A spring-animated indicator slides behind the active segment. Implements `role="radiogroup"`.
 *
 * `aria-label` / `aria-labelledby` are routed to the inner element carrying
 * `role="radiogroup"` rather than the outer wrapper — a name on the wrapper
 * leaves the radiogroup itself unnamed, which axe does not flag.
 *
 * Not for: switching content panels (use Tabs) or many options (use Select).
 * @example
 * <SegmentedControl
 *   segments={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }]}
 *   value={view}
 *   onChange={setView}
 * />
 * @keyboard Arrow keys - Move to and select the next or previous segment, wrapping
 * @keyboard Home / End - Selects the first or last segment
 * @keyboard focus - The control is one tab stop
 */
export interface SegmentedControlProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  segments: Segment[];
  /** Currently selected segment id */
  value: string;
  /** Selection change callback */
  onChange: (id: string) => void;
  size?: "sm" | "md";
  /**
   * When the segments cannot fit on one row, stack them instead of scrolling
   * the track. The sliding indicator follows the selected segment onto
   * whichever row it lands on. Off by default so existing one-row controls
   * keep horizontal overflow scrolling.
   */
  wrap?: boolean;
}

export const SegmentedControl = forwardRef<HTMLDivElement, SegmentedControlProps>(
  (
    {
      segments,
      value,
      onChange,
      size = "md",
      wrap = false,
      className,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      ...props
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const segmentRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const dir = useDirection(containerRef);

    const [indicator, setIndicator] = useState({ offset: 0, width: 0, top: 0, height: 0 });

    const measure = useCallback(() => {
      const container = containerRef.current;
      if (!container) return;
      // Overflow stays visible until the segments actually exceed the track,
      // so a fitting control does not clip its focus glow.
      // Wrap measures the one-row width: a wrapping track already fits, so
      // scrollWidth would hide the overflow that stacking is meant to solve.
      const previousWrap = container.style.flexWrap;
      const previousDirection = container.style.flexDirection;
      if (wrap) {
        container.style.flexWrap = "nowrap";
        container.style.flexDirection = "row";
      }
      const overflowing = container.scrollWidth > container.clientWidth + 1;
      if (wrap) {
        container.style.flexWrap = previousWrap;
        container.style.flexDirection = previousDirection;
        const stacked = overflowing ? "true" : "false";
        if (container.dataset.stacked !== stacked) container.dataset.stacked = stacked;
        if (container.dataset.overflowing !== "false") container.dataset.overflowing = "false";
      } else {
        const next = overflowing ? "true" : "false";
        if (container.dataset.overflowing !== next) container.dataset.overflowing = next;
      }
      const el = segmentRefs.current.get(value);
      if (!el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      // Round to whole pixels: an un-rounded offset/width anti-aliases its
      // edge differently run to run even when nothing visually changed,
      // which flaked the `light / segmentedcontrol-default` visual snapshot
      // in CI (#8515). scrollLeft keeps that same number when the track has
      // not scrolled, and keeps the indicator under the segment once it has.
      const scrollAdjust = dir === "rtl" ? -container.scrollLeft : container.scrollLeft;
      setIndicator({
        offset: Math.round(
          (dir === "rtl" ? cRect.right - eRect.right : eRect.left - cRect.left) + scrollAdjust
        ),
        width: Math.round(eRect.width),
        top: Math.round(eRect.top - cRect.top),
        height: Math.round(eRect.height),
      });
    }, [value, dir, wrap]);

    useLayoutEffect(() => {
      measure();
    }, [measure]);

    // Bring the selected segment into a track that scrolls. Not scrollIntoView: that also scrolls
    // the page, on load. After measure, which makes an overflowing track scrollable.
    useLayoutEffect(() => {
      const container = containerRef.current;
      const el = segmentRefs.current.get(value);
      if (!container || !el || container.scrollWidth <= container.clientWidth + 1) return;
      const track = container.getBoundingClientRect();
      const segment = el.getBoundingClientRect();
      if (segment.left < track.left) container.scrollLeft += segment.left - track.left;
      else if (segment.right > track.right) container.scrollLeft += segment.right - track.right;
    }, [value]);

    useEffect(() => {
      const container = containerRef.current;
      window.addEventListener("resize", measure);
      const observer =
        typeof ResizeObserver === "undefined" || !container
          ? null
          : new ResizeObserver(() => {
              measure();
            });
      if (container) observer?.observe(container);
      return () => {
        window.removeEventListener("resize", measure);
        observer?.disconnect();
      };
    }, [measure]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
      const enabledSegments = segments.filter((s) => !s.disabled);
      // No match: the fallback tab stop is the first enabled item.
      const currentIndex = Math.max(
        0,
        enabledSegments.findIndex((s) => s.id === value)
      );
      let next: number | null = null;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        next = (currentIndex + 1) % enabledSegments.length;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        next = (currentIndex - 1 + enabledSegments.length) % enabledSegments.length;
      } else if (e.key === "Home") {
        next = 0;
      } else if (e.key === "End") {
        next = enabledSegments.length - 1;
      }

      if (next !== null) {
        e.preventDefault();
        const id = enabledSegments[next]?.id;
        if (id) {
          onChange(id);
          segmentRefs.current.get(id)?.focus();
        }
      }
    };

    // Roving tabindex needs exactly one stop: when `value` matches no segment,
    // fall back to the first enabled segment so the group stays reachable.
    const tabStopId = segments.some((s) => s.id === value)
      ? value
      : segments.find((s) => !s.disabled)?.id;

    return (
      <div
        ref={ref}
        className={cn(
          styles.container,
          variantClass(styles, size, "md"),
          wrap && styles.wrap,
          className
        )}
        {...props}
      >
        <div
          ref={containerRef}
          className={styles.track}
          role="radiogroup"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          tabIndex={-1}
          onKeyDown={handleKeyDown}
        >
          {/* Sliding indicator */}
          {indicator.width > 0 && (
            <motion.div
              layout={!shouldReduceMotion}
              className={styles.indicator}
              style={{
                insetInlineStart: indicator.offset,
                width: indicator.width,
                ...(wrap
                  ? {
                      top: indicator.top,
                      height: indicator.height,
                      bottom: "auto",
                    }
                  : {}),
              }}
              transition={motionPreset.spring}
            />
          )}

          {segments.map((segment) => {
            const active = segment.id === value;
            return (
              <motion.button
                type="button"
                key={segment.id}
                ref={(el) => {
                  if (el) segmentRefs.current.set(segment.id, el);
                }}
                className={cn(styles.segment, active && styles.segmentActive)}
                role="radio"
                aria-checked={active}
                aria-label={segment.ariaLabel}
                tabIndex={segment.id === tabStopId ? 0 : -1}
                aria-disabled={segment.disabled || undefined}
                onClick={
                  segment.disabled
                    ? (e: React.MouseEvent) => e.preventDefault()
                    : () => onChange(segment.id)
                }
              >
                {segment.label}
              </motion.button>
            );
          })}
        </div>
      </div>
    );
  }
);

SegmentedControl.displayName = "SegmentedControl";
