import { forwardRef, useEffect, useId, useRef, type FormEvent } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import { Button } from "../Button";
import { Heading } from "../Heading";
import { Steps } from "../Steps";
import { VisuallyHidden } from "../VisuallyHidden";
import { useWizard, type UseWizardOptions } from "./useWizard";
import styles from "./Wizard.module.css";

/**
 * Multi-step form whose steps can be conditional or depend on earlier answers.
 * Each step declares its `fields`, an optional `when(values)` predicate and an
 * optional schema. The step list recomputes as values change, answers owned by
 * steps that are no longer reachable are discarded, Next waits for the current
 * step to validate, and `onSubmit` receives only reachable values.
 *
 * Focus moves to the new step's heading, each change is announced through a
 * polite live region, and Enter advances. Back, Next and Submit text comes from
 * the locale; step titles belong to the consumer.
 *
 * @example
 * <Wizard
 *   steps={[
 *     { id: "party", title: "Party", fields: ["size"], component: PartyStep },
 *     { id: "room", title: "Room", fields: ["room"], component: RoomStep,
 *       when: (v) => Number(v.size) >= 8 },
 *   ]}
 *   onSubmit={save}
 *   persistKey="booking"
 * />
 * @keyboard Enter - Validates and goes to the next step, or submits on the last
 */
export interface WizardProps extends UseWizardOptions {
  /** Replaces the locale's Submit label on the last step. */
  submitLabel?: string;
  className?: string;
}

export const Wizard = forwardRef<HTMLDivElement, WizardProps>(
  ({ submitLabel, className, ...options }, ref) => {
    const { messages } = useRialtoLocale();
    const wizard = useWizard(options);
    const { step, steps, index, errors, focusRequest } = wizard;
    const headingRef = useRef<HTMLHeadingElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const mounted = useRef(false);
    const headingId = useId();
    const StepBody = step.component;

    // Land on the new step's heading, but not on first paint (that would steal focus).
    useEffect(() => {
      if (!mounted.current) {
        mounted.current = true;
        return;
      }
      headingRef.current?.focus();
    }, [step.id]);

    // After a blocked Next or Submit, focus the first field the step marked invalid.
    // Keyed on the request counter, not `errors`, so typing never pulls focus back.
    useEffect(() => {
      if (focusRequest === 0) return;
      bodyRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }, [focusRequest]);

    const handleSubmit = (event: FormEvent) => {
      event.preventDefault();
      void wizard.next();
    };

    return (
      <div ref={ref} className={cn(styles.root, className)}>
        <Steps
          steps={steps.map((s) => ({ label: s.title }))}
          currentStep={index}
          compact
          onStepClick={wizard.goTo}
        />
        <VisuallyHidden role="status" aria-live="polite">
          {messages.wizardStepAnnouncement(index + 1, steps.length, step.title)}
        </VisuallyHidden>
        <form
          className={styles.form}
          aria-labelledby={headingId}
          noValidate
          onSubmit={handleSubmit}
        >
          <div>
            <Heading
              ref={headingRef}
              id={headingId}
              level={2}
              size={4}
              tabIndex={-1}
              className={styles.heading}
            >
              {step.title}
            </Heading>
            {step.description ? <p className={styles.description}>{step.description}</p> : null}
          </div>
          <div ref={bodyRef} className={styles.body}>
            <StepBody
              key={step.id}
              values={wizard.values}
              errors={errors}
              setValue={wizard.setValue}
            />
          </div>
          {wizard.submitFailed ? (
            <p role="alert" className={styles.alert}>
              {messages.wizardSubmitFailed}
            </p>
          ) : null}
          <div className={styles.actions}>
            {wizard.isFirst ? null : (
              <Button type="button" variant="secondary" onClick={wizard.back}>
                {messages.wizardBack}
              </Button>
            )}
            <Button type="submit" variant="primary" isLoading={wizard.submitting}>
              {wizard.isLast ? (submitLabel ?? messages.wizardSubmit) : messages.wizardNext}
            </Button>
          </div>
        </form>
      </div>
    );
  }
);
Wizard.displayName = "Wizard";
