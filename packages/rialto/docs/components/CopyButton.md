# CopyButton

Copies a string or async value to the clipboard with animated confirmation feedback and a polite live-region announcement.

## When to use

Use for identifiers and values users routinely paste elsewhere: confirmation or reservation codes, share or invite URLs, API keys, tokens, IDs, guest contact details (email, phone, address) on staff views, webhook endpoints, and code snippets. Place it inline beside the value or inside [InputGroup](InputGroup.md) for read-only fields. Avoid adding a separate [Toast](Toast.md) when the inline icon, tooltip, and live-region feedback already confirm the copy.

Do not use for duplicating or cloning a domain entity (use [Button](Button.md) or [DropdownMenu](DropdownMenu.md) labelled `Duplicate`), general navigation or share sheets, short plain prose users do not paste elsewhere, or every cell in a dense table (prefer a row detail drawer or key identifier column only). See the [decision tree](../decision-tree/index.md) for comparing `CopyButton`, [IconButton](IconButton.md), and [Button](Button.md).

## Content

Provide `label` naming what is copied (for example `Copy confirmation code`) whenever more than one copyable value appears on screen; otherwise the localized default (`Copy`) applies. Override `copiedLabel` or `errorLabel` only when the context needs specificity (for example `Link copied`). All default strings come from `RialtoMessages` (`copy`, `copied`, `copyFailed`) across `en-US`, `en-GB`, `es-MX`, and `fr-CA`. See [component text limits](../content/component-text.md).

## States

- **Default (idle)**: renders the two-overlapping-sheets copy icon.
- **Hover / Focus**: inherits [Button](Button.md) hover surface and focus ring; icon-only mode displays the state-aware [Tooltip](Tooltip.md) (`Copy` by default).
- **Active (pressed)**: inherits [Button](Button.md) tactile press detent (`scale: 0.975, y: 1`).
- **Copied**: swaps to a checkmark icon tinted with `--rialto-success`, updates tooltip/visible label to `copiedLabel`, announces politely via `aria-live="polite"`, and resets after `resetDelay` (default `2000`ms).
- **Error**: swaps to an alert circle icon tinted with `--rialto-error` when `navigator.clipboard.writeText` is unavailable/rejects or an async `value` thunk rejects, updates tooltip/visible label to `errorLabel`, calls `onError`, and announces politely before resetting.
- **Disabled**: inherits [Button](Button.md) disabled state and suppresses clipboard writes.
- **Loading / Empty**: not applicable; async `value` thunks resolve silently before switching to `copied` or `error`.

## Accessibility

- **Role and ARIA**: native `<button type="button">` via [IconButton](IconButton.md) or [Button](Button.md), with `data-status` reflecting `idle | copied | error`.
- **Keyboard**: `Enter` and `Space` trigger copy; focus remains on the button.
- **Focus management**: inherits `--rialto-shadow-focus` ring from [Button](Button.md); never steals or moves focus on copy.
- **Accessible name**: icon-only mode uses `aria-label` (or `label`, defaulting to localized `messages.copy`). Labeled mode (`children`) uses the visible text so it satisfies WCAG 2.5.3 Label in Name.
- **Non-colour cues**: idle, copied, and error states each use a distinct glyph (overlapping sheets, checkmark, alert circle) plus text announcement — never colour alone.
- **Touch target**: at least 44×44px under `(pointer: coarse)` (ADR-054).
- **Reduced motion**: icon swap and checkmark `pathLength` draw resolve via `useMotionPreset()`; under `prefers-reduced-motion: reduce`, `IconSwap` swaps immediately with zero animated transition.
- **Announcements**: a sibling `VisuallyHidden` region with `role="status"`, `aria-live="polite"`, and `aria-atomic="true"` announces `copied` or `copyFailed`, cleared when returning to `idle`.

## Consistency

Defaults to `variant="ghost"` and `size="md"`, matching [IconButton](IconButton.md). Inline SVGs use Rialto's 1.5px stroke rounded style (`fill="none"`, `stroke="currentColor"`, `strokeWidth="1.5"`, `strokeLinecap="round"`, `strokeLinejoin="round"`, `aria-hidden="true"`). Colour tints use `--rialto-success` and `--rialto-error` tokens only. Pass `children` when a visible text label is required rather than rendering a custom label beside an icon-only button.

## Do and don't

| Do                                                                                  | Don't                                                                                |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `<CopyButton value={code} label="Copy confirmation code" />`                        | Hand-rolling `IconButton` + `navigator.clipboard` with no live region or error state |
| Place inline beside a confirmation code, share URL, or inside `InputGroup`          | Adding a `CopyButton` to every cell in a dense table                                 |
| Let inline icon, tooltip, and `aria-live` feedback confirm the copy                 | Firing a redundant `Toast` on every routine single-value copy                        |
| Pass an async getter `value={() => fetchToken()}` for lazily generated/fetched text | Using `CopyButton` to duplicate a domain record (use `Button` labelled `Duplicate`)  |

## Gaps

None found.
