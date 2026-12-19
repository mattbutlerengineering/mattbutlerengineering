import { useCallback, useEffect, useState } from "react";
import {
  pruneValues,
  resolveStepId,
  validateStep,
  visibleSteps,
  type WizardErrors,
  type WizardStep,
  type WizardValues,
} from "./wizard-logic";

/** The slice of `Storage` the wizard needs to persist in-progress answers. */
export type WizardStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Options for `useWizard` and the `Wizard` component: steps, seed values, submit handler and persistence. */
export interface UseWizardOptions {
  steps: readonly WizardStep[];
  initialValues?: WizardValues;
  /** Receives only the values of reachable steps (plus values no step owns). */
  onSubmit: (values: WizardValues) => void | Promise<void>;
  /** Persist in-progress answers under this key so a refresh keeps them. */
  persistKey?: string;
  /** Defaults to `sessionStorage`. */
  storage?: WizardStorage;
}

interface Saved {
  values: WizardValues;
  stepId: string | null;
}

const KEY_PREFIX = "rialto-wizard:";

function defaultStorage(): WizardStorage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    // Storage access can throw (privacy mode); persistence is optional.
    return undefined;
  }
}

function readSaved(storage: WizardStorage | undefined, key: string | undefined): Saved | null {
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(KEY_PREFIX + key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== "object" || parsed === null) return null;
    const { values, stepId } = parsed as Partial<Saved>;
    if (typeof values !== "object" || values === null || Array.isArray(values)) return null;
    return { values, stepId: typeof stepId === "string" ? stepId : null };
  } catch {
    // A corrupt or unreadable entry means start fresh.
    return null;
  }
}

function trySaveStorage(write: () => void): boolean {
  try {
    write();
    return true;
  } catch {
    return false;
  }
}

/** Step state, shared values, validation and navigation for a conditional multi-step form. */
export function useWizard({
  steps,
  initialValues = {},
  onSubmit,
  persistKey,
  storage = defaultStorage(),
}: UseWizardOptions) {
  const [state, setState] = useState(() => {
    const saved = readSaved(storage, persistKey);
    return {
      values: pruneValues(steps, saved?.values ?? initialValues),
      stepId: saved?.stepId ?? null,
    };
  });
  const [errors, setErrors] = useState<WizardErrors>({});
  // Bumped only when Next or Submit is blocked, so the view focuses the first invalid field then and not on each keystroke.
  const [focusRequest, setFocusRequest] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);

  const { values } = state;
  const live = visibleSteps(steps, values);
  const currentId = resolveStepId(steps, values, state.stepId);
  const index = live.findIndex((s) => s.id === currentId);
  const step = live[index] as WizardStep;

  useEffect(() => {
    if (!storage || !persistKey) return;
    // Quota or privacy-mode failure: the wizard still works, it just won't survive a refresh.
    trySaveStorage(() =>
      storage.setItem(KEY_PREFIX + persistKey, JSON.stringify({ values, stepId: step.id }))
    );
  }, [storage, persistKey, values, step.id]);

  const moveTo = useCallback((stepId: string, nextErrors: WizardErrors = {}) => {
    setState((prev) => ({ ...prev, stepId }));
    setErrors(nextErrors);
  }, []);

  const setValue = useCallback(
    (field: string, value: unknown) => {
      setState((prev) => {
        const nextValues = pruneValues(steps, { ...prev.values, [field]: value });
        return { values: nextValues, stepId: resolveStepId(steps, nextValues, prev.stepId) };
      });
      setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== field)));
    },
    [steps]
  );

  const canGoTo = (target: number): boolean =>
    target >= 0 &&
    target < live.length &&
    (target <= index ||
      live.slice(0, target).every((s) => Object.keys(validateStep(s, values)).length === 0));

  const goTo = (target: number) => {
    if (canGoTo(target)) moveTo((live[target] as WizardStep).id);
  };

  const back = () => {
    if (index > 0) moveTo((live[index - 1] as WizardStep).id);
  };

  const clearSaved = () => {
    if (!storage || !persistKey) return;
    // The submit already succeeded; a stale saved draft is the only cost.
    trySaveStorage(() => storage.removeItem(KEY_PREFIX + persistKey));
  };

  const submit = async () => {
    const failing = live.find((s) => Object.keys(validateStep(s, values)).length > 0);
    if (failing) {
      moveTo(failing.id, validateStep(failing, values));
      setFocusRequest((n) => n + 1);
      return;
    }
    setSubmitting(true);
    setSubmitFailed(false);
    try {
      await onSubmit(pruneValues(steps, values));
    } catch {
      // The handler owns its own reporting; the wizard only shows that it failed.
      setSubmitFailed(true);
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    clearSaved();
  };

  const next = async () => {
    const stepErrors = validateStep(step, values);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      setFocusRequest((n) => n + 1);
      return;
    }
    if (index < live.length - 1) {
      moveTo((live[index + 1] as WizardStep).id);
      return;
    }
    await submit();
  };

  return {
    values,
    errors,
    focusRequest,
    steps: live,
    step,
    index,
    isFirst: index === 0,
    isLast: index === live.length - 1,
    submitting,
    submitFailed,
    setValue,
    next,
    back,
    goTo,
    canGoTo,
  };
}
