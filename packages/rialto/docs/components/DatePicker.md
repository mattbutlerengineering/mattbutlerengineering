# DatePicker

A date field that opens a calendar, and can also be typed into.

## When to use

One date (check-in, event day). A start and end: DateRange or DateRangePicker. A calendar always on screen: Calendar. See the [decision tree](../decision-tree/index.md). The value is an ISO `yyyy-mm-dd` string or `null` (ADR-024).

## Content

`label` names the date (`Check-in`); `placeholder` shows the expected format; `hint` helps or carries the error. Month and weekday names use `locale`. See [component text](../content/component-text.md) and [localization](../content/localization.md).

## States

Default, open, selected, empty, typing (`editable`), disabled (`disabledReason` shows a lock and tooltip), required or optional marker (`required`, `showOptional`), error (`error` plus `hint`), days disabled by `min`, `max` or `isDateDisabled`. Always controlled: `value` and `onChange`. Typed text that is not a date, or is refused, stays in the field with a message and `onChange(null)`.

## Accessibility

- The trigger is an [Input](Input.md) with `role="combobox"`; with no `label` it is named by the locale "choose date" message. The calendar opens in a popover, and in `editable` mode a calendar button has its own accessible name.
- Keyboard (from JSDoc): Enter or Space opens from a read-only field; ArrowDown opens from an editable field; Enter commits typed text; Escape closes. Tab and Shift+Tab move among the calendar controls, then close the popup and move on. Focus moves into the calendar on open (selected day, else today) and returns to the trigger on close.
- `error` announces the hint as an alert.
- Touch: the trigger inherits the Input 44px floor (ADR-054), and the Calendar grid expands day cells and month navigation buttons to 44px under `@media (pointer: coarse)` while shrinking inline if needed.

## Consistency

`weekStartsOn` defaults to the locale, then Monday. `defaultMonth` opens an end-date field on the start date's month. `placement` defaults to bottom, and the calendar fits under the field when it can.

## Do and don't

| Do                                                                           | Don't                                  |
| ---------------------------------------------------------------------------- | -------------------------------------- |
| `<DatePicker label="Check-in" value={d} onChange={setD} min="2026-01-01" />` | `Date` objects in `value`              |
| `editable` for dates far from today                                          | A DatePicker for a birth year dropdown |

## Gaps

None found.
