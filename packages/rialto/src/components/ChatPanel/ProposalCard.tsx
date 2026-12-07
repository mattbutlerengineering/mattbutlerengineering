import { forwardRef, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../Button/Button.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { CardHeader } from "./CardHeader.js";
import { FieldWidget } from "./FieldWidget.js";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./ResourceCards.module.css";

export interface ProposalCardProps {
  title: string;
  fields: readonly FieldDescriptor[];
  /** Receives every field that has a value, edits applied. Untrusted until the server re-validates it. */
  onConfirm: (values: Record<string, unknown>) => void;
  onCancel: () => void;
  /** Resource sticker shown beside the title. */
  icon?: ReactNode;
  /** Messages keyed by field. A key matching no field is shown as a form error. */
  errors?: Readonly<Record<string, string>>;
  formError?: string;
  /** True while the confirmed write is in flight. */
  pending?: boolean;
  /** False shows the fields read-only (a single-record action such as reopening); Confirm and Cancel stay. Default true. */
  editable?: boolean;
  /** Edits to start from, keyed by field. Read once, when the card mounts. */
  initialEdits?: Readonly<Record<string, unknown>>;
  /** Every edit so far, so a host that unmounts the card can hand them back. */
  onEditsChange?: (edits: Readonly<Record<string, unknown>>) => void;
}

function valuesOf(
  fields: readonly FieldDescriptor[],
  edits: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  return Object.fromEntries(
    fields
      .map(({ field, value }) => [field, field in edits ? edits[field] : value] as const)
      .filter(([, value]) => value !== undefined)
  );
}

function formErrorsOf(
  fields: readonly FieldDescriptor[],
  errors: Readonly<Record<string, string>>,
  formError: string | undefined
): string[] {
  const known = new Set(fields.map((descriptor) => descriptor.field));
  const unknown = Object.entries(errors)
    .filter(([field]) => !known.has(field))
    .map(([, message]) => message);
  return formError ? [formError, ...unknown] : unknown;
}

/**
 * A proposed write: editable fields with Confirm and Cancel. Edits are held here,
 * keyed by field, so give each proposal its own `key`.
 */
export const ProposalCard = forwardRef<HTMLElement, ProposalCardProps>(function ProposalCard(
  {
    title,
    fields,
    onConfirm,
    onCancel,
    icon,
    errors,
    formError,
    pending = false,
    editable = true,
    initialEdits,
    onEditsChange,
  },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const titleId = useId();
  const [edits, setEdits] = useState<Readonly<Record<string, unknown>>>(() => initialEdits ?? {});
  // A ref, not state: the second click of a double click can land before a re-render.
  const submitted = useRef(false);

  // An answer from the host (new errors, fields or pending state) re-arms Confirm.
  useEffect(() => {
    submitted.current = false;
  }, [fields, errors, formError, pending]);

  const confirm = () => {
    if (submitted.current) return;
    submitted.current = true;
    onConfirm(valuesOf(fields, edits));
  };

  const formErrors = formErrorsOf(fields, errors ?? {}, formError);

  return (
    <section ref={ref} className={styles.card} aria-labelledby={titleId}>
      <CardHeader titleId={titleId} title={title} icon={icon} />
      {editable ? (
        <fieldset className={styles.controls} disabled={pending}>
          {fields.map((descriptor) => {
            const { field } = descriptor;
            return (
              <FieldWidget
                key={field}
                mode="edit"
                descriptor={{
                  ...descriptor,
                  value: field in edits ? edits[field] : descriptor.value,
                  error: errors?.[field] ?? descriptor.error,
                }}
                onChange={(value) => {
                  submitted.current = false;
                  const next = { ...edits, [field]: value };
                  setEdits(next);
                  onEditsChange?.(next);
                }}
              />
            );
          })}
        </fieldset>
      ) : (
        fields.length > 0 && (
          <dl className={styles.fields}>
            {fields.map((descriptor) => (
              <FieldWidget key={descriptor.field} mode="read" descriptor={descriptor} />
            ))}
          </dl>
        )
      )}
      {formErrors.length > 0 && (
        <div className={styles.formErrors} role="alert">
          {formErrors.map((message, i) => (
            <p key={`${message}-${i}`} className={styles.formError}>
              {message}
            </p>
          ))}
        </div>
      )}
      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={confirm}
          isLoading={pending}
          aria-label={t.confirmAction}
        >
          {t.confirm}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending} aria-label={t.cancelAction}>
          {t.cancel}
        </Button>
      </div>
    </section>
  );
});

ProposalCard.displayName = "ProposalCard";
