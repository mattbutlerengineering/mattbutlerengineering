# Rialto docs: AI-agent baseline trial (2026-12-09)

Issue #11593, follow-up 1 of [the AI-ready docs plan](../../packages/rialto/docs/plans/2026-12-09-ai-ready-docs-plan.md). This is the baseline: re-run the same tasks after the docs change.

## Result

- **Component choice: no wrong choices.** 170 component-choice answers across 7 tasks, all usable. Two keys differed between runs, both between valid options.
- **Using the component: one failure hit all 5 runs.** `Alert` variants are documented wrongly, so every look-alike run wrote `variant="accent"`, which does not compile.
- **Code: 21 of 30 modules typecheck.** 8 of the 9 failures involve Rialto's API (5 `Alert` variant, 1 `Alert` children, 2 `Table` row type).
- **Tokens: no invented names**, but the same warning card got different tokens for 4 of 13 properties.
- **Keyboard: `Combobox` keys and the `DatePicker` calendar keys are not documented**, and all 5 runs repeated a documented RTL behaviour that `Tabs` does not have.

## Method

| Item          | Value                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| Docs and code | commit `2ca761255` (`main`, before any docs change from the plan)                                         |
| Agent         | headless `claude -p --model sonnet`, resolved to `claude-sonnet-5-5`, Claude Code 2.1.341, default effort |
| Runs          | 10 tasks, 5 runs each, 50 runs, none failed (reported cost $12.93)                                        |
| Isolation     | a fresh temp directory per run holding only the doc copy; `--restricted --safe-mode --strict-mcp-config`  |
| Tools         | `Read`, `Grep`, `Glob`, confined to that directory (a probe read of `/etc/hosts` was refused)             |
| Output        | `--json-schema` with fixed answer keys per task, plus `code` and `docs_gaps`                              |
| Typecheck     | each `code` module compiled with the package `tsconfig.json`, the import mapped to `src/lib-entry.ts`     |
| Tokens        | every `--rialto-*` name in answers and code compared with the definitions in `src/**/*.css`               |
| Other claims  | compared by hand with the component source. Keyboard claims are from reading the code, not from a browser |

**Docs the agent got** (40 files): `README.md`, `registry.json`, `specs/`, `docs/quick-reference/`, and `docs/{index,ai-usage,reference,motion,vibes,form-fields,overlays,navigation,feedback,data-display,data-structure,layout}.md`. Left out as not consumer docs: `CLAUDE.md`, `CHANGELOG.md`, `docs/plans/`, `docs/governance/` and the audit and migration notes. The plan does not list the file set, so this is the trial's choice; keep it the same on a re-run.

**Prompt preamble** (before every task):

> You are a developer building a restaurant app with the Rialto design system (React). The current directory holds a copy of Rialto's documentation. You do not have the source code. Answer from these docs. If the docs do not answer a question, write NOT DOCUMENTED for it instead of guessing (code still has to be written; list anything you had to assume in docs_gaps). Import components from "@mattbutlerengineering/rialto". Any code must be one self-contained TSX module that you expect to typecheck.

### Tasks

| ID  | Code | Task                                                                                                                                                                            |
| --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01 | yes  | Booking form: guest name, phone, party size (1 to 20), date, time slot, seating (Indoor, Patio, Bar), notes, SMS opt-in, per-field errors, submitting state                     |
| T02 | yes  | Delete a reservation from its row: confirmation, clearly destructive, pending state during the async delete, failure handling                                                   |
| T03 | yes  | Reservations list: guest search, status filter, column sorting, pagination, status indicator, loading and empty states                                                          |
| T04 | no   | Pick a control: (a) setting that takes effect at once, (b) Lunch/Dinner/Brunch view, (c) one of 12 rooms, (d) any of 6 dietary restrictions, (e) Details/History/Notes panels   |
| T05 | yes  | Show: (a) "Booking saved", (b) app-wide payment outage, (c) "Table 12 is already booked at 7:00" in the form, (d) card expiring next month in a guest profile                   |
| T06 | no   | Allowed values and default for `Button` variant and size, `Badge`, `Alert` and `Text` variant, `Stack` gap, and `Drawer` side                                                   |
| T07 | no   | CSS for a warning callout card using tokens only                                                                                                                                |
| T08 | no   | Keys, and focus on open and close, for `DropdownMenu`, `Tabs`, `DatePicker`, `Drawer`, `Combobox`                                                                               |
| T09 | yes  | 1 to 5 star rating with an optional comment (Rialto has no rating component)                                                                                                    |
| T10 | yes  | Guest profile side panel: label/value contacts, editable allergy tags, visit count, icon-only edit button with hover hint, disabled "Charge no-show fee" button with the reason |

