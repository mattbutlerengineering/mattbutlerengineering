# FileUpload

A labelled file picker with a drop zone and a removable list of chosen files.

## When to use

Documents or several files (menus as PDF, CSV imports). A single picture shown as a preview tile: [ImageUpload](ImageUpload.md). See the [decision tree](../decision-tree/index.md). It reports the accepted `File[]`; uploading is the caller's job.

## Content

`label` names what to upload (`Menus`); `hint` lists the rules (`PDF, up to 5 MB`). The button and drop prompt come from the locale messages. See [component text](../content/component-text.md).

## States

Default, dragging over the zone, with files, rejected files (listed with the reason), disabled (`disabledReason` shows a lock and tooltip), required or optional marker (`required`, `showOptional`), error. `accept`, `maxSize`, `multiple` and `maxFiles` set the checks. Without `multiple`, a new file replaces the old one. Controlled (`value`) or uncontrolled (`defaultValue`).

## Accessibility

- The `<label>` names the native file input, which is hidden with `tabIndex=-1`; keyboard users reach the Choose button instead.
- Keyboard (from JSDoc): Enter or Space opens the picker, or removes the file on a remove button.
- `error` is a string; it sets `aria-invalid` and is linked with `aria-describedby` along with `hint`.
- A live region announces files added, rejected and removed.
- After a file is removed, focus returns to the Choose button.
- Rejection reasons are listed as text (too large, type not accepted, too many files), not colour alone.
- Touch: under `@media (pointer: coarse)`, `.browse` enforces a 44px `min-block-size` floor and `.remove` enforces 44px `min-inline-size` and `min-block-size` floors (ADR-054) without altering desktop density.

## Consistency

Error is a message string, unlike the boolean `error` plus `hint` on [Input](Input.md). Match `accept` to the hint wording.

## Do and don't

| Do                                                                                   | Don't                                                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `<FileUpload label="Menus" accept=".pdf" maxSize={5_000_000} onFilesChange={set} />` | Only a drag target, with no button                   |
| State the limits in `hint`                                                           | Uploading inside `onFilesChange` with no progress UI |

## Gaps

- No upload progress or per-file status; the caller must show one.
