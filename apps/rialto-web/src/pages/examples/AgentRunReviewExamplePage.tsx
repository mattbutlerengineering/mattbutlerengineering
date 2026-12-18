import { useEffect, useReducer, useRef } from "react";
import {
  AgentActivity,
  Button,
  DataList,
  PlanPreview,
  ProposalCard,
  Text,
  UndoToast,
} from "@mattbutlerengineering/rialto";
import { ExamplePageLayout, CompositionNote } from "./ExamplePageLayout.js";
import {
  agentRunReducer,
  initialRun,
  PLAN,
  PROPOSAL,
  RUN_FRAMES,
  type AgentRun,
} from "./agent-run.js";
import styles from "./AgentRunReviewExamplePage.module.css";

export const STEP_MS = 900;
const UNDO_MS = 30_000;

const HEADINGS: Record<AgentRun["stage"], string> = {
  plan: "Plan",
  running: "Running",
  review: "Review",
  applied: "Applied",
  cancelled: "Cancelled",
};

function statusText({ stage, undone }: AgentRun): string {
  if (stage === "plan") return "Waiting for you. Nothing has run.";
  if (stage === "running") return "The agent is working.";
  if (stage === "review") return "Finished. Review the changes. Nothing is saved.";
  if (stage === "cancelled") return "Cancelled. Nothing was saved.";
  return undone ? "Undone. The earlier settings are back." : "Applied. You can still undo.";
}

const SOURCE = `<PlanPreview steps={plan} onProceed={proceed} onCancel={cancel} />
<AgentActivity steps={steps} />
<ProposalCard title="New test job settings" fields={fields} onConfirm={apply} onCancel={cancel} />
<UndoToast what="test job settings" undoableUntil={until} onUndo={undo} />`;

export function AgentRunReviewExamplePage() {
  const [run, dispatch] = useReducer(agentRunReducer, initialRun);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstStage = useRef(run.stage);

  useEffect(() => {
    if (run.stage !== "running") return;
    const id = setTimeout(() => dispatch({ type: "advance" }), STEP_MS);
    return () => clearTimeout(id);
  }, [run.stage, run.tick]);

  // Move focus with the stage, but leave it alone on first load.
  useEffect(() => {
    if (firstStage.current === run.stage) return;
    firstStage.current = run.stage;
    headingRef.current?.focus();
  }, [run.stage]);

  return (
    <ExamplePageLayout
      name="Agent Run Review"
      description="A developer asks an agent to fix a slow, flaky test job, then decides what to keep. Scripted data: no model is called."
      sourceJsx={SOURCE}
    >
      <Text role="status" data-testid="run-status" variant="caption" color="secondary">
        {statusText(run)}
      </Text>
      <section className={styles.stage} aria-labelledby="run-stage">
        <h2 id="run-stage" ref={headingRef} tabIndex={-1} className={styles.heading}>
          {HEADINGS[run.stage]}
        </h2>

        {run.stage === "plan" && (
          <PlanPreview
            steps={PLAN}
            onProceed={() => dispatch({ type: "proceed" })}
            onCancel={() => dispatch({ type: "cancel" })}
          />
        )}
        {(run.stage === "running" || run.stage === "review") && (
          <AgentActivity steps={RUN_FRAMES[run.tick]!} />
        )}
        {run.stage === "review" && (
          <ProposalCard
            title="New test job settings"
            fields={PROPOSAL}
            onConfirm={(values) =>
              dispatch({
                type: "apply",
                values,
                until: new Date(Date.now() + UNDO_MS).toISOString(),
              })
            }
            onCancel={() => dispatch({ type: "cancel" })}
          />
        )}
        {run.stage === "applied" && run.undoableUntil && (
          <UndoToast
            what="test job settings"
            undoableUntil={run.undoableUntil}
            onUndo={async () => dispatch({ type: "undo" })}
          />
        )}
        {(run.stage === "applied" || run.stage === "cancelled") && (
          <>
            <DataList
              items={PROPOSAL.map((f) => ({
                label: f.label,
                value: String(
                  f.options?.find((o) => o.value === run.settings[f.field])?.label ??
                    run.settings[f.field]
                ),
              }))}
            />
            <Button variant="secondary" onClick={() => dispatch({ type: "restart" })}>
              Start again
            </Button>
          </>
        )}
      </section>
      <div className={styles.notes}>
        <CompositionNote>
          The plan comes first, so the cheapest moment to say no is before anything runs.
        </CompositionNote>
        <CompositionNote>
          The failed step stays visible while it is retried. Hiding it would overstate how sure the
          agent is.
        </CompositionNote>
        <CompositionNote>
          Each changed setting shows before and after, and can be edited or reverted without asking
          again. Applying is a separate press, followed by a timed undo.
        </CompositionNote>
        <CompositionNote>
          Left out on purpose: plan editing, streaming text and a chat box. None of them changes the
          decision being tested.
        </CompositionNote>
      </div>
    </ExamplePageLayout>
  );
}
