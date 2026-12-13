import type { ComponentType } from "react";

/** Answers keyed by field name, shared by every step of a Wizard. */
export type WizardValues = Record<string, unknown>;
/** Field name to error message for the step being validated. */
export type WizardErrors = Record<string, string>;

/** Structural subset of a Zod (or any Standard-Schema-like) object schema. */
export interface WizardSchema {
  safeParse(values: WizardValues):
    | { success: true }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> };
      };
}

/** Props a step component receives. */
export interface WizardStepContext {
  /** Every reachable value, so a later step can read earlier answers. */
  values: WizardValues;
  /** Field errors for this step, set after a blocked Next. */
  errors: WizardErrors;
  setValue: (field: string, value: unknown) => void;
}

/**
 * One declarative step of a Wizard: an id, a title, the fields it owns, the
 * component that renders it, and optional `when`, `schema` or `validate` hooks.
 */
export interface WizardStep {
  id: string;
  title: string;
  description?: string;
  /** Value names this step owns. They are discarded when the step is not reachable. */
  fields: readonly string[];
  component: ComponentType<WizardStepContext>;
  /** Shown only while this returns true. Omit for an always-shown step. */
  when?: (values: WizardValues) => boolean;
  /** Validates this step's own fields (a Zod object schema fits). */
  schema?: WizardSchema;
  /** Hand-written alternative to `schema`. Return field errors, empty when valid. */
  validate?: (values: WizardValues) => WizardErrors;
}

export function visibleSteps(
  steps: readonly WizardStep[],
  values: WizardValues
): readonly WizardStep[] {
  return steps.filter((step) => !step.when || step.when(values));
}

/**
 * Removes values owned only by steps that are no longer reachable. A removal can
 * hide a further step, so it repeats until stable. Returns the input when nothing
 * is dropped.
 */
export function pruneValues(steps: readonly WizardStep[], values: WizardValues): WizardValues {
  let current = values;
  for (let pass = 0; pass <= steps.length; pass += 1) {
    const live = new Set(visibleSteps(steps, current).flatMap((s) => s.fields));
    const owned = new Set(steps.flatMap((s) => s.fields));
    const stale = Object.keys(current).filter((key) => owned.has(key) && !live.has(key));
    if (stale.length === 0) return current;
    current = Object.fromEntries(Object.entries(current).filter(([key]) => !stale.includes(key)));
  }
  return current;
}

export function validateStep(step: WizardStep, values: WizardValues): WizardErrors {
  if (step.validate) return step.validate(values);
  if (!step.schema) return {};
  const own = Object.fromEntries(step.fields.filter((f) => f in values).map((f) => [f, values[f]]));
  const result = step.schema.safeParse(own);
  if (result.success) return {};
  const errors: WizardErrors = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? step.fields[0] ?? step.id);
    if (!(field in errors)) errors[field] = issue.message;
  }
  return errors;
}

/**
 * The step to show for `stepId` once values change. A hidden (or unknown) step
 * moves to the next visible step at or after its position, else the nearest
 * one before; `null` means the first visible step. Assumes one step is visible.
 */
export function resolveStepId(
  steps: readonly WizardStep[],
  values: WizardValues,
  stepId: string | null
): string {
  const live = visibleSteps(steps, values);
  if (stepId !== null && live.some((s) => s.id === stepId)) return stepId;
  const position = steps.findIndex((s) => s.id === stepId);
  if (position === -1) return (live[0] as WizardStep).id;
  const after = live.find((s) => steps.indexOf(s) >= position);
  const before = live.filter((s) => steps.indexOf(s) < position).at(-1);
  return ((after ?? before ?? live[0]) as WizardStep).id;
}
