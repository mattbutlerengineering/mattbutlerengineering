# Form

Validates its fields on submit and announces what needs fixing.

## When to use

A form with two or more fields that must pass checks before saving. A single field or a live setting: no Form needed. Wrap each field in [FormField](FormField.md). See [forms](../patterns/forms.md) and the [decision tree](../decision-tree/index.md).

## Content

Each `validate` returns the error message, written as the fix ([voice and tone](../content/voice-and-tone.md)). The summary title comes from the locale message `fieldsNeedAttention(count)`; do not replace it with copy of your own.

## States

Before submit: no errors shown. After a failed submit: an error summary plus an error on each failing field. After a valid submit: `onValidSubmit` runs. No built-in submitting or success state; the caller supplies them, for example a loading [Button](Button.md).

## Accessibility

- Renders a `<form noValidate>`; native browser validation bubbles are off, so every check must be a `validate` function.
- The error summary is `role="alert"` with `aria-live="assertive"`, rendered above the fields, so a failed submit is announced.
- Keyboard (from JSDoc): Enter submits from a single-line field when the form has a submit button; focus does not move when validation fails.
- A field error the summary carries stays visible and linked with `aria-describedby` but is not announced twice. With `showErrorSummary={false}` each field announces its own error.
- Touch target, reduced motion: none of its own.

## Consistency

`onValidSubmit` replaces `onSubmit` (the type omits it). Keep the submit [Button](Button.md) last. Do not build a second summary beside the built-in one.

## Do and don't

| Do                                                           | Don't                                           |
| ------------------------------------------------------------ | ----------------------------------------------- |
| `<Form onValidSubmit={save}>` with a `<FormField>` per field | Native `required` attributes for the real check |
| Return a specific message: `Enter a party size of 1 or more` | `Invalid`                                       |

## Gaps

- Focus stays where it is after a failed submit; it does not move to the summary or the first invalid field.
- Validation runs only on submit; there is no per-field blur validation.
- No built-in submitting or disabled state for the form as a whole.
