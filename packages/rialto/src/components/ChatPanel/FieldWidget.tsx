import { useId, useState, type ReactNode } from "react";
import { Input } from "../Input/Input.js";
import { TextArea } from "../TextArea/TextArea.js";
import { NumberInput } from "../NumberInput/NumberInput.js";
import { Toggle } from "../Toggle/Toggle.js";
import { Checkbox } from "../Checkbox/Checkbox.js";
import { DatePicker } from "../DatePicker/DatePicker.js";
import { TimePicker } from "../TimePicker/TimePicker.js";
import { Select } from "../Select/Select.js";
import { TagsInput } from "../TagsInput/TagsInput.js";
import { useRialtoLocale, type RialtoLocale } from "../../i18n/RialtoLocaleProvider";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./FieldWidget.module.css";

type FieldKind = FieldDescriptor["kind"];

/** Used when no provider names a locale, matching the en-US default messages. */
const DEFAULT_LOCALE = "en-US";

export interface FieldWidgetProps {
  descriptor: FieldDescriptor;
  mode: "edit" | "read";
  /** Called with the new value in edit mode. The value is untrusted until the server re-validates it. */
  onChange?: (value: unknown) => void;
  /** Text typed into a tags field but not yet committed as a tag. Lets the host keep it across a remount. */
  draft?: string;
  onDraftChange?: (draft: string) => void;
}

interface EditProps {
  descriptor: FieldDescriptor;
  onChange: (value: unknown) => void;
  draft?: string;
  onDraftChange?: (draft: string) => void;
}

interface Widget {
  edit: (props: EditProps) => ReactNode;
  read: (descriptor: FieldDescriptor, i18n: RialtoLocale) => ReactNode;
}

/* ── Value helpers ────────────────────────────── */

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function isEmpty(value: unknown): boolean {
  return value == null || value === "" || (Array.isArray(value) && value.length === 0);
}

