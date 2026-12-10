import { useState, useCallback, useMemo } from "react";
import type { ZodSchema } from "zod";
import { describeApiError } from "../lib/describe-api-error.js";

export interface UseFormStateResult<T extends Record<string, unknown>> {
  fields: T;
  setField: <K extends keyof T>(key: K, value: T[K]) => void;
  isPending: boolean;
  error: string | null;
  /** Validation issues keyed by the field they belong to, for wiring Input's `error`/`hint`. */
  fieldErrors: Partial<Record<keyof T, string>>;
  isDirty: boolean;
  handleSubmit: () => Promise<void>;
  reset: () => void;
}

export function useFormState<T extends Record<string, unknown>>(
  initialData: T,
  onSubmit: (data: T) => Promise<void>,
  schema: ZodSchema<T>
): UseFormStateResult<T> {
  const [fields, setFields] = useState<T>(initialData);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof T, string>>>({});

  const setField = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback(() => {
    setFields(initialData);
    setError(null);
    setFieldErrors({});
  }, [initialData]);

  const handleSubmit = useCallback(async () => {
    if (isPending) return;
    const parsed = schema.safeParse(fields);
    if (!parsed.success) {
      // An issue with a field path renders as that Input's own error/hint; one with no path
      // (a form-level refinement) has nowhere else to go, so it falls back to the banner.
      const nextFieldErrors: Partial<Record<keyof T, string>> = {};
      let unmappedMessage: string | undefined;
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof T | undefined;
        if (key === undefined) {
          unmappedMessage ??= issue.message;
        } else if (!(key in nextFieldErrors)) {
          nextFieldErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextFieldErrors);
      setError(unmappedMessage ?? null);
      return;
    }

    setIsPending(true);
    setError(null);
    setFieldErrors({});
    try {
      await onSubmit(parsed.data);
    } catch (err) {
      // 422/409 keep the server's own detail (written for the person); everything else is a house sentence.
      setError(describeApiError(err).detail);
    } finally {
      setIsPending(false);
    }
  }, [fields, onSubmit, schema, isPending]);

  const isDirty = useMemo(
    () => Object.keys(initialData).some((key) => fields[key] !== initialData[key]),
    [initialData, fields]
  );

  return { fields, setField, isPending, error, fieldErrors, isDirty, handleSubmit, reset };
}
