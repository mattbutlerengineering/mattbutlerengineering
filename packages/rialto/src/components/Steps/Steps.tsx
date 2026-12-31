import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { motion } from "framer-motion";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { VisuallyHidden } from "../VisuallyHidden";
import styles from "./Steps.module.css";

/* ── Types ───────────────────────────────────── */

/**
 * Describes a single step in a multi-step flow.
 *
 * @example
 * const step: StepItem = {
 *   label: "Shipping",
 *   description: "Enter your address",
 * };
 */
export interface StepItem {
  label: string;
  description?: string;
  /**
   * Set `false` to show a step before `currentStep` as not complete (number, not check mark),
   * for flows where earlier steps can be stopped or skipped. Defaults to complete.
   */
  completed?: boolean;
}

/**
 * Multi-step progress indicator for wizards, checkout flows, or onboarding sequences.
 * Steps before `currentStep` display a check mark; the active step is highlighted with the accent color.
 *
 * @example
 * <Steps
 *   steps={[
 *     { label: "Cart" },
 *     { label: "Shipping" },
 *     { label: "Payment" },
 *   ]}
 *   currentStep={1}
 *   onStepClick={(i) => setStep(i)}
 * />
 * @keyboard Enter / Space - Goes to the focused step when onStepClick is set
 */
export interface StepsProps {
  steps: StepItem[];
  /** Zero-indexed current step */
  currentStep: number;
  orientation?: "horizontal" | "vertical";
  /** Compact node size, hides descriptions */
  compact?: boolean;
  /** Callback when a step is clicked — enables clickable navigation */
  onStepClick?: (index: number) => void;
  /** Announce `currentStep` changes through a polite live region. Off by default (e.g. `Wizard` announces steps itself). */
  announce?: boolean;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const Steps = forwardRef<HTMLDivElement, StepsProps>(
  (
    {
      steps,
      currentStep,
      orientation = "horizontal",
      compact = false,
      onStepClick,
      announce = false,
      className = "",
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const motionPreset = useMotionPreset();
    const prevStepRef = useRef(currentStep);
    const [announcement, setAnnouncement] = useState("");
    const rowRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => rowRef.current as HTMLDivElement, []);
    const labels = steps.map((step) => step.label).join("\n");

    // On a phone the row can be wider than the screen: bring the current step into it. Not
    // scrollIntoView, which also scrolls the page.
    useLayoutEffect(() => {
      const row = rowRef.current;
      const step = row?.children[currentStep];
      if (!row || !step || orientation !== "horizontal") return;
      if (row.scrollWidth <= row.clientWidth + 1) return;
      const view = row.getBoundingClientRect();
      const box = step.getBoundingClientRect();
      if (box.left < view.left) row.scrollLeft += box.left - view.left;
      else if (box.right > view.right) row.scrollLeft += box.right - view.right;
    }, [currentStep, labels, orientation]);

    useEffect(() => {
      if (!announce) {
        prevStepRef.current = currentStep;
        setAnnouncement("");
        return;
      }
      if (prevStepRef.current !== currentStep) {
        prevStepRef.current = currentStep;
        const activeStep = steps[currentStep];
        if (activeStep) {
          setAnnouncement(
            messages.wizardStepAnnouncement(currentStep + 1, steps.length, activeStep.label)
          );
        }
      }
    }, [announce, currentStep, steps, messages]);

    const containerClass = cn(
      orientation === "horizontal" ? styles.horizontal : styles.vertical,
      compact && styles.compact,
      className
    );

    const list = (
      <div ref={rowRef} className={containerClass} role="list" aria-label={messages.progressSteps}>
        {steps.map((step, i) => {
          const state =
            i < currentStep
              ? step.completed === false
                ? "upcoming"
                : "completed"
              : i === currentStep
                ? "current"
                : "upcoming";

          const stepClass = cn(
            styles.step,
            state === "completed" && styles.completed,
            state === "current" && styles.current,
            onStepClick && styles.clickable
          );

          const inner = (
            <>
              <div className={styles.node}>
                {state === "completed" ? (
                  <svg className={styles.checkIcon} viewBox="0 0 14 14" aria-hidden="true">
                    <motion.polyline
                      points="3 7.5 6 10.5 11 4"
                      initial={motionPreset.reduced ? { pathLength: 1 } : { pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={motionPreset.precision}
                    />
                  </svg>
                ) : (
                  i + 1
                )}
              </div>
              <div className={styles.content}>
                <span className={styles.stepLabel}>{step.label}</span>
                {step.description && (
                  <span className={styles.stepDescription}>{step.description}</span>
                )}
              </div>
            </>
          );

          const current = state === "current" ? "step" : undefined;

          return (
            <div
              key={i}
              className={stepClass}
              role="listitem"
              aria-current={onStepClick ? undefined : current}
            >
              {onStepClick ? (
                <button
                  className={styles.stepButton}
                  onClick={() => onStepClick(i)}
                  type="button"
                  aria-current={current}
                >
                  {inner}
                </button>
              ) : (
                inner
              )}
            </div>
          );
        })}
      </div>
    );

    if (!announce) return list;

    return (
      <>
        {list}
        <VisuallyHidden role="status" aria-live="polite">
          {announcement}
        </VisuallyHidden>
      </>
    );
  }
);
Steps.displayName = "Steps";
