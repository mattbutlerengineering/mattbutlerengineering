import { forwardRef, useId, useState, type HTMLAttributes } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./AgentActivity.module.css";

/** Where one agent step stands: in progress, finished, or did not work. */
export type AgentActivityStatus = "running" | "done" | "failed";

/** One thing the agent did or is doing, worded for staff (e.g. "Checking reservations"). */
export interface AgentActivityStep {
  id: string;
  label: string;
  status: AgentActivityStatus;
  /** What came back, shown behind the step's own toggle. */
  detail?: string;
}

/**
 * What the agent is doing, one row per step. Open while a step runs or one failed,
 * and folded to a one-line summary once every step is done. It is not a live
 * region: the host announces progress once, itself.
 * @keyboard Enter / Space - Shows or hides the steps, or one step's detail
 */
export interface AgentActivityProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  steps: readonly AgentActivityStep[];
}

function StepIcon({ status }: { status: AgentActivityStatus }) {
  return (
    <span className={cn(styles.icon, styles[status])} aria-hidden="true">
      {status === "done" && (
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor">
          <path d="M2.5 6.5l2.5 2.5 4.5-5.5" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
      {status === "failed" && (
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor">
          <path d="M3 3l6 6M9 3l-6 6" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}

function StepRow({ step }: { step: AgentActivityStep }) {
  const { messages: t } = useRialtoLocale();
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const word = {
    running: t.agentStepRunning,
    done: t.agentStepDone,
    failed: t.agentStepFailed,
  }[step.status];
  const content = (
    <>
      <StepIcon status={step.status} />
      <span className={styles.label}>{step.label}</span>
      <span className={styles.status}>{word}</span>
    </>
  );
  return (
    <li className={styles.step} data-status={step.status}>
      {step.detail ? (
        <button
          type="button"
          className={cn(styles.row, styles.rowButton)}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((current) => !current)}
        >
          {content}
        </button>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
      {step.detail && open && (
        <p id={detailId} className={styles.detail}>
          {step.detail}
        </p>
      )}
    </li>
  );
}

export const AgentActivity = forwardRef<HTMLDivElement, AgentActivityProps>(function AgentActivity(
  { steps, className, ...rest },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const listId = useId();
  // Staff's own choice wins; until they make one, a clean finish folds the list.
  const [chosen, setChosen] = useState<boolean | null>(null);
  if (steps.length === 0) return null;

  const settledClean = steps.every((step) => step.status === "done");
  const open = chosen ?? !settledClean;

  return (
    <div
      ref={ref}
      role="group"
      aria-label={t.agentActivity}
      className={cn(styles.root, className)}
      data-reduced-motion={reduced ? "true" : undefined}
      {...rest}
    >
      {settledClean && (
        <button
          type="button"
          className={styles.summary}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setChosen(!open)}
        >
          {t.agentActivityDone(steps.length)}
        </button>
      )}
      {open && (
        <ol id={listId} className={styles.list}>
          {steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
        </ol>
      )}
    </div>
  );
});

AgentActivity.displayName = "AgentActivity";
