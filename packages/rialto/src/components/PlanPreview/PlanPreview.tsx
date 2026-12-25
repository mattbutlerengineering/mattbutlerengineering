import { forwardRef, useId, useState, type HTMLAttributes } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { Button } from "../Button/Button.js";
import { Heading } from "../Heading/Heading.js";
import styles from "./PlanPreview.module.css";

/** One step of a multi-step plan the agent proposes, worded for staff. */
export interface PlanStep {
  id: string;
  label: string;
}

/**
 * The steps of a multi-step action, shown before it starts, with Proceed, Edit and
 * Cancel. Once `progress` is set it shows how far the plan has got instead. It is
 * not a live region: the host announces progress once, itself.
 * @keyboard Enter / Space - Presses the focused button
 */
export interface PlanPreviewProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  steps: readonly PlanStep[];
  /**
   * Leave unset until staff proceed. Then the number of steps done: that step is
   * in progress, the ones after it are next, and `steps.length` means all done.
   */
  progress?: number;
  /** Called with enabled step ids when staff click Proceed. Backwards-compatible with `() => void`. */
  onProceed: (selectedStepIds?: string[]) => void;
  onCancel: () => void;
  /** Lets staff change the plan before it starts. Without it the Edit button is left out. */
  onEdit?: () => void;
  /** Why the buttons cannot be pressed right now. Disables them, with this text beside them. */
  heldReason?: string;
  /** The heading's level, to follow the page's outline. Default 3. */
  headingLevel?: 2 | 3;
}

type StepState = "done" | "current" | "next";

function stateOf(index: number, progress: number): StepState {
  if (index < progress) return "done";
  return index === progress ? "current" : "next";
}

export const PlanPreview = forwardRef<HTMLDivElement, PlanPreviewProps>(function PlanPreview(
  {
    steps,
    progress,
    onProceed,
    onCancel,
    onEdit,
    heldReason,
    headingLevel = 3,
    className,
    ...rest
  },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const titleId = useId();
  const heldId = useId();
  const noneId = useId();
  const started = progress !== undefined;
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set());
  const selectedIds = steps.filter((s) => !excludedIds.has(s.id)).map((s) => s.id);
  const noneSelected = !started && selectedIds.length === 0;
  const proceedDisabled = Boolean(heldReason) || noneSelected;
  const words: Record<StepState, string> = {
    done: t.planStepDone,
    current: t.planStepCurrent,
    next: t.planStepNext,
  };
  const describedBy = heldReason ? heldId : undefined;
  const proceedDescribedBy =
    [heldReason ? heldId : null, noneSelected ? noneId : null].filter(Boolean).join(" ") ||
    undefined;

  const toggleStep = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={titleId}
      className={cn(styles.root, className)}
      data-reduced-motion={reduced ? "true" : undefined}
      {...rest}
    >
      <Heading level={headingLevel} size={6} id={titleId} className={styles.title}>
        {t.planHeading(steps.length)}
      </Heading>
      <ol className={styles.steps}>
        {steps.map((step, index) => {
          const state = started ? stateOf(index, progress) : undefined;
          const checked = !excludedIds.has(step.id);
          return (
            <li
              key={step.id}
              className={cn(styles.step, !started && !checked && styles.stepExcluded)}
              data-state={state}
              data-selected={!started ? (checked ? "true" : "false") : undefined}
              aria-current={state === "current" ? "step" : undefined}
            >
              {!started ? (
                <label className={styles.stepToggle}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={checked}
                    disabled={Boolean(heldReason)}
                    onChange={() => toggleStep(step.id)}
                  />
                  <span className={styles.label}>{step.label}</span>
                </label>
              ) : (
                <>
                  <span className={styles.marker} aria-hidden="true">
                    {state === "done" ? (
                      <svg
                        viewBox="0 0 12 12"
                        width="12"
                        height="12"
                        fill="none"
                        stroke="currentColor"
                      >
                        <path
                          d="M2.5 6.5l2.5 2.5 4.5-5.5"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : state === "current" ? (
                      <span className={styles.currentRing} />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span
                    className={cn(styles.label, state === "current" && styles.labelCurrent)}
                    data-shimmer={state === "current" ? "true" : undefined}
                  >
                    {step.label}
                  </span>
                  {state && <span className={styles.status}>{words[state]}</span>}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {heldReason && !started && (
        <p id={heldId} className={styles.heldReason}>
          {heldReason}
        </p>
      )}
      {noneSelected && (
        <p id={noneId} className={styles.heldReason}>
          {t.planNoStepsSelected}
        </p>
      )}
      {!started && (
        <div className={styles.actions}>
          <Button
            variant="primary"
            onClick={() => onProceed(selectedIds)}
            disabled={proceedDisabled}
            aria-describedby={proceedDescribedBy}
          >
            {selectedIds.length === steps.length
              ? t.planProceed
              : t.planProceedSelected(selectedIds.length, steps.length)}
          </Button>
          {onEdit && (
            <Button
              variant="secondary"
              onClick={onEdit}
              disabled={Boolean(heldReason)}
              aria-describedby={describedBy}
            >
              {t.planEdit}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={onCancel}
            disabled={Boolean(heldReason)}
            aria-describedby={describedBy}
          >
            {t.planCancel}
          </Button>
        </div>
      )}
    </div>
  );
});

PlanPreview.displayName = "PlanPreview";
