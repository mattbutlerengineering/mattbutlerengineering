# FormField

Connects one field to its Form's submit-time validation.

## When to use

Wrap a single field element inside a [Form](Form.md) when its value must be checked on submit. Outside a Form, or for a field with no check, use the field alone. See [forms](../patterns/forms.md) and the [decision tree](../decision-tree/index.md).

## Content

None of its own. The error text is whatever `validate` returns, and it replaces the field's `hint` while the error shows. Write it as the fix ([voice and tone](../content/voice-and-tone.md)).

## States

Valid or untouched: the child renders as given. After a failed submit with a failing `validate`: the child gets `error` and `hint` set to the message. Clears when the field passes on a later submit.

## Accessibility

- Renders no element of its own; it clones the child with `id`, `error` and `hint`, so the child's own label, `aria-invalid` and `aria-describedby` wiring does the work.
- Keyboard, focus, touch target, reduced motion: none of its own.
- Announcements come from the enclosing Form's summary and the child's error slot.

## Consistency

Takes exactly one child that accepts `id`, `error` and `hint`: Input, TextArea, NumberInput, Select or Combobox. `name` must be unique in the form. Keep `validate` stable (`useCallback`), because a new function re-registers the field on every render.

## Do and don't

| Do                                                                                 | Don't                                              |
| ---------------------------------------------------------------------------------- | -------------------------------------------------- |
| `<FormField name="email" validate={check}><Input label="Email" ... /></FormField>` | Two children in one FormField                      |
| A unique `name` per field                                                          | Wrapping a Checkbox or Toggle; they take no `hint` |

## Gaps

- Outside a Form it reads the default context and will not show errors; nothing warns.
- Only fields with an `error` and `hint` pair work; Checkbox, DatePicker, FileUpload and TagsInput do not fit the child type or take string errors differently.
- An inline `validate` re-registers on each render.
