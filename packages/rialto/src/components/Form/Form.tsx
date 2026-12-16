import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type FormHTMLAttributes,
  type ReactNode,
} from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import { FormContext } from "./FormContext";
import styles from "./Form.module.css";

/**
 * @keyboard Enter - Submits from a single-line field when the form has a submit button
 * @keyboard focus - Moves to the first invalid field when validation fails; the error summary is announced
 */
export interface FormProps extends Omit<FormHTMLAttributes<HTMLFormElement>, "onSubmit"> {
  /** Called with the submit event once every registered field passes validation. */
  onValidSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** Renders an accessible summary of current field errors above the fields. Default true. */
  showErrorSummary?: boolean;
  children: ReactNode;
}

/**
 * Owns submit-time validation across its `FormField` descendants: collects
 * each field's error, blocks submission while any field is invalid, and
 * announces submit failures through an assertive error summary. A field error
 * the summary carries stays visible and linked via `aria-describedby` but is
 * not announced a second time. An error the summary does not carry (set by the
 * server, raised on blur, or after a valid submit) is still announced by the
 * field itself, as is every field error when `showErrorSummary` is false.
 *
 * @example
 * <Form onValidSubmit={handleSubmit}>
 *   <FormField name="email" validate={() => (email ? undefined : "Email is required")}>
 *     <Input label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
 *   </FormField>
 *   <Button type="submit">Submit</Button>
 * </Form>
 */
export function Form({
  onValidSubmit,
  showErrorSummary = true,
  children,
  className,
  ...props
}: FormProps) {
  const { messages } = useRialtoLocale();
  const formRef = useRef<HTMLFormElement>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Bumped only when submit is blocked, so the effect focuses the first invalid field then and not on later renders.
  const [invalidFocus, setInvalidFocus] = useState(0);
  const registryRef = useRef(new Map<string, (() => string | undefined) | undefined>());

  useEffect(() => {
    if (invalidFocus === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalidFocus]);

  const registerField = useCallback(
    (name: string, validate: (() => string | undefined) | undefined) => {
      registryRef.current.set(name, validate);
    },
    []
  );

  const unregisterField = useCallback((name: string) => {
    registryRef.current.delete(name);
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    for (const [name, validate] of registryRef.current) {
      const message = validate?.();
      if (message) nextErrors[name] = message;
    }
    setErrors(nextErrors);
    setSubmitAttempted(true);
    if (Object.keys(nextErrors).length === 0) {
      onValidSubmit?.(event);
    } else {
      setInvalidFocus((n) => n + 1);
    }
  };

  const contextValue = useMemo(
    () => ({
      submitAttempted,
      errors,
      announcesErrors: showErrorSummary,
      registerField,
      unregisterField,
    }),
    [submitAttempted, errors, showErrorSummary, registerField, unregisterField]
  );

  const errorEntries = submitAttempted ? Object.entries(errors) : [];

  return (
    <FormContext.Provider value={contextValue}>
      <form
        {...props}
        ref={formRef}
        className={cn(styles.form, className)}
        onSubmit={handleSubmit}
        noValidate
      >
        {showErrorSummary && (
          <div role="alert" aria-live="assertive" className={styles.errorSummary}>
            {errorEntries.length > 0 && (
              <>
                <p className={styles.errorSummaryTitle}>
                  {messages.fieldsNeedAttention(errorEntries.length)}
                </p>
                <ul className={styles.errorSummaryList}>
                  {errorEntries.map(([name, message]) => (
                    <li key={name}>{message}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {children}
      </form>
    </FormContext.Provider>
  );
}

Form.displayName = "Form";
