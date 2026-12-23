# TagsInput

Free-text entry that turns each typed value into a removable chip.

## When to use

Open-ended notes the guest or venue types themselves (dietary needs, venue tags). Picking from a fixed list: [Combobox](Combobox.md) with `multiple`. One free-text value: [Input](Input.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` is required. Tags are short phrases, shown as typed (trimmed). `placeholder` tells how to add one. `hint` doubles as the error message when `error` is set ([component text](../content/component-text.md)).

## States

Default, focus, with tags, at the `maxTags` limit, disabled (`disabledReason` shows a lock and tooltip; chips lose their dismiss button), required or optional marker (`required`, `showOptional`), error (`error` plus `hint`). Value and draft text can each be controlled or uncontrolled.

## Accessibility

- A visible `<label>` and a text input; `error` sets `aria-invalid` and the hint is wired through the shared field (`useField`).
- Chips are a `role="list"` of [Tag](Tag.md) items, each with a dismiss button.
- Keyboard (from JSDoc): Enter or comma adds the typed tag; Backspace on an empty field removes the last tag. Enter during IME composition does not commit. Pasting text with a comma or newline adds several tags.
- A live region announces added, removed, duplicate and limit-reached events from the locale messages.
- After removing a tag, focus returns to the text input.
- Reduced motion: chip enter and exit become an opacity fade.
- Touch: under `@media (pointer: coarse)`, `.box` enforces a 44px `min-block-size` floor (ADR-054) without altering desktop density.

## Consistency

Duplicates are rejected, compared case-insensitively, unless `allowDuplicates`. Use `onValueChange` for the full list. Chips are the shared Tag styling.

## Do and don't

| Do                                                                    | Don't                                     |
| --------------------------------------------------------------------- | ----------------------------------------- |
| `<TagsInput label="Dietary notes" onValueChange={set} maxTags={5} />` | TagsInput for choosing from known options |
| Say the limit in `hint`                                               | Tags that need long sentences             |

## Gaps

- The hint is the only error slot; a tag-level error cannot be shown.