/** Money lives as integer minor units (cents); never route it through a float. */
export function formatMinorUnits(minor: number): string {
  const negative = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  const whole = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}$${whole}.${cents}`;
}

function minorToDraft(minor: number): string {
  return formatMinorUnits(minor).replace(/[$,-]/g, "");
}

/** Parses typed major units ("12.5") into integer minor units without float math; null when not a valid amount. */
function parseMinorUnits(text: string): number | null {
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) return null;
  const whole = Number(match[1] || "0");
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  return whole * 100 + cents;
}

function dateParts(iso: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Formats in UTC from the date parts so the browser time zone never shifts the day. */
export function formatDate(
  iso: string,
  locale: string,
  dateStyle: "long" | "medium" = "long"
): string {
  const parts = dateParts(iso);
  if (!parts) return iso;
  const [y, mo, d] = parts;
  return new Intl.DateTimeFormat(locale, { dateStyle, timeZone: "UTC" }).format(
    new Date(Date.UTC(y, mo - 1, d))
  );
}

export function formatTime(hhmm: string, locale: string): string {
  const m = /^(\d{2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  return new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(1970, 0, 1, Number(m[1]), Number(m[2])))
  );
}

function optionLabel(descriptor: FieldDescriptor, value: string): string {
  return descriptor.options?.find((o) => o.value === value)?.label ?? value;
}

/* ── Shared edit chrome ───────────────────────── */

function ErrorText({ id, error }: { id: string; error?: string }) {
  return error ? (
    <p id={id} className={styles.error} role="alert">
      {error}
    </p>
  ) : null;
}

/** Aria props that make `error` the control's own description, for controls with no error text. */
function errorProps(id: string, error?: string) {
  return error ? { "aria-invalid": true, "aria-describedby": id } : {};
}

function BooleanEdit({ descriptor, onChange }: EditProps) {
  const errorId = useId();
  return (
    <div className={styles.edit}>
      <Toggle
        label={descriptor.label}
        checked={descriptor.value === true}
        onCheckedChange={onChange}
        // axe reads only Toggle's first, hidden track label once the input is described.
        aria-label={descriptor.label}
        {...errorProps(errorId, descriptor.error)}
      />
      <ErrorText id={errorId} error={descriptor.error} />
    </div>
  );
}

function MoneyEdit({ descriptor, onChange }: EditProps) {
  const [draft, setDraft] = useState(() => minorToDraft(asNumber(descriptor.value)));
  return (
    <Input
      label={descriptor.label}
      inputMode="decimal"
      value={draft}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={(e) => {
        const next = e.target.value;
        const minor = parseMinorUnits(next);
        if (minor === null) return;
        setDraft(next);
        onChange(minor);
      }}
    />
  );
}

/* ── Widgets: one per kind, edit + read ───────── */

const textWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <Input
      label={descriptor.label}
      value={asString(descriptor.value)}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
  read: (d) => asString(d.value),
};

const longTextWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <TextArea
      label={descriptor.label}
      value={asString(descriptor.value)}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
  read: (d) => asString(d.value),
};

const numberWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <NumberInput
      label={descriptor.label}
      value={asNumber(descriptor.value)}
      min={descriptor.min}
      max={descriptor.max}
      step={descriptor.step}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={onChange}
    />
  ),
  read: (d) => String(asNumber(d.value)),
};

const partySizeWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <NumberInput
      label={descriptor.label}
      value={asNumber(descriptor.value)}
      min={descriptor.min ?? 1}
      max={descriptor.max}
      step={descriptor.step ?? 1}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={onChange}
    />
  ),
  read: (d) => String(asNumber(d.value)),
};

const moneyWidget: Widget = {
  edit: (props) => <MoneyEdit {...props} />,
  read: (d) => formatMinorUnits(asNumber(d.value)),
};

const booleanWidget: Widget = {
  edit: (props) => <BooleanEdit {...props} />,
  read: (d, { messages }) => (d.value === true ? messages.yes : messages.no),
};

const dateWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <DatePicker
      label={descriptor.label}
      value={asString(descriptor.value) || null}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={onChange}
    />
  ),
  read: (d, { locale }) => formatDate(asString(d.value), locale ?? DEFAULT_LOCALE),
};

const timeWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <TimePicker
      label={descriptor.label}
      value={asString(descriptor.value) || null}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={onChange}
    />
  ),
  read: (d, { locale }) => formatTime(asString(d.value), locale ?? DEFAULT_LOCALE),
};

const selectWidget: Widget = {
  edit: ({ descriptor, onChange }) => (
    <Select
      label={descriptor.label}
      options={descriptor.options ?? []}
      value={asString(descriptor.value)}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onChange={onChange}
    />
  ),
  read: (d) => optionLabel(d, asString(d.value)),
};

function DaysEdit({ descriptor, onChange }: EditProps) {
  const errorId = useId();
  const selected = asStringArray(descriptor.value);
  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{descriptor.label}</legend>
      {(descriptor.options ?? []).map((option) => (
        <Checkbox
          key={option.value}
          label={option.label}
          checked={selected.includes(option.value)}
          {...errorProps(errorId, descriptor.error)}
          onCheckedChange={(checked) =>
            onChange(
              checked
                ? [...selected, option.value]
                : selected.filter((value) => value !== option.value)
            )
          }
        />
      ))}
      <ErrorText id={errorId} error={descriptor.error} />
    </fieldset>
  );
}

function Chips({ items }: { items: string[] }) {
  return (
    <ul className={styles.chips}>
      {items.map((item, i) => (
        <li key={`${item}-${i}`} className={styles.chip}>
          {item}
        </li>
      ))}
    </ul>
  );
}

const daysWidget: Widget = {
  edit: (props) => <DaysEdit {...props} />,
  read: (d) => <Chips items={asStringArray(d.value).map((v) => optionLabel(d, v))} />,
};

const tagsWidget: Widget = {
  edit: ({ descriptor, onChange, draft, onDraftChange }) => (
    <TagsInput
      label={descriptor.label}
      value={asStringArray(descriptor.value)}
      draft={draft}
      onDraftChange={onDraftChange}
      error={Boolean(descriptor.error)}
      hint={descriptor.error}
      onValueChange={onChange}
    />
  ),
  read: (d) => <Chips items={asStringArray(d.value)} />,
};

/** One widget per field kind. `Record<FieldKind, …>` makes a kind without a widget a type error. */
export const FIELD_WIDGETS: Record<FieldKind, Widget> = {
  text: textWidget,
  longText: longTextWidget,
  number: numberWidget,
  money: moneyWidget,
  boolean: booleanWidget,
  date: dateWidget,
  time: timeWidget,
  partySize: partySizeWidget,
  table: selectWidget,
  days: daysWidget,
  tags: tagsWidget,
  select: selectWidget,
};

/** The read-only text of a field's value, formatted by kind ("Not set" when empty). Shared with the diff row. */
export function FieldReadValue({ descriptor }: { descriptor: FieldDescriptor }) {
  const i18n = useRialtoLocale();
  return isEmpty(descriptor.value)
    ? i18n.messages.notSet
    : FIELD_WIDGETS[descriptor.kind].read(descriptor, i18n);
}

/** Renders one proposal or resource field: an editable control, or a labelled read-only value. */
export function FieldWidget({
  descriptor,
  mode,
  onChange,
  draft,
  onDraftChange,
}: FieldWidgetProps) {
  const i18n = useRialtoLocale();
  const widget = FIELD_WIDGETS[descriptor.kind];
  if (mode === "edit") {
    return (
      <>
        {widget.edit({ descriptor, onChange: (value) => onChange?.(value), draft, onDraftChange })}
      </>
    );
  }
  const empty = isEmpty(descriptor.value);
  return (
    <div className={styles.row}>
      <dt className={styles.label}>{descriptor.label}</dt>
      <dd className={`${styles.value}${empty ? ` ${styles.empty}` : ""}`}>
        {empty ? i18n.messages.notSet : widget.read(descriptor, i18n)}
      </dd>
    </div>
  );
}
