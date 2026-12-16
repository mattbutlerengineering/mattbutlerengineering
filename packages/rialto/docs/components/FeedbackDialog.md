# FeedbackDialog

A modal for reporting a bug or idea, with the context that will be attached shown before sending.

## When to use

A send-feedback flow that files an issue and reports its number. Use `FeedbackButton` for a trigger that opens it and returns focus on close; its `icon` is decorative, drawn before the label. A general form in a modal: [Dialog](Dialog.md). See the [decision tree](../decision-tree/index.md).

## Content

The caller supplies every string in `labels` (and its locales). `contextItems` lists what is attached, such as the page, so the reporter sees it before sending. The message must be 10 to 2000 characters; the email is optional ([component text](../content/component-text.md)).

## States

Four phases. Editing: type, message and optional email. Sending: Cancel and the fields are disabled and Send shows its loading text. Failed: the draft is kept, the error text shows and the button reads the retry label. Sent: a success dialog with the issue number and a done button. Send stays disabled until the message length is valid; a bad email shows its error on submit.

## Accessibility

- It is a [Dialog](Dialog.md): `role="dialog"`, named by `labels.title`.
- Escape closes it, except while sending. Tab and Shift+Tab cycle inside.
- Focus moves in on open and returns to the trigger on close.
- The type picker is a SegmentedControl named by `labels.typeLabel`; the fields use TextArea and Input labels, hints and errors.
- Touch target: it follows Button, Input and SegmentedControl.

## Consistency

Pass `onSubmit` that rejects on failure so the error state shows. Do not put personal data in `contextItems`.

## Do and don't

| Do                                                                      | Don't                                  |
| ----------------------------------------------------------------------- | -------------------------------------- |
| `<FeedbackButton label="Send feedback" onSubmit labels contextItems />` | Attach context the reporter cannot see |
| Reject `onSubmit` on failure so the draft is kept                       | Hard-code copy; pass `labels`          |

## Gaps

None found.