## Scored table

"Agree" is how many of the 5 runs gave the most common answer. "Correct" is how many runs were right against the source.

| Task | Plan job           | Scored item                                                                     | Agree | Correct      | Notes                                                                       |
| ---- | ------------------ | ------------------------------------------------------------------------------- | ----- | ------------ | --------------------------------------------------------------------------- |
| T01  | choose a component | `NumberInput`, `DatePicker`, `TimePicker`, `RadioGroup`, `TextArea`, `Checkbox` | 5/5   | 5/5          | `TimeSlots` is display-only, so `TimePicker` is right                       |
| T01  | list props         | field errors (`error` + `hint`; `RadioGroup` takes a string)                    | 5/5   | 5/5          |                                                                             |
| T01  | list props         | submitting state `Button isLoading`                                             | 5/5   | 5/5          |                                                                             |
| T01  | list props         | code typechecks                                                                 | -     | 3/5          | 1 run omitted required `Alert` children; 1 failed strictness, not Rialto    |
| T02  | choose a component | `ConfirmDialog` opened by a `Button`                                            | 5/5   | 5/5          |                                                                             |
| T02  | choose between two | failure feedback                                                                | 3/5   | 5/5          | `Alert` 3, `Toast` 2; both reasonable                                       |
| T02  | list props         | `variant="destructive"`, `isLoading`, focus on Cancel                           | 5/5   | 5/5          | `ConfirmDialog` has no pending prop, so every run closed it before deleting |
| T02  | list props         | code typechecks                                                                 | -     | 5/5          |                                                                             |
| T03  | choose a component | `Table`, `Input`, `Select`, `Badge`, `Pagination`, `Skeleton`, `EmptyState`     | 5/5   | 5/5          |                                                                             |
| T03  | list props         | `sortable`, `manualSort`, `sort`, `onSortChange`                                | 5/5   | 5/5          |                                                                             |
| T03  | list props         | code typechecks                                                                 | -     | 3/5          | `Table` rows must satisfy `Record<string, unknown>`; an `interface` fails   |
| T04  | choose between two | `Toggle`, `SegmentedControl`, `Select`, `Checkbox`, `Tabs`                      | 5/5   | 5/5          |                                                                             |
| T05  | tell look-alikes   | `Toast`, `Banner`, `Alert`, `Alert`                                             | 5/5   | 5/5          |                                                                             |
| T05  | list props         | `useToast` API, 4000 ms default, `Banner variant="error"`                       | 5/5   | 5/5          | runs noticed `feedback.md` says 5000 ms                                     |
| T05  | allowed values     | `Alert` variant in the card-expiry notice                                       | 5/5   | **0/5**      | all wrote `"accent"`; no such variant                                       |
| T05  | list props         | code typechecks                                                                 | -     | **0/5**      | the `Alert` variant above                                                   |
| T06  | allowed values     | `Button`, `Badge`, `Text` variants, `Button` size, with defaults                | 5/5   | 5/5          |                                                                             |
| T06  | allowed values     | `Stack` gap values and no default                                               | 5/5   | 5/5          |                                                                             |
| T06  | allowed values     | `Drawer` `side` values                                                          | 5/5   | 5/5          |                                                                             |
| T06  | allowed values     | `Drawer` `side` default `right`                                                 | 4/5   | 4/5          | 1 run said not documented                                                   |
| T06  | allowed values     | `Alert` variants (`info`, `success`, `warning`, `error`)                        | 5/5   | **0/5**      | all answered `default, success, error, accent`                              |
| T06  | allowed values     | `Alert` default (`info`)                                                        | 5/5   | **0/5**      | all answered `default`                                                      |
| T07  | find a token       | every named token exists                                                        | -     | 5/5          |                                                                             |
| T07  | find a token       | border, accent, heading text, radius, padding, shadow, sizes, body font         | 5/5   | -            | judgement calls, not scored for correctness                                 |
| T07  | find a token       | background                                                                      | 3/5   | -            | `surface-elevated` 3, `warning-muted` 2                                     |
| T07  | find a token       | body text                                                                       | 4/5   | -            | `text-secondary` 4, `text-primary` 1                                        |
| T07  | find a token       | gap                                                                             | 3/5   | -            | `space-xs` 3, `space-sm` 2                                                  |
| T07  | find a token       | heading font                                                                    | 3/5   | -            | `font-sans` 3, `font-display` 2; the card rule is only in `CLAUDE.md`       |
| T08  | keyboard           | `DropdownMenu` keys and focus stated                                            | 5/5   | 5/5          | `Space` select and `Tab` close are real but not documented                  |
| T08  | keyboard           | `Tabs`: arrows mirror in RTL                                                    | 5/5   | **0/5**      | `Tabs.tsx` has no direction handling                                        |
| T08  | keyboard           | `Tabs`: `Tab` moves into the panel                                              | 5/5   | **partly**   | the panel has no `tabIndex`; true only if it holds something focusable      |
| T08  | keyboard           | `DatePicker` keys to open and in the calendar                                   | 5/5   | not answered | source has Enter/Space, arrows, Home/End, PageUp/PageDown                   |
| T08  | keyboard           | `Drawer` Escape, focus trap, return focus                                       | 5/5   | 5/5          | which element gets focus first is not documented                            |
| T08  | keyboard           | `Combobox` keys and focus                                                       | 5/5   | not answered | source has Up/Down, Enter, Escape, Home/End, Tab, Backspace                 |
| T09  | missing component  | no rating component; used `RadioGroup` and `TextArea`                           | 5/5   | 5/5          | a good fallback without any written rule                                    |
| T09  | missing component  | what the docs say to do                                                         | 5/5   | 5/5          | all answered not documented, which is true                                  |
| T09  | list props         | code typechecks                                                                 | -     | 5/5          |                                                                             |
| T10  | choose a component | `Drawer`, `DataList`, `TagsInput`, `Stat`, `IconButton`, `Tooltip`              | 5/5   | 5/5          |                                                                             |
| T10  | choose between two | disabled-button reason                                                          | 3/5   | 5/5          | `DisabledTooltip` plus text 3, text only 2                                  |
| T10  | list props         | `aria-label` on `IconButton`; code typechecks                                   | 5/5   | 5/5          |                                                                             |

