/**
 * Catalog metadata for the DatePicker component. Read by the @mbe/rialto-catalog
 * generator to emit the Zod prop schema and AI description.
 *
 * `include: false` — DatePicker is a controlled widget that requires an
 * `onChange` callback and cannot be expressed as static AI-generated markup, so
 * it is kept in the metadata but excluded from the catalog the AI consumes.
 *
 * Value type: `string | null` (ISO `yyyy-mm-dd`), shared by Calendar/DateRange
 * per ADR-024 (`docs/adr/ADR-024-date-value-vocabulary.md`).
 */
import type { CatalogMeta } from "../catalog-meta";

export const datePickerCatalogMeta = {
  name: "DatePicker",
  include: false,
  description:
    "Date field: a read-only trigger input that opens a popover-hosted Calendar. Controlled via value (yyyy-mm-dd ISO string) and onChange; supports min/max bounds, an isDateDisabled predicate, locale, and weekStartsOn. editable lets the date be typed, with a problem shown for text that is not an allowed date; defaultMonth sets the month an empty field's calendar opens on. Focus lands on the selected or current day on open and returns to the trigger on select or Escape. Tab and Shift+Tab move among the calendar controls, then close the popup without changing the date and move on.",
} satisfies CatalogMeta;
