# ImageUpload

A tile that accepts one image by click or drop, then becomes its preview.

## When to use

One picture with a known shape (logo, dish photo). Documents or several files: [FileUpload](FileUpload.md). See the [decision tree](../decision-tree/index.md). It is fully controlled: the parent owns `value`, `progress`, `done` and `error`.

## Content

`label` names the image (`Logo`); `hint` gives the format and size (`PNG, SVG, or JPG, max 2MB`). Tile text (Add image, Replace) comes from the locale messages. `error` is a message string ([component text](../content/component-text.md)).

## States

Empty, drag over, preview, uploading (progress bar from `progress`), done (check mark), error, disabled (with optional `disabledReason` tooltip and lock icon). `required` marks the label with `*` and sets native `required` on the hidden file input; `showOptional` adds `(optional)` when not required. `onChange` gets the `File`, or null on Replace; `onValidationError` gets size and type failures.

## Accessibility

- The empty tile is `role="button"` with `tabIndex` 0 and is labelled by the label; with a preview it is not a button, so the Replace control is the only one (avoids nested interactive).
- Keyboard (from JSDoc): Enter or Space opens the file picker from the empty tile.
- The preview `<img>` has `alt` from `label`, else a default "uploaded image" message.
- Progress is `role="progressbar"` with `aria-valuenow`, min and max; completion is `role="status"` with `aria-live="polite"`.
- The error is `role="alert"` with `aria-live="assertive"`, linked with `aria-describedby`, and has an icon as well as colour.
- The hidden file input is `aria-hidden` and not focusable.
- When `disabled` and `disabledReason` are both set, `DisabledTooltip` wraps the tile and exposes the reason on hover or keyboard focus, with a decorative lock icon outside the `role="button"` tile.
- On coarse pointers (`@media (pointer: coarse)`), the `Replace` button stays visible (`opacity: 1`) and enforces a 44×44px minimum target size (the `sm` tile itself is already 80×80px).

## Consistency

Sizes `sm`, `md`, `lg`. Error and hint sit below the tile. Validate size and type here; check content on the server.

## Do and don't

| Do                                                                                | Don't                                       |
| --------------------------------------------------------------------------------- | ------------------------------------------- |
| `<ImageUpload label="Logo" value={url} onChange={setFile} maxSize={2_000_000} />` | Hold the file only in the tile              |
| Show `progress` while the request runs                                            | Treat the check mark as saved on the server |

## Gaps

- Nothing sets `aria-invalid` on the tile; the error is announced as an alert instead.