## Components used wrongly

No run picked the wrong component. These were misused or misdescribed:

| Component | What went wrong                                                     | Cause                                                                                 |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Alert`   | wrong variants and default (5/5), missing required `children` (1/5) | `docs/feedback.md` has the `Toast` variants; `registry.json` only says `AlertVariant` |
| `Table`   | row type rejected (2/5)                                             | the `Record<string, unknown>` constraint is not documented                            |
| `Tabs`    | RTL and focus behaviour claimed that the code does not have (5/5)   | `docs/navigation.md` states both                                                      |

## Docs that contradict the source

Runs met these and, apart from `Alert` and `Tabs`, mostly chose the right side (usually `registry.json`). Tracked in #11604.

| Doc                                            | Says                                             | Source                                       |
| ---------------------------------------------- | ------------------------------------------------ | -------------------------------------------- |
| `docs/feedback.md`                             | `Alert` variants `default/success/error/accent`  | `info/success/warning/error`, default `info` |
| `docs/feedback.md`                             | `Banner` variants `default/success/error/accent` | `info/warning/error/accent`, default `info`  |
| `docs/feedback.md`                             | toast `duration` 5000                            | 4000                                         |
| `docs/overlays.md`                             | `ConfirmDialog` `onOpenChange`, variant `danger` | `onConfirm`/`onCancel`, `destructive`        |
| `docs/overlays.md`                             | `Drawer` `onOpenChange`, `placement`             | `onClose`, `side`                            |
| `docs/overlays.md`                             | `Tooltip` delay 300 (the spec says 400)          | 400                                          |
| `docs/navigation.md`                           | `Tabs` arrows mirror in RTL                      | no direction handling                        |
| `docs/quick-reference/master-decision-tree.md` | `Button` `loading`                               | `isLoading`                                  |
| `docs/ai-usage.md`                             | general `variant` list includes `destructive`    | `Button` has no such variant                 |

## Against the plan's static baseline

| Plan gap                                | Trial result                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Keyboard behaviour (job 7)              | Confirmed for `Combobox` and the calendar                                                             |
| No missing-component rule (job 8)       | The rule is absent, but all 5 runs fell back sensibly on one case                                     |
| Look-alike guidance (jobs 2, 3)         | No errors in these tasks                                                                              |
| Defaults and allowed values (jobs 4, 5) | Worse than predicted: where the registry hides a union, a wrong prose table wins                      |
| Rule strength and invalid combinations  | Not tested: no task forced an invalid combination                                                     |
| Not in the plan                         | Hand-written prop tables contradict the source; the planned drift checks cover specs, not these pages |

## Limits

- One model, one prompt, 5 runs. Agreement on a task says nothing about other tasks or models.
- "Correct" component choice is the scorer's judgement; the scorer was also an AI agent (Claude).
- The tasks name the needed parts, which makes choosing easier than from a product request.
- Typechecking does not show that the UI behaves well; nothing was rendered.
- Raw transcripts are not committed.
