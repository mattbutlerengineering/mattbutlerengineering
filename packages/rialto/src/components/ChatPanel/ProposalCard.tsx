import { Fragment, forwardRef, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../Button/Button.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { CardHeader } from "./CardHeader.js";
import { FieldDiff, hasDiff } from "./FieldDiff.js";
import { FieldWidget } from "./FieldWidget.js";
import type { ChatRecordRef } from "./types.js";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./ResourceCards.module.css";

/** Blast-radius callout shown above confirm controls on a ProposalCard. */
export interface ProposalImpact {
  level: "internal" | "external";
  label: string;
}

export interface ProposalCardProps {
  title: string;
  fields: readonly FieldDescriptor[];
  /** Receives every field that has a value, edits applied. Untrusted until the server re-validates it. */
  onConfirm: (values: Record<string, unknown>) => void;
  onCancel: () => void;
  /** Resource sticker shown beside the title. */
  icon?: ReactNode;
  /** The title's heading level, to follow the page's outline. Default 3. */
  headingLevel?: 2 | 3;
  /** Messages keyed by field. A key matching no field is shown as a form error. */
  errors?: Readonly<Record<string, string>>;
  formError?: string;
  /** True while the confirmed write is in flight. */
  pending?: boolean;
  /** Why the card cannot be answered right now. Disables it, with this text beside the buttons. */
  heldReason?: string;
  /** Blast-radius indicator rendered above confirm controls (e.g. external guest notification). */
  impact?: ProposalImpact;
  /** False shows the fields read-only (a single-record action such as reopening); Confirm and Cancel stay. Default true. */
  editable?: boolean;
  /** Edits to start from, keyed by field. Read once, when the card mounts. */
  initialEdits?: Readonly<Record<string, unknown>>;
  /** Every edit so far, so a host that unmounts the card can hand them back. */
  onEditsChange?: (edits: Readonly<Record<string, unknown>>) => void;
  /** Record identifier forwarded to `onHighlightRecord` while hovered or focused. */
  recordRef?: ChatRecordRef;
  /** Called on hover/focus with `recordRef`, and on leave/blur with `null`. */
  onHighlightRecord?: (ref: ChatRecordRef | null) => void;
}

/** Where a field's uncommitted tag text lives in `edits`. Not a field, so `valuesOf` never submits it. */
const draftKey = (field: string) => `${field}:draft`;

/** Keep a confirmed number inside the field's bounds so Confirm cannot apply an out-of-range value. */
function clampFieldValue(descriptor: FieldDescriptor, value: unknown): unknown {
  if (descriptor.kind !== "number" && descriptor.kind !== "partySize") return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return value;
  const min = descriptor.min ?? (descriptor.kind === "partySize" ? 1 : undefined);
  let next = value;
  if (min != null) next = Math.max(min, next);
  if (descriptor.max != null) next = Math.min(descriptor.max, next);
  return next;
}

function valuesOf(
  fields: readonly FieldDescriptor[],
  edits: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  return Object.fromEntries(
    fields
      .map((descriptor) => {
        const raw = descriptor.field in edits ? edits[descriptor.field] : descriptor.value;
        return [descriptor.field, clampFieldValue(descriptor, raw)] as const;
      })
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
    headingLevel,
    errors,
    formError,
    pending = false,
    heldReason,
    impact,
    editable = true,
    initialEdits,
    onEditsChange,
    recordRef,
    onHighlightRecord,
  },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const titleId = useId();
  const heldId = useId();
  const impactId = useId();
  const describedBy =
    [heldReason ? heldId : null, impact ? impactId : null].filter(Boolean).join(" ") || undefined;
  const locked = pending || Boolean(heldReason);
  const canHighlight = Boolean(onHighlightRecord && recordRef);
  const [edits, setEdits] = useState<Readonly<Record<string, unknown>>>(() => initialEdits ?? {});
  // Latest edits, so two edits in one event (a tag commit also clears its draft) both land.
  const latestEdits = useRef(edits);
  const patchEdits = (patch: Readonly<Record<string, unknown>>) => {
    const next = { ...latestEdits.current, ...patch };
    latestEdits.current = next;
    setEdits(next);
    onEditsChange?.(next);
  };
  // Bumped by a revert so an edit widget that holds its own draft text starts over from the restored value.
  const [reverts, setReverts] = useState<Readonly<Record<string, number>>>({});
  const revert = ({ field, previous }: FieldDescriptor) => {
    submitted.current = false;
    patchEdits({ [field]: previous, [draftKey(field)]: undefined });
    setReverts((prev) => ({ ...prev, [field]: (prev[field] ?? 0) + 1 }));
  };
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
    <section
      ref={ref}
      className={styles.card}
      aria-labelledby={titleId}
      onMouseEnter={canHighlight ? () => onHighlightRecord!(recordRef!) : undefined}
      onMouseLeave={canHighlight ? () => onHighlightRecord!(null) : undefined}
      onFocus={canHighlight ? () => onHighlightRecord!(recordRef!) : undefined}
      onBlur={canHighlight ? () => onHighlightRecord!(null) : undefined}
    >
      <CardHeader titleId={titleId} title={title} icon={icon} headingLevel={headingLevel} />
      {editable ? (
        <fieldset className={styles.controls} disabled={locked}>
          {fields.map((descriptor) => {
            const { field } = descriptor;
            const current = field in edits ? edits[field] : descriptor.value;
            return (
              <Fragment key={field}>
                {hasDiff(descriptor) && (
                  <FieldDiff
                    descriptor={descriptor}
                    current={current}
                    onRevert={() => revert(descriptor)}
                  />
                )}
                <FieldWidget
                  key={`${field}:${reverts[field] ?? 0}`}
                  mode="edit"
                  descriptor={{
                    ...descriptor,
                    value: current,
                    error: errors?.[field] ?? descriptor.error,
                  }}
                  draft={
                    typeof edits[draftKey(field)] === "string"
                      ? (edits[draftKey(field)] as string)
                      : undefined
                  }
                  onDraftChange={(draft) => patchEdits({ [draftKey(field)]: draft })}
                  onChange={(value) => {
                    submitted.current = false;
                    patchEdits({ [field]: value });
                  }}
                />
              </Fragment>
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
      {impact && (
        <div
          id={impactId}
          className={`${styles.impact} ${impact.level === "external" ? styles.impactExternal : styles.impactInternal}`}
          data-impact-level={impact.level}
        >
          <span className={styles.impactBadge}>
            {impact.level === "external" ? t.proposalImpactExternal : t.proposalImpactInternal}
          </span>
          <span className={styles.impactLabel}>{impact.label}</span>
        </div>
      )}
      {heldReason && (
        <p id={heldId} className={styles.heldReason}>
          {heldReason}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={confirm}
          isLoading={pending}
          disabled={locked}
          aria-label={t.confirmAction}
          aria-describedby={describedBy}
        >
          {t.confirm}
        </Button>
        <Button
          variant="ghost"
          onClick={onCancel}
          disabled={locked}
          aria-label={t.cancelAction}
          aria-describedby={describedBy}
        >
          {t.cancel}
        </Button>
      </div>
    </section>
  );
});

ProposalCard.displayName = "ProposalCard";
