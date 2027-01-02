# @mattbutlerengineering/rialto

## 4.3.1

### Patch Changes

- [#15714](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15714) [`ab5d788`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ab5d78806342306f06cac1df864978379b82f8c6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dialog no longer closes when a drag that starts inside it ends on the backdrop.

- [#15702](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15702) [`2543c66`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2543c66033fd40c92f274b3cde9fd18407d0c9bc) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - On touch screens, ConfirmDialog buttons and Toast's action and close are now at least 44px. Mouse density is unchanged.

- [#15677](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15677) [`162a25d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/162a25d6be265c9da93f9889ff65b42cca15aca0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Listbox, Tree and ChatHistory: repeating a letter now steps through every item that starts with it, as Select does.

## 4.3.0

### Minor Changes

- [#15615](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15615) [`b84024f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b84024f7cf79480d6bfa2c9bf3a0fe998fa4ec05) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Removed 115 component tokens that no component read. Setting one never changed anything. `--rialto-link-color` is gone as well: links use the primary text color with an underline.

- [#15615](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15615) [`b84024f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b84024f7cf79480d6bfa2c9bf3a0fe998fa4ec05) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The smallest text is 12px, secondary text is darker, and gold is never used for words. A new `--rialto-border-subtle` token draws card outlines, dividers and gridlines, so the edges of inputs and buttons stand out. `Card` moves on hover only when it is `interactive` or has `tilt`.

- [#15619](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15619) [`f5dbaf2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f5dbaf25bf275574ed9a8230f33392c85af82f8d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Dialog` and `Drawer` take `hasUnsavedChanges`: while it is true, Escape and the backdrop ask before they close.

### Patch Changes

- [#15594](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15594) [`64de09b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/64de09b22c88e47b04427772aaedf3705e7db3c5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A dialog opened from inside a Card now covers the page. The lift a Card gets on hover used to squeeze the dialog into the card.

- [#15627](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15627) [`9599792`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9599792fb376029cc85d2e550a8449b147b3b441) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ConfirmDialog takes one answer: a second tap while it fades out does nothing.

- [#15627](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15627) [`9599792`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9599792fb376029cc85d2e550a8449b147b3b441) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Links inside a paragraph are underlined, and the Hero subtitle is 16px on phones.

- [#15594](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15594) [`64de09b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/64de09b22c88e47b04427772aaedf3705e7db3c5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Gate Button, Card, Table, and DataTable `:hover` styles behind `@media (hover: hover) and (pointer: fine)` (ADR-074) and replace literal CSS animation durations with `--rialto-duration-*` tokens (ADR-033).

- [#15597](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15597) [`de42d45`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/de42d4550bfc50eeb082897d7703aa1f3e2d9610) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - More component styles read Rialto tokens, so spacing, weight and corners follow the active vibe. The default vibe looks the same. Layout breakpoints move by one pixel to the shared widths.

- [#15631](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15631) [`95a3ea0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/95a3ea04dd3d2ed8cc6549a0a08f4bbe0e2530ae) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Select: repeating a letter now steps through every option that starts with it, like a native select.

- [#15597](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15597) [`de42d45`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/de42d4550bfc50eeb082897d7703aa1f3e2d9610) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A dialog opened from inside a tilting `Card` now covers the page instead of staying inside the card.

- [#15619](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15619) [`f5dbaf2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f5dbaf25bf275574ed9a8230f33392c85af82f8d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Toggle` is 44px tall to a finger, like `Checkbox` and `Button`.

## 4.2.10

### Patch Changes

- [#15589](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15589) [`17a3c7d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/17a3c7dc7ead5316aff573da2d07512ed1a6cfe5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Button: `isLoading` now sets `aria-disabled` instead of native `disabled`, so a focused button keeps focus. It still ignores click and keyboard activation and does not submit its form. A focused `aria-disabled` Button also shows its focus ring.

- [#15588](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15588) [`82d8f2b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/82d8f2b386a5ce3ff44731b50db1831fa64bb4e6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A menu, list or popover opened while its dialog is still opening now lines up with its trigger.

- [#15587](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15587) [`915b454`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/915b4540f4ce6b14b5d6fc57eee1576085e11b2b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NumberInput no longer keeps changing its value after two overlapping presses on its stepper buttons.

- [#15562](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15562) [`4674ca3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4674ca3503b7210c1f8995191cf48f037d13dd8a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The typed date field reads an abbreviated month that starts only one month name, such as "5 Sep" in en-GB.

- [#15577](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15577) [`8d47891`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8d47891761a15c6e920d286f1f90c8f1a1705d86) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The neon sign's plate is flat, so it no longer reads as a button, and headings share their words over their lines instead of leaving one alone.

## 4.2.9

### Patch Changes

- [#15466](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15466) [`c68a91b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c68a91b4503bec5201681e6b57c7df1d0054212d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A breadcrumb section label (a parent with no link) is muted, so only the current page looks current ([#15463](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15463)).

- [#15357](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15357) [`638407c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/638407c22835c5d87c00a77de057c4eccea82741) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: the message field takes the full width of a narrow panel, with the microphone and Send below it.

- [#15219](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15219) [`6f28acd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6f28acd0ff82a417711f8f62a5ee025b1f0f06cd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The chat panel's agent scope and history controls are now buttons with visible words in the row under the header, instead of a bare shield and clock.

- [#15219](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15219) [`6f28acd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6f28acd0ff82a417711f8f62a5ee025b1f0f06cd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Opening the docked chat panel no longer makes the page and its side navigation jump sideways and slide back.

- [#15366](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15366) [`212fc67`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/212fc67a3c81596107f8e7e7193649f1f5bea7cf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: every toolbar button is 44px tall on touch screens, so Incognito and New chat line up with History ([#15335](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15335)).

- [#15210](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15210) [`5a1e05e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5a1e05e9b37cac43bb510b7768b61a63c6c97553) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel's standalone toolbar (Incognito, New chat) no longer sits flush against the header divider; it now has space above it.

- [#15076](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15076) [`a5fbfcf`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a5fbfcfea259b123ac3c0011267ba8a7a1aa1f0c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DatePicker closes its calendar on Tab and Shift+Tab past the last or first control and moves focus on, without changing the selected date.

- [#15450](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15450) [`9c5cbb9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9c5cbb9ef059d55fe505b13813a4409557ba75a8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `DustMotes` no longer throws when a theme colour token is empty.

- [#15231](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15231) [`9b74473`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9b744739eef7a744f6e8329b7a3cd8e997226543) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Checkbox, RadioGroup, FileUpload and ImageUpload now announce their validation error text to screen readers (`role="alert"`), matching the announcement shape every other field component already uses. Previously the error text was visible but silent to assistive tech.

- [#15260](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15260) [`54a8c9e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/54a8c9e759d29637801da7e8f9409c6e78b4b121) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Pagination clamps an out-of-range page so the current page and status stay within 1 and the total.

- [#15442](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15442) [`d462c23`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d462c239e0a426a16e7f2e931aa800d605e19fc8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the "Hand off to manager" chat feature ([#15397](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15397)). A refused chat action still links to the screen that does it.

- [#15275](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15275) [`5e6b857`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5e6b85714edaeb83d6ab395a36833b0f1e6ff8c7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Keep the Collapsible trigger focus ring visible inside the clipped container, and give AvatarGroup a named group role with source order matching the visual stack.

- [#15267](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15267) [`24b4d04`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/24b4d04ce4354311f78ddb2d273ea27d9e17c0cb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TextArea auto-resize now fits existing content when the prop turns on or a controlled value changes, and turning auto-resize off restores the default height without wiping a manual resize. InputGroup documents its wrapper props so the showcase Props table lists className and the group name attributes.

- [#15111](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15111) [`3c175de`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3c175de29ff77f86a14a443e520d5375bc2b5913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DropdownMenu keeps its arrow keys after a press on a label, divider or its padding. A Tabs panel that loses its last control becomes a tab stop. Development warnings now show in the browser.

- [#15255](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15255) [`b9b1405`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b9b14057ba40369bfd2d640e82212ee43a6d9144) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Document data-shape fields such as AccordionItem, CommandItem, and NavItem in the registry and manifest so showcase Type tables list the real fields.

- [#15097](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15097) [`9e98e2b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9e98e2b8a6a5fe4f36c015d058665e6b80e57a82) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tabs panels with no focusable content are a tab stop, DropdownMenu keeps focus when a disabled item is clicked, and Tree items expose level and position in set.

- [#15372](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15372) [`dd3f774`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dd3f774a85658c96fedce873ac2003d5d3b5a322) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Steps: when the row is wider than a phone, it scrolls to show the current step's whole label, without moving the page ([#15364](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15364)).

- [#15366](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15366) [`212fc67`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/212fc67a3c81596107f8e7e7193649f1f5bea7cf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Steps: the compact size takes its number size from the type scale (11px, was 10px), so a page that raises its smallest text raises it here too ([#15335](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15335)).

- [#15119](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15119) [`4014f21`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4014f218d9d221219c8b7ea07586f72fb627a76e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart reads rates in each currency's own minor unit, so yen and dinar rates are no longer shown at the wrong size.

- [#14960](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14960) [`9757cca`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9757cca2557b2ffcdbde882264fb382214b74893) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart List view stacks guest name above status and price, and the day heading above the daily summary, when the chart is narrow.

- [#15021](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15021) [`23aac8a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/23aac8acbdda7aad10bfdd469040efb925f981ca) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TextArea points aria-describedby at the character counter, including when the value is over the limit.

- [#15034](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/15034) [`074ed08`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/074ed083a9fe20cc10835043cc431b489731c4b9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TimePicker closes its list on Tab and Shift+Tab and moves focus on, without changing the selected time.

## 4.2.8

### Patch Changes

- [#14955](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14955) [`7cd1f5b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7cd1f5b8af2537e2f98a8ce03923912a09fd9640) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - CommandPalette: ⌘K / Ctrl+K now works with Caps Lock on.

- [#14934](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14934) [`5771627`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/57716275d25d9f756e57414fd40b376e56979ad1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `GlobalNav` closes its mobile menu and dropdown when history moves within the document (`popstate`), so neither stays open over the next page.

- [#14979](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14979) [`d463cc8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d463cc870a62a11e8706f1600e52164b325f896f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `NumberInput` keeps typed and stepped values on the `step` grid when `min` has more decimal places than `step`.

## 4.2.7

### Patch Changes

- [#14883](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14883) [`b3ea0be`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b3ea0beeee1b13a40011d737654b05842b3c2c2f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Combobox: with `filter={false}`, a picked value keeps its chip or label after new results no longer include it.

- [#14908](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14908) [`81520ae`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/81520aea941688213bb92b624285f48eb6599b80) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SegmentedControl scrolls its row to the selected segment when it opens or its value changes, and keeps the indicator under it in a scrolled right-to-left row.

- [#14874](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14874) [`d2e74ba`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d2e74ba98f15808a70545a3ba87a33cf41bb03cb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TimePicker: Enter now chooses the focused time after the pointer moves or the list scrolls.

- [#14928](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14928) [`eda128f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eda128f5b5e8ce18d122d5587deef62c4875204d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tree can be tabbed into again when the selected or last focused item is inside a collapsed branch.

## 4.2.6

### Patch Changes

- [#14831](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14831) [`9c2bffe`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9c2bffe2e714a0e37860331aa3bd531148d2ab7e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Autocomplete` now starts an uncontrolled field at `defaultValue` instead of empty.

- [#14753](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14753) [`7f2d8b7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7f2d8b7034a1a9ee1cd9db9c70573c657b91b45f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Autocomplete` and `Tree` keep their keyboard support when the caller passes `onKeyDown` or `onFocus`.

- [#14782](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14782) [`b42239f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b42239f242d778fd76a8bbeb00bff7a78fb21474) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `BarChart` reads "1 200,50 $", "CA$1,200" and a true minus sign by their value, so bars in French and Canadian series have the right height.

- [#14717](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14717) [`55254e0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/55254e0688aae3d0351a6f42004006dcad6433f7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Opening `DateRangePicker` now focuses the selected start day (or today) instead of the previous-month button.

- [#14791](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14791) [`40f490c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/40f490c764f5b0c9e37769a799eb592473430e21) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NumberInput reads a typed comma as the decimal separator in comma-decimal locales, so "12,5" is 12.5 and no longer 125.

- [#14809](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14809) [`3fd5892`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3fd589271282faf2f34668b65239056c4f8c447f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PinInput moves to the next cell when you type the character a cell already holds, so re-entering a code no longer shifts it.

- [#14773](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14773) [`6c56046`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6c5604690217d71da89206a0be0d291fac7905e6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Search boxes (CommandPalette, Autocomplete, Combobox, ChatHistory) ignore accents, and an editable DatePicker reads "20 de junio", "1º de junio", "1er juillet" and month names typed without accents.

- [#14782](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14782) [`b42239f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b42239f242d778fd76a8bbeb00bff7a78fb21474) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Table` and `DataTable` sort numbers, amounts and clock times written as text by their value, and `DataTable` keeps blank cells last when descending.

- [#14782](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14782) [`b42239f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b42239f242d778fd76a8bbeb00bff7a78fb21474) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Select: typing more letters keeps the current option while it still matches, so "10" stays on "10:00". Select, Listbox, Tree and ChatHistory ignore accents when you type to jump.

## 4.2.5

### Patch Changes

- [#14677](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14677) [`a61a517`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a61a517e1500fe36ecf00820ca964f5bac58130b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DataTable: "Select all rows" now changes only the rows shown, so a paged or filtered table keeps the selection on its other rows.

- [#14624](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14624) [`e255c10`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e255c1056ec7afc4af84b1bede46fd575f9cfcfb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PinInput: deleting a digit no longer pulls the later digits into its cell, so correcting one digit keeps the rest.

## 4.2.4

### Patch Changes

- [#14558](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14558) [`ef90671`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ef90671ecdfa680c969c73afb40ced5cc774cd8e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `NumberInput` steppers and the `Slider` track now act on the primary pointer button only, so a right or middle click no longer changes the value.

- [#14520](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14520) [`c947aa5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c947aa5d54cd763989ad4d5276e95a32b4ee1bb5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A `required` `FileUpload` or `ImageUpload` no longer blocks native form submission once it holds a file.

- [#14547](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14547) [`5f4788d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5f4788ddf4c0656f45c5200e552a16fc79535e18) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TagsInput splices a pasted list into the draft at the caret or selection instead of appending it to the end.

- [#14581](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14581) [`32d6950`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/32d6950f163c901534ef752cd7ae259d5d75d0eb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A `required` `TagsInput` no longer blocks native form submission once it holds a tag.

## 4.2.3

### Patch Changes

- [#14377](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14377) [`a070f97`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a070f979485e1525beba46b30cca70b9c80cef11) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NumberInput commits the typed value when Enter is pressed, so a form no longer submits the old one.

## 4.2.2

### Patch Changes

- [#14151](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14151) [`88dab2f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/88dab2f3347fc8486494a80cdfb8c3f5c6769fc9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` no longer pulls a reader back to the newest message when they scroll up by touch, keyboard or scrollbar and the next reply chunk renders before the browser reports the scroll.

- [#14135](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14135) [`5b47fd5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5b47fd5d3e7129c5941cac966315c1e51900f2c9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel keeps following the newest reply when its log shrinks and grows again before the browser reports the scroll.

## 4.2.1

### Patch Changes

- [#14084](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14084) [`4255826`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42558265b27e55a7f7b095f48966dc9bbe5a4d23) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Table` column titles now align with their values instead of centring over them.

## 4.2.0

### Minor Changes

- [#14009](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/14009) [`2a38519`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2a38519783ce90d34758af5494e30163e7f7944d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Rialto now accepts `framer-motion` 15 as a peer (`^12 || ^13 || ^14 || ^15`). On 15 the `motion` component is about 4 kB brotli larger, exiting `AnimatePresence` children are `inert`, and a mount `opacity: 0` renders as `0.001`, so do not test for an exact `"0"`.

## 4.1.3

### Patch Changes

- [#13767](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13767) [`93f89a9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/93f89a91841b4d9cd7cf96432707b7b24241d242) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix keyboard and accessibility edge cases in Select, CommandPalette, Combobox, TiltCard, DropdownMenu, ChatPanel speech input, LoyaltyCard, and AnimatedNumber.

## 4.1.2

### Patch Changes

- [#13809](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13809) [`27a76d8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/27a76d870f63304d07b43c5454a5f1434b1a36e1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Update default ChatPanel welcome copy so it avoids mentioning starters when none are visible and add `chatWelcomeDescriptionWithStarters` for empty chats with suggestions.

- [#13746](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13746) [`8a20f7f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8a20f7feec7f86da5159f3e1d74485f02232e3fd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add non-modal `mode="docked"` sidecar support (with automatic `< 1024px` modal fallback and `complementary` landmark) and optional `onExpand` header control to `Drawer` and `ChatPanel`, add `onAgentStateChange` background presence reporting and `draftSeed` prefill support to `ChatPanel`, and add a floating "New reply" / "Waiting for approval" jump-to-latest pill above the composer when scrolled up.

- [#13807](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13807) [`37e27fc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/37e27fc86bd71ded8665620a762771ed88ed9c5c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `inline` prop on `HoverCard` (rendering `<span>` phrasing elements) and pass it from `SourceChip` so inline citations inside `<p>` emit no invalid HTML nesting warnings.

- [#13822](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13822) [`d09e2d3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d09e2d3ec12823e80c430884b792409991b35a3e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SourceChip's hover preview no longer renders `div`/`p`/`dl` inside the inline HoverCard panel. A SourceChip used inline in a `<p>` (chat citations) could hit invalid HTML nesting on hover; the preview now uses `span`s throughout, matching the layout via the existing CSS classes.

## 4.1.1

### Patch Changes

- [#13728](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13728) [`ec3d075`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ec3d075c4aeb55d08bd403c01cef233b2cd7c582) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add toggleable `ChatHistory` header integration, `agentScope` header popover slot, `ProposalCard` blast-radius `impact` callout (using `--rialto-warning`), inline editable `PlanPreview` step toggles, mid-flight `steer` support in `useChatStream`/`ChatPanel`, and actionable `describeDenial` recovery actions.

- [#13678](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13678) [`dfb7032`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dfb703285bd5a748b3e174ac53e647940d166765) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add structured `HoverCard` previews and `onHighlightRecord` callbacks to `SourceChip`, `MessageMarkdown`, `ResourceCard`, `ProposalCard`, and `ChatPanel`; add shape-matched `toolSkeleton` loading placeholders on `ChatPanel`; expose live `interimTranscript` from `useSpeechInput` with a reduced-motion-safe active listening cue and coarse-pointer 48px target floor; and add the `voiceInterimLabel` message across all locales.

## 4.1.0

### Minor Changes

- [#13446](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13446) [`03c771d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/03c771d4c5896965d2bcb35a4cdba46698445768) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add 3D interactive `TiltCard`, `PaymentCard`, and venue-themed `LoyaltyCard` components with ISO/IEC 7810 ID-1 (`1.586:1`) aspect ratio, spring tilt via `useMotionPreset()`, specular glare gated to fine-pointer hover, accessible 180° flip choreography, full reduced-motion and `forced-colors` support, Rialto i18n dictionary entries (`en-US`, `en-GB`, `es-MX`, `fr-CA`), Storybook stories, unit/axe tests, and `@mbe/rialto-catalog` metadata.

### Patch Changes

- [#13662](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13662) [`2d91463`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2d91463a8f6a796157a1b83edf948680264f846e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Upgrade `ChatPanel`, `AgentActivity`, `PlanPreview`, and `ContextChip` with `AgentMark` presence states, live header status slots, welcome empty state, luminous shimmer sweeps, vertical progress rails, smooth collapse, and inline Send/Stop icons.

- [#13644](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13644) [`d9d15a0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d9d15a0362ebfd07fc347a72a562d74e51685092) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Drawer` header slots (`icon`, `headerStatus`, `active` luminous hairline), the `AgentMark` presence primitive, semantic `agent`/`sparkles`/`stop`/`arrow-up` icon concepts, and localized `agentState` strings across `en-US`, `en-GB`, `es-MX`, and `fr-CA`.

- [#13476](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13476) [`9e37c5e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9e37c5e9b1bf7643c74adca8815eb9f6c537bec4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Proposal number fields accept optional `min`, `max`, and `step`, forwarded to NumberInput so Decrease stops at the minimum and Confirm cannot apply an out-of-range value.

- [#13670](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13670) [`4c57c52`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4c57c52e24519777d157789285c83ce9e11b733c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `CopyButton` component (composing `IconButton`/`Button`, `IconSwap`, `Tooltip`, and `VisuallyHidden` with localized `en-US`, `en-GB`, `es-MX`, and `fr-CA` copy/copied/error strings, `useMotionPreset()`-gated checkmark draw, polite `aria-live` announcements, and graceful clipboard error handling) plus usage guidance docs.

- [#13543](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13543) [`d47b476`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d47b47611b0a3d2dd1fb300bc2f6e2cab12e6b09) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Treat non-finite Meter values as indeterminate and guard non-finite min/max bounds

- [#13520](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13520) [`0bb3c94`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0bb3c94c5ecb7bf583b1b7842b66b37cf7a2b30f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Announce clamped or snapped NumberInput values on blur via a polite live region

- [#13602](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13602) [`71f04c2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/71f04c2412b5b2dde1f1882671c602d09d0c6ae5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Support multi-character `one-time-code` autofill in `PinInput` (removing `maxLength={1}` and spreading valid characters across cells), ignore invalid-only pastes and events while `disabled`, and normalize non-positive `length` values.

- [#13586](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13586) [`6c1b5d4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6c1b5d482eeb87303691a90cf2aa8617acb00436) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Guard `Slider` against degenerate `min`/`max` ranges, out-of-range or non-finite values, non-positive steps, and step quantization overshoot; clear dragging state on `pointercancel` and `lostpointercapture`; and ignore keyboard events when `disabled`.

- [#13509](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13509) [`42b4c45`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42b4c459eceab0098ecf1f42f0582621fbc13cef) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add opt-in `announce` polite live-region prop to `Stat`.

- [#13552](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13552) [`2bfa712`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2bfa7126ac803faca03c49ae8a2bc79febbbbf24) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Mark the concealed face of `TiltCard` as `inert` alongside `aria-hidden="true"` so controls on the facing-away side cannot receive focus or pointer interaction.

- [#13568](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13568) [`4f64276`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4f64276cf4ec88ff21e70f68cfa98be999795aaa) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Default `error` toasts to 8000 ms (keeping 4000 ms for other variants and preserving explicit `duration` overrides), fall back to the default on negative or non-finite durations, and mark decorative toast SVG icons `aria-hidden="true"`.

- [#13493](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13493) [`ba3aeff`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ba3aeff7408ccc94232050ccfa514340a4eafda8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Keep uncontrolled `Select` selections: omitting `value` now stores the pick internally (optional `defaultValue`), matching Combobox and the form examples.

- [#13465](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13465) [`c7a13a0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c7a13a03b43c13b570e16d007287ffad9b871bc7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Speak singular arrival and departure counts in TapeChart day-header accessible names (`1 arrival`, `1 departure`).

## 4.0.1

### Patch Changes

- [#13439](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13439) [`90d1488`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/90d1488219f01587c6d41b4966a084213e052522) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `@media (pointer: coarse)` 44px touch-target floors (WCAG 2.5.8 / ADR-054) to `Calendar`, `DateRange`, and `TimePicker` without changing desktop density or overflowing narrow cards.

- [#13455](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13455) [`671f500`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/671f5002786beba5673f327d68e8e7eaea6ce574) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `@media (pointer: coarse)` 44px touch-target floors (WCAG 2.5.8 / ADR-054) to `Dialog`, `DropdownMenu`, `ContextMenu`, `Tabs`, `Tree`, and `CommandPalette` without changing desktop density.

- [#13492](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13492) [`18c5eac`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/18c5eac296902e0c7d1b1721bd44b4813c1b5add) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `showOptional` prop parity to `PinInput` via `useField`.

- [#13497](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13497) [`f939628`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f939628abd8cf00eba9a7e979faa99e601b58ba1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add opt-in `announce` polite live-region prop and non-finite `value` guard to `Progress`.

- [#13483](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13483) [`a92a564`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a92a5648646ca5a4eae0fbeb1bdcc2b64fcd4f41) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `id`, `name`, `hint`, `error`, `required`, and `showOptional` Form field parity to `Slider` via `useField`.

- [#13488](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13488) [`734c123`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/734c123a54f62d6eae2096832fa422ac23534134) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `hint`, `error`, `aria-invalid` styling, and `aria-describedby` support to `Toggle` via `useField`.

- [#13464](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13464) [`ccbcc1b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ccbcc1b37a5e85ef46dee9ee649932b5ad6d4db7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Mirror `Slider` pointer dragging and `ArrowLeft`/`ArrowRight` stepping in RTL layouts, and guard against zero-width tracks during pointer drags.

- [#13458](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13458) [`8239715`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/82397155aa583126b3e28ad1247fc697260d0cfd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Sync visual track `data-checked`, sliding knob position, and `aria-checked` in uncontrolled `Toggle`, and chain native `onChange` alongside `onCheckedChange`.

## 4.0.0

### Major Changes

- [#13149](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13149) [`2698c4a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2698c4a6f2b7e524f9bbbb703932ee744508b7d3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `MasterOverride` and `OverridePanel` components, the `@mattbutlerengineering/rialto/MasterOverride` subpath export, and its `RialtoMessages` keys.

### Patch Changes

- [#13313](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13313) [`ba59379`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ba593796bca06d9e13580a130327bbd85b373844) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional controlled `openIds` and `onOpenChange` props to `Accordion` so parents can programmatically expand or collapse sections.

- [#13206](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13206) [`4e2df65`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4e2df6556a276198e158f2b8038a82a0cea1bc79) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Skip disabled triggers (`disabled` or `aria-disabled="true"`) during `Accordion` keyboard navigation (`ArrowDown`, `ArrowUp`, `Home`, `End`), including wrapping and starting from a Tab-focused disabled trigger.

- [#13199](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13199) [`96ac4a1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/96ac4a1ad18c8e6477d574b34e5d235426325b53) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Use `overflow: clip` on `AnimatedNumber` digit slots so inline-block clipping preserves text baseline alignment and prevents vertical layout shift when numeric stats replace placeholder text.

- [#13393](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13393) [`a4a3adb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a4a3adb5d182bb99660b11eae6f52b15d18b1903) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `disabledReason` prop to `Autocomplete` with `DisabledTooltip` and lock indicator, matching `Input`, `Select`, and `Combobox`.

- [#13319](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13319) [`8a43001`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8a430017b79aa203d28001569967dde47c890953) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Announce matching suggestion counts from `Autocomplete` via a polite `role="status"` live region using localized `messages.resultsAvailable`.

- [#13335](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13335) [`65cbc2e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/65cbc2e63748d33adfe29e9a9cb9a482b80142ff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Expose full-name native `title` tooltip on `Avatar` by default when `name` is provided, with optional `title` prop to override or suppress (`""`).

- [#13300](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13300) [`a7c0710`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a7c0710d81ab78a30a636cd71b5738c71d068a7e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Expose `role="img"` with `aria-label` on labeled `Avatar` initials and fallback icon elements (relying on native `<img alt>` when an image loads) instead of putting `aria-label` on the roleless outer `<div>` wrapper.

- [#13381](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13381) [`1562500`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1562500a113168bb47e173436dab60f364a0fd07) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add 44px `@media (pointer: coarse)` WCAG 2.5.8 touch-target floors (ADR-054) to `Slider`, `Toggle`, `Autocomplete`, `TagsInput`, and `FileUpload` without altering desktop density.

- [#13432](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13432) [`68f1e3a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/68f1e3ab26d90150e29e3c9949db67a470ffda89) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `@media (pointer: coarse)` 44px touch-target floors (WCAG 2.5.8 / ADR-054) to `Pagination`, `NumberInput`, `PinInput`, and `Listbox` without changing desktop density.

- [#13385](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13385) [`b40c6b0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b40c6b02b1eab63e31f7b3dd8c5d9cdbf87428dd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `disabledReason` prop to `Combobox` with `DisabledTooltip` and lock indicator, matching `Input` and `Select`.

- [#13371](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13371) [`c15169f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c15169fd0e1ebc29cef22d4681824e359d316b08) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add 44px `@media (pointer: coarse)` touch-target floor on `Combobox` control and options, and support `aria-label` (with `placeholder` fallback for the listbox popup) when no visible `label` is rendered.

- [#13315](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13315) [`2e71706`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2e71706e2c7cebdcf6efbe34ccaf43d9da9eb09a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Support an optional stable `id` field on `DataListItem` so reordered rows preserve DOM identity and state in `value` children.

- [#13418](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13418) [`46f45bd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/46f45bda19467197082bcd0ccf41c61f4eefb57a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `disabled`, `disabledReason`, `required`, and `showOptional` props to `DatePicker` for form-field parity with `Input`.

- [#13308](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13308) [`63bbbbc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/63bbbbc270373073d3660dffc3874e2219728b7a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Expose `Divider`'s `label` as the separator's accessible name via `aria-labelledby` when provided.

- [#13293](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13293) [`7d55334`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7d55334420c41da94ac6c54fffa2ff91ba07f3dd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Move keyboard focus programmatically to the `ErrorBoundary` default fallback container (`tabIndex={-1}`) on render error so keyboard and screen-reader users remain anchored on the recovery UI and can Tab directly to the refresh button.

- [#13350](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13350) [`378d932`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/378d93213376fda9ab6099bb11467ec8291c924c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `onReset` prop to `ErrorBoundary` so callers can reset error state in place with a localized "Try again" button instead of forcing a full-page reload.

- [#13407](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13407) [`f5a4e71`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f5a4e71a369010f252803c7eda205f0a732d8922) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `disabledReason`, `required`, and `showOptional` props to `FileUpload` for form-field parity with `Input`, `Combobox`, and `TagsInput`.

- [#13149](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13149) [`2698c4a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2698c4a6f2b7e524f9bbbb703932ee744508b7d3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix `InputGroup` styling under the joined-control surface contract (ADR-073): strip interior radii on wrapped `Input`/`Select` surfaces, stretch joined controls to a single shared height, suppress resting drop shadows across the seam, neutralize active-press offset on joined buttons, give joined ghost buttons a border, and layer error/hover/focus borders in order. Bumps the `Button (subpath)` `size-limit` from `900 B` to `920 B` (`916 B` measured with `data-rialto-group-control`).

- [#13162](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13162) [`4212924`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/421292414ad23a0bea0b441742fd108e7dfbc6f0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add an opt-in `preserveMovedFocus` option to `useReturnFocus` (enabled in `Popover`) so closing a popover or date picker does not steal focus back to the trigger when focus has already moved to another control before the restore frame runs.

- [#13306](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13306) [`962ae97`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/962ae972c402f3ffb895f63733a493dff1a3af94) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Render rich `Footer` column titles as semantic headings (`h2` by default; configurable via `columnHeadingLevel`) and widen `copyright` to accept `ReactNode` content such as inline legal links.

- [#13426](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13426) [`f840725`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f840725d035c6a48354c9ec5dba37d715f1b1d3c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `disabledReason` (with `DisabledTooltip` and lock icon), `required`, and `showOptional` props to `ImageUpload`, and keep the `Replace` button visible with a 44×44px touch target on coarse pointers.

- [#13298](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13298) [`b29446c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b29446c3b92b781bd63aced1ca8e23e4d699b1e3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add an accessible name (`search.label`, falling back to `search.placeholder` or the localized search label) to the `Navbar` search input, and add optional `current?: boolean` on `NavbarLink` to set `aria-current="page"` and active styling.

- [#13317](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13317) [`0b2a217`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0b2a2175f5ab2db645e3729904d588ba0903074e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Expose `role="spinbutton"`, `aria-valuenow`, `aria-valuemin`, and `aria-valuemax` on `NumberInput` while preserving `type="text"` editing semantics for leading signs and zeros.

- [#13302](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13302) [`a626a0d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a626a0dc9a24785f1cb4a990da70fb2977134da2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Keep `PageHeader` actions accessible on narrow screens by wrapping them below the title instead of hiding them, and add an optional `headingLevel` prop (default `1`).

- [#13259](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13259) [`33a4003`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/33a40033015b4df1378d2e85f9e0ae59c831b23e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Wire `Popover` dialog `aria-labelledby` to the visible title element when `title` is provided, keeping the localized `aria-label` fallback when omitted.

- [#13389](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13389) [`ed718f9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ed718f9b7471e4d7cd038434af8432508e518cf2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the unused `src/motion/index.ts` barrel file (the `./motion` subpath export continues to resolve to `dist/lib/motion.js`).

- [#13053](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13053) [`9bb64f8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9bb64f84122437ffef1ed6acb3c184a65f8194e4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `HospitalityScene`, five low-fidelity animated hospitality vignettes (`door`, `chair`, `candle`, `pour`, `cloche`) with compositor-only token-timed keyframes, automatic offscreen pausing, a `paused` prop (WCAG 2.2.2), play-once support, and static reduced-motion poses.

- [#13011](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13011) [`9f2154b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9f2154be3ad2fb5509ab88f00612bcfc502ec729) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Optimize `useFocusTrap`, `Button`, `Checkbox`, `Radio`, `Select`, `Dialog`, `Drawer`, `Alert`, `Toggle`, and `Tooltip` by memoizing ancestor visibility checks, short-circuiting initial focus discovery, and rendering plain elements when `prefers-reduced-motion` is active on mount.

- [#13172](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13172) [`4a0a7fe`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4a0a7fe2b9503eee552030e527f25d8fed22c250) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add an opt-in `wrap` prop on `SegmentedControl` so a narrow column can stack segments instead of scrolling. The onboarding example uses it so Property type stays inside the card at 320px.

- [#13344](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13344) [`83de997`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/83de9975750aea42197e17baffc6e719b0d7086b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add native `title` tooltips to collapsed `Sidebar` icon-rail items and `aria-expanded` state to the collapse toggle button.

- [#13288](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13288) [`2b728e1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2b728e1e905a69d46ab65c8f6dad5620e7f00c3a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Give each `Spinner` instance a unique SVG `<linearGradient>` ID via `useId()` and bind the trace path's `stroke` attribute to it, avoiding duplicate DOM IDs when multiple spinners mount concurrently.

- [#13356](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13356) [`ab01ab7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ab01ab7e012e9f6a13a12d10a91c6218c69b7fef) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add a 44px `@media (pointer: coarse)` touch-target floor on clickable `Steps` buttons and an opt-in `announce` prop for polite live-region announcements on `currentStep` changes.

- [#13272](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13272) [`320d33b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/320d33bd8b22a5b13bf25351d3c3e3d742182c6f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `caption`, `captionHidden`, `aria-label`, and `aria-labelledby` props to `Table` so tables can expose a native `<caption>` or accessible name directly.

- [#13311](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13311) [`b051770`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b05177048d213fcac5f3cd548dec2ace174431f4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add an optional controlled `value` prop to `Tabs` so parents can update the active tab programmatically alongside `onTabChange`.

- [#13363](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13363) [`3a1926b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3a1926b1f50016204170d613d7cae01edc5a8d80) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `removeLabel` prop to `Tag` for custom dismiss button accessible names, and fall back to `title` or localized dismiss text instead of `String(children)` when a non-string child is passed.

- [#13399](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13399) [`808d705`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/808d705838d23712a18097c9e04a25127fb4cdd9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `disabledReason`, `required`, and `showOptional` props to `TagsInput` for form-field parity with `Input` and `Combobox`.

- [#13304](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13304) [`31e11ed`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/31e11edc5b5045f5ca6578c6c8a981b9644b5f65) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Announce localized `Timeline` event statuses (`completed`, `active`, `upcoming`, `error`) to assistive tech via visually hidden text, mark the decorative node `aria-hidden`, and accept an optional `id` on `TimelineEvent` for stable React list keys.

- [#13224](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13224) [`42ddb6d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42ddb6deca98e0e2e0e5060053f3186a9e448847) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Pause `Toast` auto-dismiss timer and countdown bar on pointer hover and while keyboard focus is inside a toast, resuming the remaining duration when both leave (WCAG 2.2.1). Also fixes the RTL countdown bar `transform-origin` selector.

- [#13251](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13251) [`d209ae8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d209ae86cefb4c98ea01268f97172ec69cf912c4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Preserve native caret navigation (`Home`/`End`, selection collapsing, and non-edge arrow keys) inside text inputs, textareas, and contenteditable controls within `Toolbar`, moving roving focus only when an arrow key is pressed at a collapsed start or end edge.

## 3.10.1

### Patch Changes

- [#13002](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/13002) [`506da70`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/506da70ff7fd6782f462571f9489a0159670d2e7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Render plain static dot elements instead of Framer Motion `motion.div` nodes in `FlipDot` when `prefers-reduced-motion` is active, avoiding per-dot animation overhead on large boards.

- [#12982](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12982) [`3d96ab3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3d96ab3ecce3991e51b714e5d36227b6fcf87e76) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Cache `Intl.DateTimeFormat` instances in Calendar, DatePicker, and TimePicker date/time helpers to avoid repeated formatter construction.

## 3.10.0

### Minor Changes

- [#12956](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12956) [`38cf0ce`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/38cf0ce2b33f64c146c44b61e04f9555df0005ac) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `alwaysShow` to `CommandPalette` `CommandItem` so parsed quick commands stay visible at top rank, and send the synced `remoteId` as `conversationId` from `useChatStream` so server-side recent entities resolve across turns ([#12945](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12945)).

## 3.9.1

### Patch Changes

- [#12891](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12891) [`0e11076`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0e11076efd1fc3c97042903c9b7fccb6d62af5c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Breadcrumb renders a parent item with neither `href` nor `onClick` as a plain label instead of a focusable button that does nothing.

- [#12902](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12902) [`352be41`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/352be41794f9d0d58e86ee8fcf6553af708e214d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add incognito mode controls and `memory_updated` signal pill to `ChatPanel` ([#12055](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12055)).

- [#12906](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12906) [`414a269`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/414a26912d3be0ef87fd383a3bf3ce56923f9359) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Pass locale to Web Speech API voice input, add focus-visible ring on voice button, and extend `HandoffCard` with optional teammate recipient picker, shift note, and pending actions ([#12606](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12606), [#12856](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12856), [#12857](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12857)).

- [#12909](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12909) [`baabe46`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/baabe46bd9011b53533da186931d44431515242a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav pins its canonical cross-app header typography, font weights, spacing, and corner radii so page-level Rialto vibes cannot shift the site header across apps.

## 3.9.0

### Minor Changes

- [#12767](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12767) [`c14ada3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c14ada3b6fac213a9476f9e9d438c0c782977378) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel collapses a very long reply behind "Show more", shows only the first 10 items of a long list with a count and an expand control, and wraps long unbroken tokens ([#12756](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12756)).

- [#12625](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12625) [`2ffba8b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2ffba8b8613764a8fc5c5d0bf2c74d4c23706616) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChoiceCard can mark one option as recommended: it is listed first with a Recommended tag and a one-line reason.

### Patch Changes

- [#12648](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12648) [`e810fb2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e810fb26a98c92c1c1a559d4e89a7ecf951a17b9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A `navigation` stream event can carry a `form` (id and string field values). It reaches `onNavigate` as `target.form`; the host opens the form and applies the values.

## 3.8.0

### Minor Changes

- [#12569](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12569) [`832d182`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/832d182aafd80506aab94aa437a14dcc5002ad1e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `FeedbackButton` takes an `icon`, for a control line glyph next to the label ([#12558](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12558)).

- [#12626](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12626) [`e58cf60`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e58cf60e2dc2eaeb57e880163eb25363dd10d9ff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add opt-in resizing to the standard end-side Drawer and ChatPanel, with pointer and keyboard controls and a saved browser preference.

### Patch Changes

- [#12632](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12632) [`73bc288`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/73bc2883a6c95bb8b7d544feae68c3c69017f868) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel shows a button when the agent offers to open a page (the `navigation` stream event). The host handles the tap through the new `onNavigate` prop; the panel never navigates by itself.

- [#12629](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12629) [`e6d8af1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e6d8af1e6aec3b7476b281a70d1f07d13b7ee195) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Combobox and Autocomplete lists flip above the field when there is no room below, stay within the viewport, and follow scroll. This includes multi-select fields whose chips make the control taller, and fields that are not inside a dialog.

- [#12611](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12611) [`225f957`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/225f95703a57f6451ed2f4aa0e3c71158c9a1847) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - MasterOverride: split-flap labels too long to read in the bezel now use the fade label.

- [#12565](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12565) [`7cf6cd2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7cf6cd2be3e519ffc046df2a6272a3d78910ba8d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - MasterOverride: the safety cover is now a solid hinged lid with an underside and a shadow that moves as it lifts, the control under it is a push button, and the hold-progress ring is fully visible at every size. The split-flap label now fits inside the bezel.

- [#12662](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12662) [`00a52f7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/00a52f7c4cc32172784ed00e903bfc1a85e7808d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ToastProvider` now memoizes its context value, so a re-render elsewhere in the app no longer reconstructs a new `{ toast, dismiss }` object and re-renders every `useToast()` consumer.

## 3.7.0

### Minor Changes

- [#12369](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12369) [`8d1478b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8d1478b25e084675da3bf7eb5639e1663859a4dc) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel gains an opt-in `voiceInput` prop ([#12052](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12052)): a microphone button in the composer for dictation. It appears only where the browser can listen, uses a 44px target, has no motion of its own, and is operable from the keyboard. What is heard lands in the composer for staff to review; nothing is sent. Adds `voiceStart`, `voiceStop`, `voiceListening`, `voiceBlocked` and `voiceFailed` messages (en-US, es-MX, fr-CA).

### Patch Changes

- [#12430](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12430) [`eef52f9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eef52f9b17a09a75e88c3f41872939da269508bc) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Long tags wrap inside the field, with the full value on the chip. Choosing a file that is already listed (same name, size and modified time) is rejected and announced. A failed form submit moves focus to the first invalid field.

## 3.6.2

### Patch Changes

- [#12285](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12285) [`9f83ab2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9f83ab2052a2ad8388254ffd6dfb4f324522c3a6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fixed floating-promise lint violations in FlipDot's sound hook and useScrollReveal by marking the already fire-and-forget AudioContext and animation-control calls with `void` ([#12255](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12255)). No behavior change.

- [#12356](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12356) [`3dab0d8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3dab0d876ca59d48491255dc803a46f039a88d1c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Added a handoff to ChatPanel ([#12053](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12053)): with `onHandoff` and `handoffDraft`, staff can hand a conversation to a manager. A confirm step shows the reason, summary and suggested next step first; once sent, the composer stops and the panel shows who it waits for. A failed handoff keeps the composer on and shows an error. New `HandoffCard` export, with en-US, es-MX and fr-CA strings.

- [#12368](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12368) [`d7ab7b4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d7ab7b4eeba1444052a4738ad82c7ccdfb66107c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fixed `ChatPanel`: starting a new chat after a teammate handoff ([#12053](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12053)) left the composer disabled and the handoff card showing forever, with no way back short of a page reload. `handleNewChat` now also clears `handoffPhase`.

- [#12340](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12340) [`1147da7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1147da70f52a6053aef40bfab31e0f276e74e1a8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel takes an optional `remote` adapter that keeps the conversation in a stored copy: a reload or another device shows the same chat, a pending proposal resumes pending, an unconfirmed write resumes as unconfirmed and is never sent again, and earlier messages load on request ([#12063](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12063)). Adds the `earlierMessages` message key, so the es-MX locale budget rises from 3.41 kB to 3.43 kB and the fr-CA budget from 3.63 kB to 3.64 kB.

## 3.6.1

### Patch Changes

- [#12201](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12201) [`669eab2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/669eab222745f3ba55a0809d4dc580224ba9cd7d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useReplyAnnouncement` (ChatPanel) and `Combobox`'s controlled-value sync no longer derive state inside a `useEffect`; both now update during render, so a value change lands in the same commit instead of a render behind it. No prop or behavior change for consumers.

- [#12224](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12224) [`da19194`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/da191947ff578d62033012ef9e200aed26f269e1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ThemeToggle` now uses the borderless ghost `IconButton` variant, so it matches the menu icon in every app instead of showing a bordered, accent-coloured box ([#12040](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12040)).

## 3.6.0

### Minor Changes

- [#11975](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11975) [`e4641fc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e4641fcb548547bff2a24eca2807a53adc52c942) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Closes accessibility and consistency gaps found while documenting components ([#11945](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11945)): Button can announce its loading label in a live region (`announce`); IconButton can show a tooltip; Checkbox gets an error-text slot and a coarse-pointer touch floor, matched on Select and Tag; ConfirmDialog gets a pending state; an error Alert can no longer be dismissible; Banner gets a success variant and warns in dev when more than one is mounted; a bare Skeleton warns in dev when not wrapped in a SkeletonGroup; Badge can announce changes via a live region (`announce`).

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `AgentActivity` (step rows with human verbs that fold when done) and `PlanPreview` (the steps of a multi-step action, with Proceed, Edit and Cancel and live progress). `ChatPanel` shows tool steps through `AgentActivity` and handles a new `plan` stream event ([#12015](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12015), [#12016](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12016)).

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - New `AgentLabel`: a keyboard-reachable "AI" badge that opens a popover saying what the agent did, which data it used and to verify the results ([#12019](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12019)).

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add PromptStarters, FollowUpChips and ChoiceCard for the chat. ChatPanel `suggestions` also accepts a `Starter` object, shows the stream's `suggestions` event as follow-up chips under the latest reply, and asks the stream's `question` event as a ChoiceCard ([#12012](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12012), [#12013](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12013), [#12014](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12014)).

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - New `ContextChip`, and `ChatPanel` props `contextLabel`, `screenContext` and `onContextRemove`: the composer names the open record and staff can stop sharing it with the agent ([#12021](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12021)). Without them, requests are unchanged.

- [#12000](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12000) [`4489861`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4489861fddabd1cf96cb3d6ceaad5a2fe5110cd4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - EmptyState gets an opt-in `announce` prop that adds a polite live region, for a filter that empties a list ([#11945](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11945)). Silent by default.

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ProposalCard shows before and after for a field whose `FieldDescriptor.previous` differs, with a per-field Revert ([#12017](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12017)). New `SourceChip` numbered citation, and `ChatMessage.sources` with `[^1]` tokens in assistant replies that open the venue record behind a claim ([#12018](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12018)).

- [#12096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12096) [`cdb9376`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cdb9376583c6280e0fae791f625e4e8e6c9de913) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - New `UndoToast`, and `ChatPanel` prop `onUndo` plus an optional `undoableUntil` on a save report: "Agent saved X" with Undo and a stated window, only when the host can undo and the server says the write is undoable ([#12020](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12020)). Without them, nothing changes.

### Patch Changes

- [#12011](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12011) [`704f473`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/704f47308e61f947314271ec83e43859bb6eef69) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel no longer announces streamed text chunk by chunk. The message list is a labelled `group` instead of a live `log`, and one status region says "Generating reply" (or the running tool step) while the agent works and "Reply ready" once. Each message is an `article` named "You said" or "Agent said". Hosts that looked the list up by `role="log"` must use `role="group"` with the name "Chat" ([#11999](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11999)).

- [#12116](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12116) [`facf8db`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/facf8db16303a7502d423660067785b6beb41559) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add ChatHistory, a searchable list of past chat threads with resume, New chat, an inline delete confirm and loading, empty and error states. Props-driven and presentational; keyboard is one tab stop with arrows, Home/End, typeahead, Enter and Delete, with the Delete key described to screen readers once on the list ([#12051](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12051)). The es-MX and fr-CA locale size budgets rise (3.25 to 3.41 kB, 3.45 to 3.63 kB) for the 15 new message keys, the measured minimum: 3.41 and 3.62 kB brotlied.

## 3.5.4

### Patch Changes

- [#11889](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11889) [`ef01c9d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ef01c9d81275b0786cf66966e791d655398d4af3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Hero's eyebrow no longer fades in from opacity 0, so a stalled animation clock cannot leave it pale and illegible ([#11875](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11875)).

- [#11949](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11949) [`eb7a260`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eb7a260ad832c6302a8e8eb5942cc7e17502e9cf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - IconButton hides its icon from assistive technology so only the aria-label is announced ([#11945](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11945)).

- [#11948](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11948) [`4828b2f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4828b2f1fca79f47e8471d856ae75876a0e8218c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - New `Wizard` and `useWizard` for multi-step forms with conditional and dependent steps ([#11920](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11920)).

- [#11937](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11937) [`1e4200f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1e4200f2985d7b1db76d0bcdff3d348db5444920) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Touch devices get a 44px floor on every Button and Input size (ADR-054).

## 3.5.3

### Patch Changes

- [#11601](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11601) [`211eac3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/211eac38d1d0c52b2cc8549c2350b4e9afb2605e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Calendar previous and next month controls, and keyboard month changes, stay inside `min` and `max` even when `isDateDisabled` decides which days are disabled. An empty calendar whose `max` is in the past now opens on that month, with or without a predicate.

- [#11535](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11535) [`2dde260`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2dde2602baa06a51110de88857aaf8b0482dc1e8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A chat card says it will not send an action again, and turns Confirm off, after an unsure or partial save ([#11510](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11510)).

- [#11722](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11722) [`0b0d496`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0b0d4968de745c78a45d47abe4c0f097e836eab1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel takes `onFeedback`: each settled reply that has a trace id gets a thumbs up and down, with an optional comment on thumbs down.

- [#11660](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11660) [`ecbe207`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ecbe2071c75294d5a6254a1dc2975b67677dd315) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel keeps the server's trace id on each reply it streamed (`ChatMessage.traceId`), from a `trace` line, and never sends it back.

- [#11620](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11620) [`6655895`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/665589509692e27668f9a20f2d720766527b1aba) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ConfirmDialog: `className` is now applied to the dialog panel.

- [#11620](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11620) [`6655895`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/665589509692e27668f9a20f2d720766527b1aba) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DisabledTooltip: the disabled reason now shows on keyboard focus and is announced to screen readers. A natively disabled control gets a tab stop on its wrapper; the control stays disabled.

- [#11586](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11586) [`a581846`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a581846caae9f58e3dabc0a718b8a00022e5c60a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel, Combobox and TagsInput ignore Enter while an IME composition is active, so confirming a candidate no longer sends, selects or commits half-typed text.

- [#11557](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11557) [`bfe3494`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/bfe34944fa827d0afc628de4ccd1e1a677d1072e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The mobile navigation menu scrolls inside the viewport, so the last links stay reachable on a short landscape screen.

- [#11621](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11621) [`b0377a7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b0377a779450af1ca7aa824b41d3147564578c2f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - registry.json now carries prop defaults declared only in a component's parameter destructuring.

- [#11611](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11611) [`fb83ca2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb83ca293c2fb45f8fc4adb5f34c47ff70b421f1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `registry.json` now carries each prop's `default` (from JSDoc `@default`) and allowed `values` (literal unions, type aliases expanded), plus `keyboard` and `focus` for components tagged `@keyboard` and `invalidCombinations` from `@invalid`. Interactive components document their keys, every entry has a description, and look-alike components say what they are not for.

- [#11625](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11625) [`d131de2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d131de28f01cb39a9f8ecf3d0c02671eb241f54e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `KitchenTimerLoader`, an indeterminate loader drawn as a mechanical kitchen timer. The dial counts down, the timer shakes at zero and winds back up; it holds still under reduced motion.

- [#11620](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11620) [`6655895`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/665589509692e27668f9a20f2d720766527b1aba) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tabs: ArrowLeft and ArrowRight now follow the visual tab order in right-to-left layouts.

- [#11610](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11610) [`c06dc7e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c06dc7e42f66f881dad0a559605e4a367152d3cc) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TextArea can count user-perceived characters (grapheme clusters) when `countGraphemes` is set, so an emoji counts as one. The default stays UTF-16 code units, matching `String.length` and Zod `.max()`. The limit stays soft: the native `maxlength` attribute is not applied.

## 3.5.2

### Patch Changes

- [#11457](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11457) [`69c0bfb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/69c0bfb59e374e84d7c1532a0de4f9a0dbca98be) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat: dated clocks with an ordinal day or a Spanish "de" before the year now show a 12-hour clock, and a panel with no card no longer erases another panel's pending marks when it finishes a send.

- [#11480](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11480) [`67f9534`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/67f95340ac8f5ca2d0e04303d10d9491bbd4344a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: confirming a second proposal no longer aborts the write in flight. While one chat's confirmed write is in flight, other chats on the same `storageKey` do not send, confirm or retry. Disabled New chat and Send now say why.

  `useChatStream` returns a new `isConfirmingElsewhere`; `confirmAction` does nothing while a reply streams; `send` hands its text to `onQueueReturned` when another chat is saving. New message keys: `chatSaving`, `chatSavingElsewhere`.

- [#11437](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11437) [`8174cf4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8174cf4347d439007e1e0d69527c7bf08108c135) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fixes to the kept chat conversation: a confirmed write is never restored as cancelled, two panels sending at once keep both turns, a reply that finishes after its panel closes is saved, and only a clock that follows a date in words is rewritten.

- [#11381](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11381) [`26ef48d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/26ef48d9d1ee3e156adab70db21489608decf79d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The chat panel's New chat no longer aborts a confirmed write still in flight: it is disabled, in every chat sharing the conversation, until the write reports.

- [#11460](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11460) [`9b46de0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9b46de0bbaf162a188b27b1f13049339b6c746e9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat: the "couldn't confirm the save" note appears once on a reply after repeated remounts.

- [#11467](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11467) [`5e251f2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5e251f2709d72abaede9b90ce1492e4f60902fa8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat panel craft: the log follows a streaming reply only while at the bottom; focus moves to the composer after chat actions and when the drawer opens (`focusOnMount` for standalone panels); the confirm and send buttons, message log and card headings pass axe; the composer grows with its text and placeholder; the cancelled-proposal note shows readable dates and times; a blocked action no longer shows a tool's internal name (`toolBlocked` is now a plain string).

- [#11492](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11492) [`230fc43`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/230fc43aa2c34ee6b2e5f7da4e59fd0e04652f48) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel follow-ups ([#11468](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11468), [#11484](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11484)): the log keeps a reader's place after a small upward scroll, follows the result of Confirm and Cancel, and stays at the end as the composer grows. The composer is also capped at 8rem and the log's focus ring has room in a clipping host. A refused tool no longer points at a page that may not exist. While another chat is saving, Confirm and Retry say why they are disabled (new message key `chatHeldElsewhere`, new `ProposalCard` prop `heldReason`) and a card no longer shows a loading state. A chat remounted during a confirmed write no longer reports it as not saved while it is still in flight, and records that it was not if it ends that way, for a confirm-bar write too.

- [#11465](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11465) [`42c5b40`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42c5b401039a52b6ff2651e0b997a1416efb7e56) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Split useChatStream types and wire helpers into chatStreamWire.ts (no behavior change).

- [#11501](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11501) [`75f4e13`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/75f4e13c841da8d12b0ecf0135578a5e25604c3a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PaperFold: a fold nested inside another no longer takes the host's open, folded or reduced-motion styles.

## 3.5.1

### Patch Changes

- [#11341](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11341) [`fb73617`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb73617df1fa048ff4b9b003d7989ddcef79d8c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` takes `describeTool`, so a host app can show its own wording while a tool runs.

- [#11341](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11341) [`fb73617`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb73617df1fa048ff4b9b003d7989ddcef79d8c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` takes `storageKey`: the conversation is kept for the life of the tab and shared by every panel with the same key. A "New chat" button starts an empty conversation.

- [#11395](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11395) [`b939e14`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b939e1488f2c842180d4d2435ecaaf81c3bcd1af) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel`: a write waiting for confirmation in one panel is noted as cancelled when another panel with the same `storageKey` sends a message past it, so the model's history learns the outcome.

- [#11341](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11341) [`fb73617`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb73617df1fa048ff4b9b003d7989ddcef79d8c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` queues a message sent while a reply is streaming and sends it when the reply finishes. If the reply is stopped, fails or ends on a proposed write, the message goes back in the input.

- [#11405](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11405) [`4b36aec`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4b36aecdd0d7930bf5ecdb685cde0288c5d96670) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - After a reload, a kept chat notes a reply's unanswered proposal as cancelled instead of showing a request to confirm with no card.

- [#11341](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11341) [`fb73617`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb73617df1fa048ff4b9b003d7989ddcef79d8c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` renders the markdown in an assistant reply (paragraphs, lists, bold, italic, inline code) instead of showing the raw markers.

- [#11341](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11341) [`fb73617`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb73617df1fa048ff4b9b003d7989ddcef79d8c2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `displayClockTime` formats a 24-hour clock that follows a date in words ("Nov 3, 21:15" reads "Nov 3, 9:15 PM" in en-US), so chat reservation rows keep the locale's clock.

- [#11392](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11392) [`f6667fe`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f6667fef557a494501ce5418c27d9cc793340ce4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PaperFold now mirrors by its resolved text direction: a nearer `dir="ltr"` wrapper and `dir="auto"` are honored inside right-to-left pages. A PaperFold nested in another one's panel no longer takes the host panel's crease shading.

## 3.5.0

### Minor Changes

- [#11275](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11275) [`c5d19c2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c5d19c2d112417c0fa91d7b857759134a3d7a27f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add the paper family: `PaperTicket`, `PaperStamp`, `PaperEnvelope`, `StickerPeel` and `PaperLoader`. They share one paper surface with `PaperFold`.

- [#11300](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11300) [`d31573c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d31573c34cba0cc183d6345f3dbb8378a1f94dee) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `PaperReceipt` and `PaperTear` to the paper family.

### Patch Changes

- [#11270](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11270) [`22a2503`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/22a2503a7c18bf1b31aafa52edb53d1a73326034) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PaperFold with `dir="ltr"` on its own root no longer mirrors its swing, flap origins or crease shading inside a `dir="rtl"` ancestor.

- [#11266](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11266) [`8ea39a3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8ea39a329f6bd69830e3e2d773d07fd2873cf7f2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PaperFold swings the right way when `dir="rtl"` is set on its own root, not only on an ancestor.

- [#11337](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11337) [`e372efb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e372efbcf722199ef3d62605066c3c0359d937ae) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Stories import from `storybook/test`, and the outdated `@storybook/test` dev dependency is removed. No change to the published library.

- [#11289](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11289) [`4c188ff`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4c188ff0fb4ac560048dabfaf5f4403c6cde048f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `PaperStamp` presses in from a smaller scale, so it no longer scrolls a narrow page sideways.

## 3.4.0

### Minor Changes

- [#11188](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11188) [`8b5c026`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8b5c026e9504cee80b2e18f14cab44360b6d8152) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Icon vocabulary adds `book-open`, `utensils`, `shield-check` and `theme`.

### Patch Changes

- [#11202](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11202) [`1a4f232`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1a4f2322656086093cae753f46543d1902908969) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The chat's cancel note names a select field by its option label (a table's name) instead of its raw id.

- [#11172](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11172) [`a67c48b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a67c48bafd94a8beece207926562a76742e857e8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useChatStream` sends one `conversationId` (a UUID per mounted chat) with every request, so a server can group the turns of a conversation.

- [#11243](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11243) [`99627d1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/99627d1456e92a4a4d61b376162d55d44d770ee6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` takes an `open` prop (default `true`) that it passes to its drawer, so closing releases the focus trap and scroll lock while the conversation and draft are kept. `ProposalCard` takes `initialEdits` and `onEditsChange` so a host that unmounts it can restore its edits.

- [#11254](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11254) [`fa2a232`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fa2a232ddfc199854d08ab68149192e92476aedc) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Text typed into a proposal card tags field but not yet committed survives closing and reopening the chat. `TagsInput` accepts an optional controlled `draft` and `onDraftChange`.

- [#11218](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11218) [`b32f645`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b32f645bb92105a329c021b4c4e17327b6618960) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `PaperFold`, a papercraft tri-fold sheet whose flaps unfold in 3D.

## 3.3.0

### Minor Changes

- [#11144](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11144) [`f64b500`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f64b50077c3f15901e160186ae879412075c8bf2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ProposalCard takes `editable={false}` to show its fields read-only while keeping Confirm and Cancel.

## 3.2.8

### Patch Changes

- [#11072](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11072) [`51dcd93`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/51dcd93288f447d5ffbb31ecf07403b82faba431) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel renders a `resource_card` stream event as a read-only ResourceCard with the resource sticker, so a read tool's result shows as fixed fields the server derived instead of a model-composed view.

## 3.2.7

### Patch Changes

- [#11086](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11086) [`bd5818c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/bd5818ce23afb5af272cdc456d8855f1c7971957) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Autocomplete now supports an `error` prop (matching Input/Select): it sets `aria-invalid` on the input and renders the hint as an alert region, so invalid-state errors are announced to assistive tech instead of only shown visually.

- [#11048](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11048) [`d4be700`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d4be700cba139bd2555a72cef8f187fdb70edc2a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel renders a `ProposalCard` for a proposed write that has fields, sends the edited values on confirm, and shows a `ResourceCard` once saved. New `resourceIcon` prop for the card sticker.

- [#11070](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11070) [`28e2b09`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/28e2b0981eb8553608ea600a63a115cb33e3ce5a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel keeps a placeholder reply when a card confirm only proposes a tool without fields, so a later cancel note is not dropped. Retry after a failed confirm keeps the replies about writes that already saved.

## 3.2.6

### Patch Changes

- [#11047](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11047) [`212d0d5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/212d0d506121a9235f1f4cb34363a5a03be5533e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat field errors now describe the control itself and are announced. "Not set", "Yes", "No" and date and time formatting follow the Rialto locale. `DatePicker` and `TimePicker` accept `error` and `hint`; `Checkbox` accepts `aria-describedby` and `aria-invalid`.

- [#11029](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11029) [`4adbdb2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4adbdb28e74aad3ff9af6135fbd2243d1720179c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat gets one field widget per field kind, each with an edit and a read mode.

- [#11042](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11042) [`30d5b65`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/30d5b65ff1dde6a97e68341026806ed9a2417802) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `ProposalCard` (editable fields with Confirm, Cancel, per-field and form errors, pending state) and `ResourceCard` (read-only fields) for chat resources. Both take an `icon` slot.

- [#11036](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11036) [`78b57dd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/78b57dd3132ef73816c3bde85594614a197c100e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dialog takes `returnFocus={false}` for callers that place focus themselves on close.

## 3.2.5

### Patch Changes

- [#10998](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10998) [`b52489f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b52489f926191b2b826edcd5a106b0598af96208) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Stat and Timeline catalog descriptions no longer carry a concrete time example for a model to imitate.

- [#11026](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11026) [`558a6f7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/558a6f793e4020b3281361acf993b45ad67d5009) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Chat action requests can carry typed field descriptors; the pending action exposes them.

- [#10984](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10984) [`ce04638`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ce046380602235c1399d0f5fce361b8ba51760de) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The tape chart's no-show status reads the same as the reservation status chip in en-US ("No Show"), es-MX ("No asistió") and fr-CA ("Absent").

- [#10986](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10986) [`ea27631`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ea276310b35481ed21a8c1cce4b89c66c1aac0ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dialog applies its `className` prop to the dialog panel, alongside the panel's own class. It was declared but ignored.

- [#10986](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10986) [`ea27631`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ea276310b35481ed21a8c1cce4b89c66c1aac0ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Timeline draws its connector as a real element only between two events, running from under one node to the next in both the default and compact spacing, so the last or only event never shows a stray stub. The line is centred with logical insets, so it sits on the node in right-to-left layouts too.

- [#10986](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10986) [`ea27631`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ea276310b35481ed21a8c1cce4b89c66c1aac0ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The TimeSlots catalog description names the shape of its date line in words instead of giving a concrete date to imitate, and a guard test now fails if a ReservationList or TimeSlots description carries any concrete time or date example (format names such as HH:mm stay allowed).

## 3.2.4

### Patch Changes

- [#10940](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10940) [`f758fc4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f758fc4ba0db4703b5010fcf9691d0d5675d1fb9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DataTable selection rows keep one highlight across the row, with the checkbox inside the table padding, and column headers share their cells' alignment. Dismissing a tag moves focus to a neighbouring chip, or to the group when it is the last one.

## 3.2.3

### Patch Changes

- [#10930](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10930) [`7584581`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7584581cc09f77cb8ccead58bb885524420c0faf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - HoverCard keeps a preview inside the viewport when its trigger sits near the edge. NavigationMenu treats the click that follows a hover-open as the opening click, so the first click opens a dropdown and the next click closes it.

## 3.2.2

### Patch Changes

- [#10900](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10900) [`7f84091`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7f8409115e8cb8ec2438171b8af7eca16b3f560c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel looks calmer. The assistant's words sit in a quiet bubble and its components stack below on one lifted card. The user's message is a lifted chip. Loading shows three animated dots (still under `prefers-reduced-motion`), a running tool shows as a chip, the confirm bar is a card with an accent edge, and the input no longer shows a doubled focus outline.

- [#10882](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10882) [`1b0c8cf`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1b0c8cf0a10a7e958870df3ab28079502de5ea5c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - InputGroup stays inside a narrow column. A joined Select still prefers 200px when the row has room and shrinks to its label when it does not, so the text field keeps a usable width and the button no longer paints past the container.

## 3.2.1

### Patch Changes

- [#10737](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10737) [`50a62c9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/50a62c935c1dc3ad0e1998249b047696bdd7675e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `identity` icon category (21 lucide concepts), the `--rialto-identity-stroke-width` token and the `--rialto-identity-glyph` token. The hospitality app now draws its own resource stickers and reads none of them. Add a `[data-theme="dark"] [data-theme="light"] [data-theme="dark"] [data-identity]` rule so a dark island inside a light island inside a dark page keeps its dark identity colours. Note in the neon token description that stickers fill shapes with them. The `[data-identity]` colour scopes and `Card`'s `identity` prop are unchanged.

- [#10748](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10748) [`9a6c3ee`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9a6c3ee092b8abdd438474bd3e0b70a3931a23c6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart: tentative bar meta text (the rate) now uses `--rialto-text-primary`, lifting it from 4.49:1 to above 4.5:1 on the warning-tinted bar.

## 3.2.0

### Minor Changes

- [#10691](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10691) [`f33c450`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f33c450353635ed091f9e38f4881bbb5e9bd8a24) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Card` `identity` prop (a neutral identity slot or `none`) that sets `data-identity` on the card, and a 4px inline-start edge on `elevated` and `flat` cards painted from `--rialto-identity-edge` (transparent with no identity scope, so existing cards are unchanged and nothing shifts).

- [#10691](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10691) [`f33c450`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f33c450353635ed091f9e38f4881bbb5e9bd8a24) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add neutral identity slots: 21 `data-identity="<family>-<n>"` token scopes (place, seating, hours, rules, guest, queue, offering) setting `--rialto-identity-fill`, `-stroke`, `-glyph` and `-edge` for light, dark and `prefers-contrast: more`, plus `data-identity="none"` to reset. Add an `identity` icon category to the icon registry.

### Patch Changes

- [#10702](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10702) [`a3c6bf7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a3c6bf7cc38ab2a759d68872cba0fb54994978a0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Card` `identity` now draws its 4px inline-start edge on the `glass` variant too (no layout shift), and under `forced-colors: active` the edge is painted in `CanvasText` instead of vanishing.

## 3.1.21

### Patch Changes

- [#10580](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10580) [`382abec`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/382abec51494346a998a634122e9a9629d3eca1e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Steps: a step item takes an optional `completed: false` so a step before the current one can show its number instead of a check mark (a stopped or skipped step in a walkthrough).

## 3.1.20

### Patch Changes

- [#10557](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10557) [`b1021bb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b1021bbf08e671b66e5057a8778952e4df1e5fdf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Restyle data and date components onto the signature palette: the Table header band is tinted plum-muted (header text moves from tertiary to secondary for contrast), Table row hover and TimePicker option hover use plum-muted, and the Calendar today marker is plum while the selected day stays gold. Timeline, Steps, DatePicker and Pagination verified, no change.

- [#10544](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10544) [`d1e8d4d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d1e8d4dcd34156ee037671d4545386cf184ecc39) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Restyle Checkbox, Toggle, TextArea, SegmentedControl, NumberInput and Autocomplete onto the signature palette: plum caret, selection and hover border to match Input, plum-muted hover tints, no literal colours in Checkbox, Toggle and NumberInput. Checked and selected states stay gold.

- [#10556](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10556) [`41498db`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/41498dbb2f1842d74194156ed6177413d55e1482) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Restyle navigation onto the signature palette: Sidebar, Breadcrumb and CommandPalette hover and active rows use plum-muted (Sidebar keeps its gold active indicator), and CommandPalette shadows move from literal colours to the overlay token. Heading, PageHeader and GlobalNav verified, no change.

- [#10551](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10551) [`34ac2a7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/34ac2a7fb329ba33a2464b42eb48ac52822eda2e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Restyle DropdownMenu and Drawer onto the signature palette: menu item hover and highlight use plum-muted like Select options, and Drawer shadows and the destructive menu tint move from literal colours to tokens. Popover, Dialog and ConfirmDialog verified, no change.

- [#10535](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10535) [`522b84e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/522b84e28286fb75a732bd4407c5b126640cf79a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Restyle Badge, Tag, StatusLED, Alert and Banner onto semantic tokens: no literal colours, plum hover on Tag, plum accent on info Alert and Banner.

## 3.1.19

### Patch Changes

- [#10430](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10430) [`8672a2c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8672a2c750869e408cb9438ef2c7517098933c36) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Lighten the dark theme `--rialto-error` from `#e06050` to `#e2695a` so error text clears 4.5:1 on `surface-elevated` (4.21 before, 4.52 now) and stays above 4.5:1 on `surface` (5.18). `token-contrast.test.ts` now checks every status token on all four surfaces in both themes.

- [#10453](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10453) [`ec2b813`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ec2b8139550a94674d0f048d667af6d7dcb6492b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Darken the light-theme `--rialto-warning` (#8a6820 to #7d5e1d) and `--rialto-success` (#5e6a2e to #5e692e) so both clear 4.5:1 as text on surface, elevated, recessed and tinted. Their muted tints follow.

## 3.1.18

### Patch Changes

- [#10355](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10355) [`c4bd301`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c4bd301d9960e210bbcadb84eb445fb9e0e730ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Badge no longer accepts the inert `color` attribute: `BadgeProps` omits it, so `<Badge color="red">` fails typecheck instead of silently rendering the neutral style. Use `variant`.

- [#10361](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10361) [`5deee97`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5deee97197394aae84a669a5fc3c5ae92c5e9b3a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Badge `warning` and `error` text now meets WCAG AA (4.5:1) on its own tinted background in both themes. The text is the status colour mixed 20% toward the primary text colour, so it reads a little deeper in light theme and a little brighter in dark theme; the tint and border are unchanged.

- [#10242](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10242) [`76130f7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/76130f7e91766be4190653192c5ff38c6b3ac417) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SegmentedControl segments take an optional `ariaLabel`, so a segment whose visible `label` is shortened to fit still gives a screen reader its full name.

## 3.1.17

### Patch Changes

- [#10042](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10042) [`5e14e33`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5e14e33e9ff5c05d8e7b5cd1d2bba8e713703ef1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A Button marked `aria-disabled="true"` keeps its disabled look but receives pointer presses again, so its `onClick` runs on a mouse or touch tap (only native `disabled` sets `pointer-events: none`).

- [#10072](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10072) [`b845859`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b845859187c904429547537ec2cda36ead6edbc3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DataTable's scrolling wrapper becomes a keyboard tab stop, named by the table `label` (or "Scrollable content"), only while the grid overflows horizontally, with the rialto focus ring. Matches what Table already does and clears axe `scrollable-region-focusable` on narrow screens.

- [#10096](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10096) [`818b4db`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/818b4dbbcc3a502d9b83c1292d0f7de585e1f39b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - feat(useField): export `fieldHintId(controlId)`, the id of a field's hint/error region, so consumers can point `aria-describedby` at it without repeating the `-hint` suffix ([#10021](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10021)).

- [#10005](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10005) [`53a0282`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/53a028269bba5cebd8a343009a9226502ea86fe4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - fix(Hero): the actions slot settles into place without fading from opacity 0, so the CTAs stay readable if the entrance animation stalls or the animation clock is throttled ([#9972](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9972)).

- [#10069](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10069) [`8e04ad1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8e04ad1194f9b70a8451780aac1b385858649cc8) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - fix(tokens): light-mode `--rialto-error` (#b84a3c to #a94134) and `--rialto-text-tertiary` ([#747070](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/747070) to #6c6868) clear 4.5:1 on the recessed surface (and error on the tinted band too); dark mode unchanged. New `--rialto-text-on-error` (light #fdfcfa, dark #1a1918) is the text on an error fill, used by the destructive ConfirmDialog button, so the darker error red keeps 4.5:1 under its label ([#9979](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9979)).

- [#10183](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10183) [`80c1ea8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/80c1ea8c74e3aa166e0f872f2aeedf279a24607a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SegmentedControl `sm` keeps its 44px touch-target floor on narrow viewports with a fine pointer, not only on coarse pointers.

- [#10148](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10148) [`6d69084`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6d69084a811a38c7c15de4a39bcddd859793b8ab) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SegmentedControl's compact `size="sm"` segments now get a 44px WCAG 2.5.8 touch-target floor under `(pointer: coarse)`, matching the fix already shipped for `Button.sm` ([#4989](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/4989)); mouse/trackpad density is unchanged.

- [#10100](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10100) [`dd4456b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dd4456bc2edbf2e8bdf3bc056bbb47d8c7547ed0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A destructive control rendered inside a `data-surface="velvet"` band now gets a dark `--rialto-text-on-error` label, so its text keeps 4.5:1 contrast on the velvet error red (the inherited ivory was 2.0:1).

## 3.1.16

### Patch Changes

- [#9954](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9954) [`fc568c1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fc568c140bcf07ee2418a951eca42a3fa27b2c9f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A Button marked `aria-disabled="true"` now looks disabled and no longer plays the tap animation, while staying focusable.

- [#9916](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9916) [`7b53f05`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7b53f0566b9772d7d6311e48c7feab9c0ae5bfff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - perf(Hero): the subtitle settles into place without fading from opacity 0, so it paints on first frame. On mobile it is the LCP element and its fade delayed LCP ([#9915](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9915)).

- [#9872](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9872) [`5c4b3ed`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5c4b3eda9eb28306119ff2e30c16b1631774d608) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The shared glass surface is now opaque in both themes, so modals, menus, popovers, tooltips, toasts and the Card and AppBar glass variants no longer show page content through their background.

## 3.1.15

### Patch Changes

- [#9919](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9919) [`2c63f21`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2c63f21bb81b2e5c00682b287060c3ce9d558bc4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav: Escape closes the open mobile menu from any link and returns focus to the toggle; tabbing out of the menu closes it so focused content is never covered.

## 3.1.14

### Patch Changes

- [#9859](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9859) [`720197f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/720197f4b2db3465b45a7596dcd5a17bf6853cf1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Under forced colours, a checked Checkbox or Radio, a checked Toggle, and selected Calendar and DateRange days show a visible focus ring again (system text colour). Their selected fill had stopped the browser repainting the outline.

- [#9854](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9854) [`38a3c19`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/38a3c19cd21aaa00ead8253385bef7a19aa903ff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Focusing a Radio or Checkbox now scrolls its whole label into view. The hidden native input covers its label (transparent and click-through) instead of sitting as a 1px clipped box, so a tall option inside a scrolling container is no longer left cut off at the edge when it takes keyboard focus.

- [#9849](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9849) [`f5e3b2f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f5e3b2f15d113dfd3fda41f4509157e6f3b3583d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Selected states, shadow-only boundaries and text/border tokens now hold up under forced-colors and prefers-contrast: more.

## 3.1.13

### Patch Changes

- [#9847](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9847) [`eabc097`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eabc097396dee4e42f0e5673f971131f7c0909bd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Docs-only: the `useMotionPreset` contract comment no longer says rialto is published to npm.

- [#9831](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9831) [`31e1ebd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/31e1ebd43cdacafe7e57f10f51a3410ab58fa8e6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - The signature palette is now the default: secondary and ghost Buttons, Input, Select and Tabs take plum, plum-muted and tinted without a scope attribute. Tier-3 component tokens re-resolve on `[data-theme]`, so a nested light island inside dark takes its own light values. Velvet bands re-declare a lighter error red so an invalid Input is legible there. Dark tinted (brown) is no longer a signature surface: the dark `surface-tinted` token now equals the dark recessed surface.

## 3.1.12

### Patch Changes

- [#9795](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9795) [`2cb5522`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2cb5522ae6095cf49c72077ea4daa68c9be9b800) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Listbox: add catalog metadata and forward the ref directly instead of re-attaching it through an unused inline callback on every render.

## 3.1.11

### Patch Changes

- [#9755](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9755) [`0f9a5df`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0f9a5df45f67ff9431223ea65b55e7bb93883edb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Listbox`: an always-visible, single- or multi-select listbox with `aria-activedescendant` keyboard navigation and type-ahead.

- [#9790](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9790) [`da993f0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/da993f057cfed9aefd79a2a9e493f06c80fae26d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TagsInput: re-announce repeated identical status messages, give the error and hint text distinct keys so `role="alert"` lands on a fresh node, and keep later chips mounted when an earlier one is removed.

## 3.1.10

### Patch Changes

- [#9758](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9758) [`c8b973a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c8b973a090c1242679a71170e7de01470624e92b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `TagsInput`: free-text tags entry with removable chips, duplicate and `maxTags` handling, paste-to-split and a polite live region.

## 3.1.9

### Patch Changes

- [#9766](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9766) [`ad49e94`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ad49e944973401b27957ef446f6fba223a9fddb3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Component tokens and `--rialto-shadow-focus` now re-resolve on `data-surface` and `data-palette` scope elements, and the focus shadow is composed from `--rialto-focus-gap` and `--rialto-focus-ring` (ADR-035). Computed values outside those scopes are unchanged.

- [#9768](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9768) [`dacbd00`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dacbd00c7e51ed746b17e29bf0b1a97199bcdcb5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Extend `RadioGroup` (backward compatible): an `options` array form, `orientation`, `description`, `error` (with `aria-invalid`, icon and `aria-describedby`) and `required`. A single `Radio` child is now wired like many.

- [#9766](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9766) [`ad49e94`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ad49e944973401b27957ef446f6fba223a9fddb3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add the signature palette tokens: `--rialto-surface-tinted` and `--rialto-surface-velvet`, the `--rialto-plum*` and `--rialto-verdigris*` families, and `--rialto-focus-ring` / `--rialto-focus-gap` (defaulting to today's accent and surface). Add `data-surface="tinted" | "velvet"` scopes that re-declare the surface, text, border and focus tokens for content on a mid-tone band (ADR-035). No existing token value changes.

- [#9766](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9766) [`ad49e94`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ad49e944973401b27957ef446f6fba223a9fddb3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add the internal kill-test signature remap: under `data-palette="signature"` (not public API), Button, Input, Select, Card and Tabs repaint through Tier-3 tokens (plum secondary and hover tints, plum caret and selection, a tinted Tabs track). New Tier-3 tokens default to today's values and every new component rule is scoped to that attribute, so nothing renders differently outside it.

## 3.1.8

### Patch Changes

- [#9762](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9762) [`29bcbd3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/29bcbd36846bf9b0ea76f8c891a8d53fdb521417) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `FileUpload`: a labelled file picker with a drop zone, `accept`/`maxSize`/`maxFiles` validation, a removable file list and polite live announcements (localized in en-GB, es-MX and fr-CA).

- [#9765](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9765) [`5e299ce`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5e299cedd875fb76eaca37078517b6d6ed065cee) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Declare `manualSort`, `sort` and `onSortChange` on the registry `TableProps`, so `registry.json` and the generated catalog schema list the server-side sort props.

## 3.1.7

### Patch Changes

- [#9747](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9747) [`1a1bae2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1a1bae2d3028852d0f86a610efbf6e9590621e1d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Toolbar` and `ToolbarSeparator`: a single-Tab-stop control group with roving arrow-key focus (RTL-aware).

- [#9757](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9757) [`6ba5dd5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6ba5dd5e9533b8830e7bfe9c8002d0b494523250) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Table` can leave row order to the parent. Set `manualSort` when `data` is one page of a larger list: the table keeps that order, shows `sort` on the header, and reports the next asc/desc choice through `onSortChange`. Omitting `manualSort` still sorts the rows the table was given.

## 3.1.6

### Patch Changes

- [#9744](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9744) [`6b0d31f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6b0d31fe4226983ce7dd77b1ab070bd2a07efa73) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Keep keyboard focus visible in forced-colors mode (Windows High Contrast). Focus rings drawn with `box-shadow` now also declare a transparent `outline` (`--rialto-focus-ring-width`) instead of `outline: none`, so the browser repaints it in a system colour when it strips shadows. No change outside forced-colors mode.

- [#9743](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9743) [`362de1c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/362de1c7ed7f17c29e9734d70a97c3c06618a15c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `VisuallyHidden` primitive for content that stays in the accessibility tree but is removed visually, with an optional `focusable` mode for skip links.

## 3.1.5

### Patch Changes

- [#9672](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9672) [`5948aa6`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5948aa621b280930ba9a986d061bab8d00b7a312) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dropdown and navigation panels shift back inside a narrow viewport, navigation bars wrap instead of clipping, and pagination wraps its page buttons so every control stays in the column.

## 3.1.4

### Patch Changes

- [#9660](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9660) [`714adb3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/714adb317a32d4275123594e09a0fc350176f653) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Alert and Banner move focus to the next control when dismissed, and AvatarGroup packs its stack to the start edge.

## 3.1.3

### Patch Changes

- [#9613](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9613) [`dc70290`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dc7029072eb85e1ce6eb0ba62a2042881a7ce26e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add FeedbackDialog and FeedbackButton: a modal for reporting a bug, idea or other note with a message, optional email and the context that will be attached. The consumer supplies every string, so the dialog needs no new locale keys.

- [#9615](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9615) [`84d1682`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/84d168226db428a5877dcd423a931e0c4d91bd7c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add a Gen Playground link (`/gen/`) to GlobalNav, current when `currentApp="gen"`, with a `labels.gen` override for localization.

## 3.1.2

### Patch Changes

- [#9529](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9529) [`d95e7e4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d95e7e48c4df5e7642c05c36946c70fdc64e5c8d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add AI catalog metadata for TextArea, Autocomplete, DateRangePicker, InputGroup and Collapsible.

- [#9556](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9556) [`29be982`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/29be982819b13d385fcc762c8acf8d1afe13110f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for MasterOverride, ChatPanel, ImageUpload and Tree so AI generation can use them.

- [#9546](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9546) [`ed775cb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ed775cbce5cd51d8b9fb3e6bfc7f4c96bc2f1698) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for Navbar, GlobalNav, PageHeader, Heading and Hero so AI generation can use them.

- [#9581](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9581) [`4bcd0f0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4bcd0f0ee1357acc78ecfe18ccdc2a14f224bd1b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Catalog generator now emits `z.union([z.literal(n), ...])` for numeric-literal union props (e.g. `weekStartsOn`, `headingLevel`) instead of silently dropping them. Heading's `level`/`size` no longer need a hand-written catalog override — the generator now derives their schema from the `HeadingLevel` type directly.

- [#9539](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9539) [`9525d41`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9525d41f51a205f02e1977d3379064fe3ae3a5ff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for ConfirmDialog, HoverCard, ContextMenu and CommandPalette so AI generation can use them.

- [#9534](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9534) [`e741ee5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e741ee5f710363de2678a033723a11c9a15c94c1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for Progress, Meter, Steps and Pagination so AI generation can use them.

- [#9552](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9552) [`b51a8be`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b51a8be7e189709ceba8aaf1752d4dc082395e7c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for ErrorBoundary, ThemeToggle, DisabledTooltip, SplitScreenExit and Kbd so AI generation can use them.

- [#9566](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9566) [`fa1efbb`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fa1efbbb5eab5f27c0552f1045bd608cb97b1179) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Heading catalog now validates `level` and `size` (integers 1 to 6), so generated specs cannot render an out-of-range heading such as `<h7>`. Navbar catalog description no longer advertises a search field the catalog does not expose.

## 3.1.1

### Patch Changes

- [#9443](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9443) [`38b17a3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/38b17a37223ca1df87d1f4a7a038a279491f653e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for NumberInput, Slider and SegmentedControl so AI generation can use them.

## 3.1.0

### Minor Changes

- [#9420](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9420) [`f841bd3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f841bd3ea4cb16476312dc64b3e398b6c2067ebb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Constellation`, an ambient canvas backdrop of slowly drifting points that are joined by faint lines while they are near, built on the shared ambient-canvas runtime. The pointer links the nearest few points; the occasional point is tinted gold; reduced motion renders a static poster.

- [#9415](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9415) [`fc91d9a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fc91d9a002f049461a87eb02de767d615092bd08) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Fireflies`, an ambient canvas backdrop of sparse points that wander and pulse on their own beat, like a patio at dusk, built on the shared ambient-canvas runtime. A few flies glow gold; the pointer draws nearby flies closer; reduced motion renders a static poster.

- [#9419](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9419) [`e27a9a0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e27a9a0172bb05c657fef0275776b950278ea718) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Steam`, an ambient canvas backdrop of a few large, low-contrast wisps that rise, swell and fade like steam off the kitchen pass, built on the shared ambient-canvas runtime. The occasional thick wisp is tinted gold; reduced motion renders a static poster.

## 3.0.0

### Major Changes

- [#9403](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9403) [`edc7024`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/edc70241bc6ca51197319d03f18b63e617a104eb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `Odometer` component and its `./Odometer` subpath export. Render the number with `Text` or `Stat` instead.

### Minor Changes

- [#9413](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9413) [`ccb0ec5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ccb0ec52cc5cbc9263a32613fe5a3ebb53cc3085) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `DustMotes`, an ambient canvas backdrop of slow dust motes drifting down through a leaning shaft of light, like the back room of a speakeasy, built on the shared ambient-canvas runtime. Motes brighten as they cross the shaft and the few the light catches are gold; the pointer stirs nearby motes aside; reduced motion renders a static poster.

## 2.0.0

### Major Changes

- [#9378](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9378) [`4a26be8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4a26be84befc7bfd71e6521bd8802d9cb689c773) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `Guilloche` component. The `Guilloche` root export and the `@mattbutlerengineering/rialto/Guilloche` subpath no longer exist.

## 1.1.0

### Minor Changes

- [#9363](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9363) [`4eeb66b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4eeb66b573d559a1ec1b45d4d4d02a0014cf8f17) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Champagne`, an ambient canvas backdrop of fine bubbles rising and wobbling through a glass of champagne, built on the shared ambient-canvas runtime. A few bubbles are gold; the pointer nudges nearby bubbles aside; reduced motion renders a static poster. The frame loop works over a fixed pool of typed arrays, so it allocates nothing per bubble.

- [#9359](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9359) [`5466916`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5466916f6eebccd768b913da0330432e89c72e02) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Contour`, an ambient canvas backdrop of topographic isolines (marching squares over an evolving value-noise field), like the terroir map on a wine list, built on the shared ambient-canvas runtime. One level is gold; the pointer raises a local hill; reduced motion renders a static poster.

### Patch Changes

- [#9361](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9361) [`1af797d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1af797dec84e94c426dec0849cd98ba014c3700f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Ember`, an ambient canvas backdrop of candlelit sparks rising with flicker and fading with height, built on the shared ambient-canvas runtime. The hottest 5% of sparks are gold; the pointer acts as a draft that bends nearby sparks; reduced motion renders a static poster.

## 1.0.0

### Major Changes

- [#9345](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9345) [`99c406a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/99c406a1a32ef26f303a9b927671bdd659a4d98b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `Ferrofluid` component. The `Ferrofluid` root export and the `@mattbutlerengineering/rialto/Ferrofluid` subpath no longer exist.

### Minor Changes

- [#9353](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9353) [`6c0d990`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6c0d990129c4ccc4459dfafb0f3d69de71f04cc9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `Guilloche`, an ambient canvas backdrop of layered hypotrochoid rings drawn as an engraved rosette (menu, gift card and check-presenter style), built on the shared ambient-canvas runtime. One ring is gold; the pointer shifts the phase of nearby rings; reduced motion renders a static poster.

### Patch Changes

- [#9350](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9350) [`170ce2e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/170ce2e3cbdd5b8667b146cc57b953c3661be3fa) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Extract the generic canvas loop plumbing (DPR-capped resize, rAF playback sync, theme palette re-read, pointer tracking, single teardown) from SilkFlow into an internal shared `_ambient/ambient-canvas` module. SilkFlow behavior is unchanged.

## 0.10.25

### Patch Changes

- [#9327](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9327) [`dda89b4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dda89b48db932cf66c0ff773edf4ec8e342d75e6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - CommandPalette and Drawer overlay transitions now resolve through `useMotionPreset()` instead of a hand-built reduced-motion fallback.

## 0.10.24

### Patch Changes

- [#9310](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9310) [`1eac0cc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1eac0ccea3b8905ca223ec192326f358a2a19155) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add three longer duration tokens for expressive motion: `--rialto-duration-scene` (0.6s), `--rialto-duration-cinematic` (1.2s) and `--rialto-duration-ambient` (8s). The reduced-motion adapter collapses all three to `0s` along with the existing duration tokens.

- [#9287](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9287) [`212c069`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/212c06970a7c0132e3f7826606a2bde3ee40460c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart dates and numbers now follow `RialtoLocaleProvider`'s locale when no `locale` prop is passed, matching the ADR-028 resolution order (prop, provider, navigator, en-US).

- [#9304](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9304) [`c6ee9b7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c6ee9b7ee93915a4192deefb6def809e20fbd8da) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart list and mobile-stack rows: the accessible name now starts with the visible text in visible order (guest or block reason, room, nights, source, status, price) with the date range after it, and the visible parts are separated by spaces so adjacent text no longer runs together (WCAG 2.5.3 Label in Name).

## 0.10.23

### Patch Changes

- [#9186](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9186) [`bf36aae`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/bf36aaefb237e47cf59d97583ebb23e963f2c66c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Slider Page Up and Page Down move by the same multiple of `step`, so the opposite page key returns to the previous value.

## 0.10.22

### Patch Changes

- [#9152](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9152) [`c6de55a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c6de55ad6e8396fb78fa44dea92d74303cf8e3a6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart reservation bars are reachable from the keyboard. One bar is in the tab order, and the arrow keys move between bars in a room and between rooms.

## 0.10.21

### Patch Changes

- [#9128](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9128) [`27eb176`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/27eb1769544e2352c6b24ceb4878dcb4ca2b5529) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Combobox drops text that was never chosen: blur, Escape, and Enter with no match restore the selected option's label, or clear the field when nothing is selected. Calendar and DateRange open an empty bounded grid on today clamped into min/max, and their month buttons and keyboard month jumps stop at that range.

- [#9124](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9124) [`4bc8ae7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4bc8ae776ccb0608ca195b48be318b5719b8d6f7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Timeline connector lines now run from each node to the next one. They used to stop at the end of the item's content, leaving a gap the size of the item spacing, and a short item (a title with no description) had no line at all.

## 0.10.20

### Patch Changes

- [#9087](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9087) [`6c42fe1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6c42fe187059e05e7fd9117491fc6aab5d68cc68) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ReservationList and TimeSlots now show a venue-local `YYYY-MM-DD HH:mm` (or ISO `T`) time text as a localized short date plus the locale's clock ("Oct 16, 9:26 AM") instead of the raw string.

- [#9093](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9093) [`ba98b61`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ba98b6142dc1e21dfdc21397b4d30bb66b6c5fdd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ReservationList catalog description now tells the model to copy each row's time as is, including the date the chat tool adds when bookings span several dates.

## 0.10.19

### Patch Changes

- [#9043](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9043) [`90f8d67`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/90f8d671c640779a551aadd03f99ac508b79ec1e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav brand link keeps a 24px minimum hit area (WCAG 2.5.8); it was 23px tall.

- [#9035](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9035) [`12d48db`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/12d48db647caea76e8e0d1a9a7ad8f027dc7089c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PinInput cells shrink to the container, so a 6-digit code stays inside a narrow card instead of painting past it.

- [#9050](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9050) [`5c9473d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5c9473d2ca7834856b57f6819741404ea48ac4f9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A default horizontal Divider keeps the md vertical margin, so compact is the smaller gap and a bare rule no longer sits flush against the next control.

- [#9044](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9044) [`17b97b0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/17b97b04e947284ef11b4f5d84e3513db2f7b1f0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Context menus open from the keyboard, and dismissing a focused toast returns focus instead of dropping it on the page.

## 0.10.18

### Patch Changes

- [#9025](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9025) [`3a2c247`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3a2c247fd1d88f51ddce98b44f7c0e80ad738666) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Footer links keep a 24px minimum hit area (WCAG 2.5.8); they were 20px tall.

- [#9031](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9031) [`24e909e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/24e909e91b47dd7f9b80539bb30c620cc2d9db47) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Table`'s scrolling wrapper is now `role="group"` instead of `role="region"` while it overflows. Every overflowing table shared the "Scrollable content" name, so a page with several tables failed axe `landmark-unique`. The wrapper stays focusable and labelled.

- [#9023](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9023) [`a3fe424`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a3fe4245e6cc738d37c0b4aa6bca6d93ce86d16a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Make `Table`'s horizontally scrolling wrapper keyboard-reachable while it actually overflows: it now gets `tabIndex={0}`, `role="region"` and the localized "Scrollable content" label (the same as `ScrollArea`), plus the focus ring. A table that fits adds no tab stop. Previously a table with no sortable columns that scrolled on a narrow screen could not be scrolled from the keyboard (axe `scrollable-region-focusable`).

## 0.10.17

### Patch Changes

- [#8933](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8933) [`f9562b0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f9562b0893340e1810c59771ef88fa577e821e77) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix the AvatarGroup "+N" overflow badge contrast inside dark surfaces (PageHeader): `.darkSurface` now also redefines `--rialto-surface-matte`, so the badge's light text no longer sits on a light matte background (1.4:1 before).

## 0.10.16

### Patch Changes

- [#8906](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8906) [`42749df`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42749dffffa674c94f5c166d463b2375ef0dc873) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Route every component CSS transition through the `--rialto-duration-*` tokens so a vibe can retime them. Literal `0.1s`/`0.12s`/`120ms` now read `fast`, `0.15s`/`150ms` read `standard`, and `0.2s`/`0.3s` read `slow`. A new test guards against literal transition times.

- [#8909](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8909) [`0dc8a29`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0dc8a29dd164b9009a46ecf3b13c8053cce95209) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Document that explicit `vibeOverrides` win over the reduced-motion adapter, and clarify that the `game` vibe's 100ms budget covers only the `fast` and `standard` durations.

## 0.10.15

### Patch Changes

- [#8805](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8805) [`60711c1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/60711c19694ad2dac60053c68fb63358ecc1ed08) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TimePicker opens its list when ArrowDown is pressed on the closed field, as it already does on click, Enter and Space. The list opens with the selected time active and focused, or the first enabled time when the field is empty. ArrowDown inside the open list still moves to the next time.

## 0.10.14

### Patch Changes

- [#8798](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8798) [`cf66498`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/cf664984f5a2fd77f47bfe732881833689d431a6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DatePicker can take a typed date, open on a chosen month, and puts focus on a day when it opens.

  - `editable` (off by default) lets a date be typed into the field: ISO `yyyy-mm-dd`, the locale's numeric order (`6/20/2024`), or a month name with a day (`Jun 20, 2024`). A date typed without a year is its next occurrence from today; a typed year needs four digits and must be 1000 or later. Text that is not a date, or a date that `min`, `max` or `isDateDisabled` refuses, stays in the field with a problem beneath it (`aria-invalid` and `aria-describedby`) and calls `onChange(null)`. An editable field opens its calendar on ArrowDown or from the calendar button rather than on a click in the field.
  - `defaultMonth` (on DatePicker and Calendar) names a date whose month the calendar opens on while the value is empty, such as the start date for an end-date field.
  - When the calendar opens, focus now lands on the selected day, or on today when nothing is selected, instead of on the previous-month button. This applies to every DatePicker, and to a Calendar placed first inside any rialto dialog, drawer or popover.
  - New message keys `enterDate`, `dateTooEarly`, `dateTooLate` and `dateUnavailable`, translated for es-MX and fr-CA.

## 0.10.13

### Patch Changes

- [#8700](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8700) [`9a1e867`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9a1e8677c9d42cf23d1f2057ad2b0eaf170a3513) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Select menus paint an opaque elevated surface in light and dark mode, so the options are readable over the fields they cover. Tables and data tables scroll inside their own frame when the columns are wider than that frame.

- [#8634](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8634) [`6204d5d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6204d5dc72ce426882f71ce3d21af34a4c898852) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Popover panels portal to the page so a transformed card cannot shift a date picker off its field or bury clicks under later content. Horizontal DataList rows keep a readable value width when the row is narrow, instead of collapsing the price to zero.

## 0.10.12

### Patch Changes

- [#8636](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8636) [`15fbe9c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/15fbe9c1c897453e91686d3a514b1bad8478321b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DatePicker's calendar paints an opaque surface and stays under the field on a phone. A month that is only a little taller than the space below the field scrolls inside the panel instead of flipping over the page title, and the panel no longer uses the translucent glass fill, so the page does not show through the dates.

- [#8637](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8637) [`699e916`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/699e916e7876f5566bd3b8f4dd5addac6eeee351) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Breadcrumb, pagination, steps, segmented control, and date range stay inside a narrow column. In dark mode the command palette and toasts paint an opaque elevated surface, and toasts stack in normal flow.

## 0.10.11

### Patch Changes

- [#8614](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8614) [`a0d7bd7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a0d7bd78211bb86680e0295f22ba6ff33854f258) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DropdownMenu opens from ArrowDown on a closed trigger and moves focus to the first enabled item, matching the WAI-ARIA menu button pattern.

- [#8621](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8621) [`dc76e6f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dc76e6f4e21ef38f37b13b974b0c1361c61bc511) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Close GlobalNav's mobile menu and desktop dropdown when the page is frozen or restored by the back-forward cache, so browser Back no longer leaves the menu open over the page.

- [#8623](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8623) [`a8b822b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a8b822bfd8a44e15455e1cb7e87623c7417d8469) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NumberInput snaps a committed value onto its step, so the default integer step rounds a decimal such as 3.7 to a whole number while a fractional step still keeps decimals. Select paints the error color on its trigger and hint when `error` is set.

- [#8638](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8638) [`a5bc3f0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a5bc3f0bd16d2e61396f2f689fe2ca191529cfbf) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Pagination no longer shows an ellipsis that stands in for a single page. Near either end of a long range (for example page 4 of 20), that page number is shown instead.

- [#8633](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8633) [`863dbbf`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/863dbbf23e33ad2dca0c462031523c3ff43011aa) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PageHeader accepts `--rialto-page-header-padding-block-start` so a shell can clear fixed chrome without shrinking the design padding. In dark mode the Combobox listbox paints the opaque elevated surface, including the empty "No results" row, instead of the translucent glass fill. Dialog's overlay carries `data-rialto-dialog-overlay` so a sticky header can sit beneath the modal.

- [#8639](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8639) [`8ab4f55`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8ab4f559291778a3147780c2112a56d9d96a699d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Clickable Steps stay in the tab order and put aria-current="step" on the current step. NavigationMenu Enter, Space, and click toggle an open dropdown closed. HoverCard gives a non-focusable trigger a tab stop so keyboard focus opens the card.

- [#8635](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8635) [`770e039`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/770e039a553f5ee3f278b35ee182c1f1ea2cd078) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tabs keep a long label row inside its column. When the labels are wider than the row, the list scrolls on its own instead of widening the page, and the gold indicator stays under the active tab.

- [#8625](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8625) [`540e5e9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/540e5e98f87dfa289e7b0484dfb4dd0db1e48801) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - PinInput shows digits typed into an uncontrolled field. Dismissible tags no longer layout-slide the chips that remain, which was dropping clicks aimed at them. Selectable tags expose aria-pressed.

## 0.10.10

### Patch Changes

- [#8605](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8605) [`2fe48e7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2fe48e7c9be1a0e704ba783c210784c041d54515) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Popover and Tooltip now stay inside the viewport ([#8569](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/8569)). The Popover panel is always placed by the trigger's viewport rect (viewport-fixed, in the Dialog layer inside a Dialog), flips above/below to the roomier side, clamps horizontally, and caps its height so tall content scrolls inside the panel. The Tooltip bubble is nudged back inside the viewport and wraps long text instead of clipping.

## 0.10.9

### Patch Changes

- [#8595](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8595) [`c12a876`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c12a876ed8f1f0f6eac6ecc9dd821d2de9f55a84) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Rich footer link columns size to their text, so the column group centres under the wordmark. A 140px minimum width was wider than a short column and left the ink left of centre.

## 0.10.8

### Patch Changes

- [#8511](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8511) [`0687154`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0687154baaf4cc1fab0eb6be2f49d8118e04e3a6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Calendar and DatePicker with no value open on the `min` date's month when `min` is after today, instead of a month where every day is disabled (for example a "To" field after a chosen "From").

## 0.10.7

### Patch Changes

- [#8516](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8516) [`ff6a7ab`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ff6a7ab7f8eafc925b1df7fb3c3805e147f30f69) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - SegmentedControl's sliding indicator now rounds its measured offset and width to whole pixels, so its edge no longer anti-aliases differently run to run with no visual change — the cause of a flaky `rialto-web-e2e` visual snapshot ([#8515](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/8515)).

## 0.10.6

### Patch Changes

- [#8459](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8459) [`5e562c6`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5e562c6daae8768bdf0b5f542cf9c54f226b7174) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add co-located `.catalog.ts` metadata for Skeleton, Drawer, Tooltip, Popover, PinInput, DropdownMenu, ScrollArea, and Handshake so the AI generator can place them. Metadata only — no component behavior changes.

## 0.10.5

### Patch Changes

- [#8442](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8442) [`e6dfac3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e6dfac34d1dc513587deb0a90abc7d6e8b7ee4d4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A11y audit iteration 9: fix two axe `color-contrast` failures in the open DropdownMenu. The destructive item text is now an error/primary-text mix (the dark-theme error hue was 4.26:1 on the elevated menu), and the shortcut hint on the hovered, focused or active row uses `--rialto-text-secondary` (tertiary was 4.07:1 on the recessed row).

## 0.10.4

### Patch Changes

- [#8340](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8340) [`0aea43b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0aea43b3304f54facf41d8992b5a729a39780131) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TextArea fills the width of its field, as Input does, instead of falling back to the browser's ~20-column default.

- [#8365](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8365) [`1e42660`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1e42660ec90d8648ff5dcfd61f57e2af45307d91) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Below 1024px, toasts no longer cover an open side Drawer's title and close button: they move to the bottom and sit above the drawer's footer, so its actions stay reachable too.

## 0.10.3

### Patch Changes

- [#8310](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8310) [`32881a0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/32881a06be6a62e29fcf5ea8ff6c2c5ca2a4aa9a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Popover takes `solid` to paint the opaque elevated surface instead of translucent glass, for a panel of form controls over a busy page.

- [#8248](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8248) [`ea9afa7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ea9afa7d18f4e796c47b8ef78edf279d3ab80377) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DateRange opens on the bounded month when today falls outside `min`/`max`, instead of a month where every day is disabled. NavigationMenu opens from Enter, Space, and ArrowDown, and Escape closes a menu that was opened by hover.

- [#8265](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8265) [`e0c92f9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e0c92f928b182d01efa03f1e29cc4701f2e39b49) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Navbar fills a sized frame and scrolls its link list, so the footer stays on screen. Spinner renders a `label` as visible text beside the ring. Flip-dot marquee and typewriter animations keep stepping after each commit. TapeChart stat chips and mobile day cards take `strings.reservationCountLabel`, so a locale override can translate the reservation count.

## 0.10.2

### Patch Changes

- [#8279](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8279) [`c45b0f1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c45b0f1025c8fa55df0c864e21e3c8627feee319) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A light theme island nested inside a dark ancestor keeps the light color tokens. Custom properties inherit, so a `data-theme="light"` scope previously painted with the surrounding dark palette.

- [#8246](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8246) [`977915f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/977915f9153d1fd38445f6a7a22732070a87dd75) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Toasts move beside an open end-side Drawer on screens 1024px and wider, instead of covering its title and close button (top placement) or its actions (bottom placement). The Drawer panel carries `data-rialto-drawer="<side>-<size>"` for this.

## 0.10.1

### Patch Changes

- [#8210](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8210) [`d2e9416`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d2e9416c9a7a22136d54b9cb2f44c098e66f93d1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav Home is current only on the marketing index when `currentPath` is passed, and DepartureBoard scales its flap row to the container instead of scrolling it.

- [#8212](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8212) [`59a9cfa`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/59a9cfab5cde807ea4c410eb3156fb3d5aeb554f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DataList values wrap inside the row instead of painting past the card, including a run of letters with no soft-wrap opportunity. GlobalNav's mobile menu can be controlled so a page can close it when another overlay opens.

- [#8219](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8219) [`3fb1235`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3fb1235d5b4ec630883d0497b2eb04d095bf226d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart day labels stay on the YYYY-MM-DD calendar day in every time zone, and the grid stops at the last dated column.

## 0.10.0

### Minor Changes

- [#7972](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7972) [`ea52e9b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ea52e9b13f57d6c72eb11d43230420376334de1e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ToastProvider` accepts `placement` (`"bottom-end"` default, or `"top-end"`) so apps can keep toasts off a primary action anchored to the bottom edge.

### Patch Changes

- [#8052](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8052) [`7fd9c61`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7fd9c616cef68fe3f74dcb1192110ae8d62cbc32) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A click on the CommandPalette panel outside its search input (the search icon, a group label, the footer) now keeps focus inside the palette. Focus used to fall to the document body, where keys could not reach the palette and a page could take focus back behind it.

- [#7996](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7996) [`dd6a0cd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dd6a0cd9429e4b37a7870aa864f063baddf6594b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dialog now stacks above Drawer. A confirm opened beside a Drawer (such as "Discard your changes?") sat underneath the Drawer's overlay, so its buttons could not be clicked. The overlay order is now Drawer, Dialog, CommandPalette, Select menu, Toast, so a command palette opened while a Dialog is up, a Select menu inside a Dialog and a Toast all stay on top.

- [#8085](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8085) [`f87aed0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f87aed0154118fb4d90165c9288496998e55b506) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Combobox`, `Autocomplete` and `DropdownMenu` no longer clip inside a `Dialog`: they lift their list into the dialog's layer and place it by the trigger's viewport rect, flipping and capping to the room available. A Dialog-hosted `Popover` now clamps every placement into the viewport and re-caps its height when its content grows after opening.

- [#7998](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7998) [`36ade63`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/36ade637fd4df05bfb4a9cbce99708abfba9c694) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Dialog panel is now opaque in light and dark (it used the translucent glass recipe, so content behind it ghosted through). A long dialog scrolls its body, description included, while the title and footer stay in view, and short viewports (down to the 320x256 reflow size) tighten the chrome so the footer stays reachable. An overflowing body is a keyboard-focusable region; one that fits adds no tab stop. A Popover opened inside a Dialog (DatePicker, DateRangePicker, TimePicker) now renders in the dialog's layer, flipping to the roomier side, so the scrolling body no longer clips it.

- [#8153](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8153) [`4987cd5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4987cd55c78c93964e1883293a6d2f0e8b154874) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A Popover opened inside a Dialog (DatePicker, DateRangePicker, TimePicker) now paints the opaque `--rialto-surface-elevated` in light and dark, with no backdrop blur. The translucent glass fill let the dialog body and scrim blend into the text's background, so a DatePicker's weekday row failed axe `color-contrast` ([#747070](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/747070) on #efeeec, 4.21:1). A Popover on a plain page keeps its glass surface.

- [#8025](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8025) [`29379c3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/29379c34e90f5a68ab580fd7c008796e9948aa0b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - An overlay that mounts already open (Drawer, Dialog, Popover and the other `useReturnFocus` users) no longer loses focus to its trigger under React StrictMode. StrictMode replays the mount effects, and the first pass's pending focus restore then pulled focus out of the overlay and back to the element that opened it. A re-run before the restore frame now cancels it and keeps the original trigger, so closing still returns focus there.

- [#8124](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8124) [`70d7c83`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/70d7c831480f7e35c442cd0d048f13937a5e66ae) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Three accessibility fixes. ImageUpload: the empty tile is named from its visible "Add image" text (plus the label), the error overlay renders outside the tile, and the preview tile is no longer a `role="button"` wrapping the Replace button. Because the tile is now named from `addImage`, the `uploadImage` message key is removed from `RialtoMessages` and the built-in locales; a locale object that still sets `uploadImage` now fails typecheck with an excess-property error, so delete that line. Dialog takes a `role` prop (`"dialog"` | `"alertdialog"`), and a destructive ConfirmDialog is now `role="alertdialog"` (the default variant stays `dialog`); a generated Dialog forwards `role` too. Form: an error the Form's assertive summary already carries is no longer announced a second time by its field, so one error is announced once and stays visible and linked through `aria-describedby`. A field error the summary does not carry (set by the server, raised on blur, or after a valid submit), a field used outside a Form, and every field in a Form with `showErrorSummary={false}` still announce their own error.

- [#8077](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/8077) [`b8c73fa`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b8c73fa9a0f67a0be02ac99786e08dae7b198983) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Select` keeps its open list inside the viewport: it flips above the trigger when there is more room there, and shrinks its max height to the space available, so every option stays clickable for a low trigger.

## 0.9.5

### Patch Changes

- [#7910](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7910) [`e6d2411`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e6d241134ec347a1e2ce458294159313b1f1be4b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - BarChart scales a k/m/b suffix only when it directly follows the number (optionally after one space) and is not the start of a word. "5 per week" and "12 kg" read as 5 and 12, while "$20k", "12 k" and "$3.4M revenue" still scale.

- [#7913](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7913) [`2637138`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/263713898dc271ab10f8830ca6a194c633de3dff) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - CommandPalette moves focus into the search input on open via the documented mount-guard-ref `useEffect` pattern instead of `requestAnimationFrame`, matching Calendar/DateRange/TimeList. No behavior change; the search input still receives focus when the palette opens.

- [#7907](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7907) [`083fbaa`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/083fbaa093622694fdf83a735aa6a3fe6a561fa3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Drop a repeated month that is only the suffixed spelling of another point. Ignore a k/m/b suffix only when that written number matches a plain point in the same series, so $40 beside $20k still scales by the suffix.

- [#7883](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7883) [`eaa1c66`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eaa1c669de429e7ad17ba8ffc9352c5c9da00172) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Draw BarChart bars below a zero line when values are negative, and skip bars for NaN, null, and non-finite numbers; values such as "12 tickets" still read by their digits. Portal a nested Dialog beside the outer panel so it is not trapped inside it, while every Dialog stays inside its RialtoProvider subtree and keeps its vibe and `dir`. Let the app bar grow and wrap instead of clipping its actions.

- [#7917](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7917) [`7e8e5c8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7e8e5c870be2f6560f35ff14e4fb0afd13f0ce17) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NumberInput keeps what you type and clamps to min/max when the field commits, instead of on every keystroke. Stepper buttons and arrow keys still clamp immediately.

## 0.9.4

### Patch Changes

- [#7841](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7841) [`54dd08b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/54dd08ba3b329b6a880d5d01367fc9d980dddc20) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav takes an optional `menu` prop: a dropdown of same-site links after the app links, with arrow-key navigation, Escape to close and return focus, `aria-current` on the trigger when an item is current, and a labelled group inside the mobile menu.

## 0.9.3

### Patch Changes

- [#7850](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7850) [`2b0afd8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2b0afd8929f78d4c20c7b48b2ff7f374db838bfa) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NeonSign: add `shape` (`classic` | `swoosh` | `boxed` | `vertical` | `arrow` | `banner` | `vintage`) and `tone` (`{ word, frame? }` from the new `--rialto-neon-*` tokens). Defaults render the existing classic sign unchanged. New `neonSignLead` locale key for the banner's decorative script line.

- [#7849](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7849) [`1281dd9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1281dd9f56913f6c224f59819b68cb4b64440449) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Overlay focus audit ([#7803](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/7803)). `useFocusTrap` now skips hidden, `inert`, `display: none`, `input[type=hidden]` and `tabindex="-1"` controls when choosing the initial target and the wrap ends. `Popover` no longer lands initial focus on its Close button. `DropdownMenu` and `ContextMenu` close on Tab and let focus move on instead of staying open (and the return-focus restore no longer pulls it back; `useReturnFocus` now returns a `skipRestore` function for that). `NavigationMenu` returns focus to its trigger on Escape.

## 0.9.2

### Patch Changes

- [#7837](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7837) [`339f1b8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/339f1b8881cdedf23e51cf63afb9cea9afd63c18) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - BarChart bars now round with `--rialto-radius-sharp`; the previous `--rialto-radius-sm` is not a token, so the radius was dropped.

- [#7815](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7815) [`2ff5d7a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2ff5d7af05224c1ffef827c8dc7ab885e897171f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NeonSign breathe and Handshake shuttle now stop after 4.8s, and Ferrofluid drifts for a single pass of at most 5s (`speed` now sets 5s, 4s or 3s) before resting, instead of looping forever (WCAG 2.2.2). Reduced-motion behaviour is unchanged.

- [#7838](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7838) [`66bf811`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/66bf811417e3020f5c9aeaa6d40d26c17152cd47) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the `translateY(-1px)` hover lift from Button's primary and secondary variants. It was previously masked by the framer hover boop; once that went, a pointer resting on a button's bottom edge made it flicker between hovered and unhovered forever (never "stable" to Playwright). Hover is colour and shadow only.

- [#7816](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7816) [`83a8ef7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/83a8ef775cc2b5a2391e01daa385643e36fbc953) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - CommandPalette now enters and exits on opacity only. The panel no longer scales and slides on a spring each time it opens, per the motion policy for 100+-per-day interactions. Reduced-motion behaviour is unchanged.

- [#7826](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7826) [`3e3846d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3e3846d36e843c23d143581467a815621ddcefb6) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Make the unused `FOCUS_TRAP_SKIP_INITIAL_ATTR` constant in `useFocusTrap` module-private.

- [#7801](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7801) [`aa5d940`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/aa5d9404075104ed7d1cae0ee05ef59971511746) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useFocusTrap` re-queries focusable elements on every Tab instead of caching them at open, so controls added, removed or disabled while a Dialog/Drawer is open no longer let focus escape. Tab or Shift+Tab with focus already outside the panel now pulls it back inside.

- [#7807](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7807) [`ec6ac5b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ec6ac5bb61fadcdb3438f4b6f60e6fe9924d0ae3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav: accept `currentApp="gen"` for the Gen app, which has no link of its own in the nav.

- [#7827](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7827) [`df70222`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/df702229413b0ab5dcf3d2712a7a08c53bc15631) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add BarChart for short trends, and allow Checkbox labels up to 80 characters so a full sentence such as a terms agreement is not cut off.

- [#7824](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7824) [`1a3b2da`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1a3b2dadf2ffd70bb81f4701c3fcc10bdb347fc2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Stop exporting internal helpers that nothing imports (Calendar's `toIsoDate` re-export, TapeChart date math and default-string helpers, SilkFlow and WatchLoader internals). No public API change.

- [#7819](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7819) [`3594209`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/35942092dfc351b089ef29b57a1e230cb8f47e41) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Remove the hover scale ("boop", 1.03) from Button, Toggle, Checkbox, Pagination, SegmentedControl and Tag, per the motion policy: hover on high-frequency controls is colour/opacity only. Press scale is unchanged. Toggle gains a border-colour hover state; the others already had one.

- [#7817](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7817) [`4966751`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/49667512ad2913e1d9949a55ab96f4765fd3fb53) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Follow the motion policy on entrances: PinInput, Tag and the Checkbox and Radio marks now start at scale 0.9 or above instead of 0.6, 0.8 and 0. Toast fades in on the `precision` preset with an 8px lift (scale 0.96) instead of springing in from 80px away; its exit is likewise shorter. Reduced-motion behaviour is unchanged.

## 0.9.1

### Patch Changes

- [#7755](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7755) [`6af871b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6af871b9efe667a897fcc7bf64992806557923ca) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Drawer's close button is 44px square on touch (`(pointer: coarse)`) devices, meeting the minimum target size; mouse and trackpad users keep the compact 28px button.

- [#7798](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7798) [`9c24507`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9c2450793b14b94d58cb6a2ecea5d312b643a43e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Widen the `framer-motion` peer range to include `^14.0.0`, so consumers on 14.x no longer get a peer warning. Rialto's own tests and typecheck run against 14.6.

- [#7741](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7741) [`7061edd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7061edd590c8643de69d5a4e36a8a101a70596b9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Popover no longer dismisses on a press inside a descendant portaled to `document.body` (such as a `Select` listbox), so mouse picks in a Select inside a Popover now register. `useDismiss` gains an optional `isInside` predicate.

## 0.9.0

### Minor Changes

- [#7598](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7598) [`36f7c91`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/36f7c91380c1fc3440d80dc12c9fcb5245b2bde9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Calendar` takes an optional `getDateLabel(iso)` that supplies a day's accessible name (for example why a date is closed). Days it returns nothing for keep their number as the name.

### Patch Changes

- [#7538](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7538) [`0e9fb02`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0e9fb02122d6525af5ed77bc64334709c31cbf91) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ReservationList and TimeSlots catalog descriptions tell a generating model to copy the venue-local `HH:mm` time as is, since the element now writes it in the locale's clock. ReservationList's rows now share one subgrid, so a dated time such as "Fri Oct 16, 7:30 PM" stays on one line and every row stays aligned.

## 0.8.7

### Patch Changes

- [#7533](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7533) [`464215c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/464215cad657d1f6774a5386f71d7f694fb77b5f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ReservationList and TimeSlots show a bare 24-hour `HH:mm` time in the active locale's clock ("8:30 PM" in en-US, "20 h 30" in fr-CA). Already-formatted display text is unchanged.

## 0.8.6

### Patch Changes

- [#7466](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7466) [`eeb5bfa`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eeb5bfaf9010a7354e4f93d4844498899cae68a4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add the locale words the upcoming reservation, open-times and guest chat elements render — `partyOf`, `visitCount`, `reservationStatus`, `guestRisk`, `walkIn`, `noOpenTimes` and the list names `reservations`, `openTimes`, `guests` — in every locale, plus an internal status and risk normalizer.

- [#7475](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7475) [`953f3b9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/953f3b9e7839612b003f5f0fdbe227bce436eaf1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add GuestCards, a display-only stack of guest cards (name in the display face, localized visit count and risk word in its tone, tags in a wrapping row; never contact details, notes or spend), with a catalog meta for generative UI.

- [#7471](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7471) [`b2ba512`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b2ba512e281b4783d90995c1a8a6f53e8cc64630) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add ReservationList, a display-only list of bookings (time, guest or Walk-in, party size and status word in its tone), with a catalog meta for generative UI.

- [#7474](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7474) [`8bb548c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8bb548ca7bfeb8cc5ef7ad2b8c4b7bd329abf721) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add TimeSlots, a display-only list of open times for one date and party size (a date line over static Tag-look labels that wrap, or a localized "No open times" line), with a catalog meta for generative UI.

- [#7469](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7469) [`4150f46`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4150f46c4085354805add0c707c7f3e1318d5cf5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Timeline: timestamps now share one column as wide as the longest of them (capped at a third of the Timeline, wrapping past that), so a long timestamp such as "March 14, 2025" no longer runs under its event dot. Short timestamps keep today's 64px (48px compact) column. The catalog description now names only a guest's visit history.

## 0.8.5

### Patch Changes

- [#7456](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7456) [`85b7783`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/85b77836f02a2f357d14af95cd8f5e3eff413521) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add catalog metadata for Stat, Timeline, Tag and StatusLED so generative UI can offer them.

- [#7460](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7460) [`ce18386`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ce18386e8c02235455f8bb252b48a264f161afd3) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Text and Badge catalog metadata declare a string `text`/`label` prop so generated UI can give them words.

- [#7462](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7462) [`1b7ad23`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1b7ad23fbcd9a485b0d9a3c230a9eb79b1e338d4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Text and Badge catalog metadata require their words; Timeline events tolerate a missing title.

## 0.8.4

### Patch Changes

- [#7448](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7448) [`e8947c2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e8947c2b7dfc1201cb7d4f33bd2c11028e98d239) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: cancelling a proposed action now marks the proposing reply ("Cancelled. Nothing was changed.") and sends that outcome with the next request, so the model stops re-asking. Adds the `actionCancelled` locale key and an optional `note` on `ChatMessage`.

- [#7447](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7447) [`a3d6e46`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a3d6e468932c881bf83d9b0a0b40f5a52d2d81ae) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: the confirm bar no longer title-cases its label with CSS, which mangled host-supplied and translated titles ("Seat A Walk-In"). The raw fallback title is now sentence case.

- [#7445](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7445) [`a8e0a56`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a8e0a5688e14cf02b59a6590d1cc20a9a2b3c0a5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: add an optional `describeAction` prop so the host app can present a pending write in the confirm bar (a title and labelled values) instead of the raw tool name and input. Exports the `ActionDescription` type.

- [#7441](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7441) [`0519590`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/05195903bec635014e669e295e49da348d097b0b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: offer starter `suggestions` on an empty conversation, keep the newest message scrolled into view, show the typing indicator on every turn, swap Send for a Stop button while a reply streams, and preserve line breaks in replies. Adds the `stop` and `chatSuggestions` locale keys.

- [#7439](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7439) [`e50ac66`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e50ac6617c1cb444ace0dbffe0b3fc519e6a1ece) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel: add an optional `requestContext` prop whose fields are merged into every chat request body, so a host app can send context such as the selected venue and its time zone.

## 0.8.3

### Patch Changes

- [#7417](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7417) [`eee4a17`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/eee4a17189a99a3cf2557b286770a53ad6ff6c50) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel now invokes registry components with json-render's ComponentRenderProps contract ({ element, children, emit, on }) instead of spreading raw props, and nests streamed elements by their children ids (with a cycle guard). Previously every catalog registry component crashed or rendered empty in the chat drawer.

- [#7416](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7416) [`7f76d0e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7f76d0ed34562187d87b0c7238af10468b3455af) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel's confirm now sends the confirmed action's toolName and toolInput, matching the gen-agent server's new confirmation gate, which executes exactly the input the user approved (at most once) instead of running write tools before confirmation.

## 0.8.2

### Patch Changes

- [#7411](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7411) [`996a9ab`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/996a9ab681b474138020f58754f222652a22d51d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tag: selected state uses `--rialto-text-on-accent` text so it meets WCAG AA 4.5:1 contrast in light and dark themes.

- [#7407](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7407) [`c67f643`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c67f64308d20e8f029901ebe0be210a0fc64a64f) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart: a bar's accessible name now always contains its visible text (title and price), fixing the axe `label-content-name-mismatch` finding (WCAG 2.5.3).

## 0.8.1

### Patch Changes

- [#7335](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7335) [`3585ad6`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3585ad6a9bdc68a7925fd303d0d09d8fefb49afe) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - MasterOverride: the safety cover button's accessible name now starts with its visible text, fixing the axe `label-content-name-mismatch` violation.

## 0.8.0

### Minor Changes

- [#7115](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7115) [`02dc742`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/02dc7421767b6eec3c4d83b67bcec86fb44b2599) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` now takes a required `stream` prop (`ChatStreamFn`) instead of importing `@mbe/api-client/streaming`, so it resolves for registry consumers. Rialto exports `ChatStreamFn` and `ChatStreamRequest`; pass `streamNDJSON` (or any `(request) => AsyncIterable<unknown>`) as `stream`.

### Patch Changes

- [#7108](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/7108) [`afdcc9f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/afdcc9fff8166f5c5d31e31b5d4b3de660647ce5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Localize built-in strings that were English literals inside conditionals: the ThemeToggle accessible name, Form's error-summary count, TapeChart's reservation counts and default labels, DataTable's per-row checkbox name, PinInput's completion announcement, ChatPanel's no-reason tool denial, TextArea's character counter and Combobox's result count. Each now resolves from `RialtoMessages` (new keys include `switchToLightMode`, `switchToDarkMode`, `fieldsNeedAttention`, `reservationCount`, `selectThisRow`, `codeComplete`, `notAllowed`, `characterCount`, `resultsAvailable` and the nested `tapeChart` group), with es-MX and fr-CA values; en-US text is unchanged and TapeChart's `strings` prop still overrides its defaults. The per-locale bundle budget rises from 1.5 kB to 2.2 kB brotli, because TapeChart's default strings moved into the locale dictionaries (about 0.5 kB per translated locale); each locale is a lazily imported subpath, so only consumers that import it pay for it.

## 0.7.1

### Patch Changes

- [#6883](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6883) [`bc9d76d`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/bc9d76d1a7f22c51a068b22bc2faf2e9b25cc5ac) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A11y audit iteration 6: fix axe `color-contrast` failures. Pagination's active page now uses `--rialto-text-on-accent` instead of white on the gold fill, the accent Divider label is a darkened accent mix that clears 4.5:1, and DataList labels on striped rows use `--rialto-text-secondary`.

## 0.7.0

### Minor Changes

- [#6865](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6865) [`3240235`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3240235b7573e7e84bc5c6403ec817db570b6753) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DropdownMenu: add `side` prop (`"bottom"` default, `"top"`) so menus whose trigger is pinned to the bottom of a container can open upward instead of being clipped or covered.

### Patch Changes

- [#6868](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6868) [`dba88e3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dba88e32e946855173c33d688eeadd41c2419388) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - DropdownMenu: the open menu is now opaque in the light theme too (it used the translucent glass surface, so content behind it showed through).

## 0.6.6

### Patch Changes

- [#6823](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6823) [`34f155b`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/34f155bde5eddf5e5236bbe3ae5567595800b525) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Input: stop hiding the `endIcon` slot with `aria-hidden`, so interactive end content (for example a password show/hide button) stays reachable by assistive technology. Decorative icons remain hidden through the icon component itself.

## 0.6.5

### Patch Changes

- [#6741](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6741) [`42f8107`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/42f81075f4040b25179c7db270136bb41928c746) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - GlobalNav accepts an optional `labels` prop so a consumer can localize the app link labels; omitted apps keep the English defaults.

## 0.6.4

### Patch Changes

- [#6724](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6724) [`7d05cdc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7d05cdca51e47bf63ae20d0b251eba1998f228a9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tag, Combobox, Autocomplete, Select, Input, TextArea, PinInput, Avatar, Chalkboard, DataTable, Table, ErrorBoundary, CommandPalette, ChatPanel, Footer, MasterOverride, Spinner and the TapeChart list views now read their built-in text from `useRialtoLocale()`. With no `RialtoLocaleProvider` the English output is unchanged. Rialto lint now enforces `no-literal-ui-strings` across all of `src/`.

## 0.6.3

### Patch Changes

- [#6722](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6722) [`b32c622`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b32c622d6a4ce67f64a34223a77a86f928370f51) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NeonSign: the unlit (closed) tube now uses `--rialto-text-secondary` instead of `--rialto-border`, so its text meets WCAG AA 4.5:1 on the recessed housing in both themes. PageHeader: add an optional `breadcrumbLabel` prop to name the breadcrumb `<nav>` so a page with several headers keeps unique landmarks. Defaults to the localized "Breadcrumb" — existing consumers see no change.

## 0.6.2

### Patch Changes

- [#6707](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6707) [`e4e8624`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e4e862425c2d79770574d0ece880bcb5f718024a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add an optional `ariaLabel` prop to `Pagination` so a page rendering more than one instance can give each `<nav>` landmark a distinct accessible name, satisfying axe's `landmark-unique` rule. Defaults to `"Pagination"` — existing consumers see no change.

- [#6693](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6693) [`a262b52`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a262b52f3ca0ca1e6c38d17df2df7db332e8e6fb) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Navigation a11y (audit iteration 5): Breadcrumb hides its collapsed "…" placeholder from the list, collapses correctly at `maxItems={1}`, and now forwards rest props to the `nav` (a consumer `aria-label`/`aria-labelledby` overrides the default "Breadcrumb"). Pagination renders its controls as a list and moves focus to the current page when Next/Previous becomes disabled.

- [#6591](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6591) [`5c53ebf`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5c53ebf86614e1beb6c3199d38ed55da113cec10) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add `RialtoLocaleProvider` and `useRialtoLocale()` (from `@mattbutlerengineering/rialto/providers`), plus optional `locale` and `messages` props on `RialtoProvider`, for localizing Rialto's built-in text (ADR-028). The hook never throws: with no provider it returns en-US messages and an `undefined` locale, so existing consumers see no change.

- [#6591](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6591) [`5c53ebf`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/5c53ebf86614e1beb6c3199d38ed55da113cec10) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Ship Rialto's built-in text for en-GB, es-MX and fr-CA as subpaths — `@mattbutlerengineering/rialto/locales/en-GB`, `/locales/es-MX`, `/locales/fr-CA` — each typed `RialtoMessages`, for `RialtoProvider`'s `messages` prop (ADR-028). Also fixes missing type declarations for `useRialtoLocale` / `RialtoLocaleProvider` from `./providers`.

- [#6710](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6710) [`aa8eeb2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/aa8eeb22538b0833f09cad63def7272c94303c92) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Pagination, Calendar, DateRange, DatePicker, DateRangePicker, TimePicker, NumberInput, Breadcrumb, Steps, Timeline, Sidebar, NavigationMenu, GlobalNav, Navbar, Skeleton, ScrollArea, ImageUpload and Odometer now read their built-in text from `useRialtoLocale()`, and the context locale is the `Intl` fallback for the date, time and number components when no `locale` prop is given (an explicit `locale` still wins). With no `RialtoLocaleProvider` the output is unchanged. Pagination also announces page changes through a polite, visually hidden live region ("Page 3 of 20").

  Additive and backwards compatible: DropdownMenu item `label` and Select option `label` now accept any `ReactNode` (strings still work), so consumers can wrap endonyms in `<span lang>`. Select options gain an optional `textValue` used for type-ahead; it is derived from `label` when that is a string, and a node `label` with no `textValue` is skipped by type-ahead.

- [#6689](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6689) [`2bec613`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2bec613c0e6eb9e85aa2143bdd984f8a139b3667) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Alert, Banner, Toast, Dialog, Drawer, Popover, HoverCard and ConfirmDialog now read their built-in text (dismiss/close labels, fallback accessible names, ConfirmDialog default button labels) from `useRialtoLocale()`. With no `RialtoLocaleProvider` the English output is unchanged.

## 0.6.1

### Patch Changes

- [#6658](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6658) [`b2f41f7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b2f41f742115a9230e4e6f5067a43a71d8c088a2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Navbar: name the root nav landmark (new optional `label` prop, default "Main navigation"; consumer `aria-label`/`aria-labelledby` still wins) and link each submenu toggle to its submenu via `aria-controls` while expanded.

- [#6656](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6656) [`2dac532`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2dac5322511edd85f9690a5762238e2074bf9f54) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Sidebar: render each section as `role="group"` labelled by its section label via `aria-labelledby` (omitted when unlabeled or collapsed).

## 0.6.0

### Minor Changes

- [#6460](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6460) [`4f53875`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/4f53875d6a24874f289430fa5282bcaadc697700) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Combobox now closes its listbox on Tab. `useCombobox` gains an additive `inputMode: "input"` (plus `wrap`) so text-input comboboxes share one keyboard handler: opens with nothing focused, leaves Space and printable keys to the input, skips disabled items, and closes on Tab/Escape. Combobox and Autocomplete use it; ArrowDown/ArrowUp on a closed Combobox now open with the first/last enabled option highlighted (previously nothing was highlighted), and on a closed Autocomplete they open on the first/last item. Home/End stay with the input caret in input mode (Combobox still uses them to jump within the list). The default button mode is unchanged.

- [#6471](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6471) [`7d8c84f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7d8c84fea5fe57dc14f7e90c6f89681857adbb9a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `RialtoProvider` can now own theme persistence. Pass `persistTheme` and it reads the stored preference (one `THEME_STORAGE_KEY`, shared across tabs), follows the OS color scheme live while the preference is `"system"`, and exposes `{ preference, theme, setTheme, toggleTheme }` to descendants through the new `useTheme()` hook. Apps no longer need to call `useThemeState()` themselves and pass the result in. `useThemeState` stays exported.

- [#6450](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6450) [`179cce4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/179cce43c1d6fbcf8235391e5bb81ebbc8c646ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useThemeState` now tracks the OS color scheme live: a stored `"system"` preference follows an OS dark-mode switch without a reload (previously it resolved once and never updated). The preference is held in a `useSyncExternalStore`-backed store, so every hook instance (and other browser tabs) share one value. Adds `THEME_STORAGE_KEY` so apps stop copying the `"mbe-theme-preference"` literal. `resolveTheme` is unchanged but remains a non-reactive snapshot; pass the raw preference to `RialtoProvider`'s `theme` prop instead.

### Patch Changes

- [#6358](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6358) [`31559e9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/31559e9a47c8a0d210dbbd0cd4ab86d5e448824a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A11y audit iteration 3: Popover and DropdownMenu triggers now fire the consumer's `onClick` on keyboard activation; DropdownMenu links trigger and menu with `aria-controls`/`aria-labelledby`; Tooltip merges (rather than replaces) a consumer's `aria-describedby` and skips Fragment children.

- [#6555](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6555) [`b36701e`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b36701ee4fbe5aac48d6f84f8599bd720d0f372d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - a11y iteration 4: Tabs and Collapsible/Accordion no longer emit dangling `aria-controls`; Tabs routes `aria-label`/`aria-labelledby` to the tablist; Tabs and SegmentedControl keep a keyboard tab stop when the selection matches nothing.

- [#6434](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6434) [`43f4549`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/43f454916a279bfd7b74c520f0b365040913a92e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix `AvatarGroup`'s "+N" overflow badge: it had no accessible name (a bare `<div aria-label>` with no role is prohibited from naming per ARIA, and its only text was `aria-hidden`) and its badge text failed WCAG AA contrast against the matte background. The badge now renders `role="img"` and uses `--rialto-text-primary` for its text color.

- [#6553](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6553) [`483b9c2`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/483b9c2b04c193f396f9c3477b73cafc0498f527) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - ChatPanel now surfaces `permission_denied` events (a blocked-tool alert) and `tool_status` events (a status line naming the running tool) from the chat stream instead of ignoring them. `useChatStream` returns the new `activeTool` and `permissionDenials` fields.

- [#6476](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6476) [`c2968b7`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c2968b70d49b82933f7c1b602ce672a2fd8377ef) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useCombobox` in `inputMode: "input"` no longer calls `preventDefault` on Enter when the list is open but no option is focused, so Enter submits the surrounding form per the ARIA APG editable combobox. This affects Autocomplete and direct `useCombobox` input-mode consumers; Combobox handles open + Enter itself and is unchanged. Enter on a focused option still commits and prevents default.

- [#6490](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6490) [`9068217`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9068217728fb31b616dde5da03611d29d15aa1e5) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useCombobox` in `inputMode: "input"`: ArrowUp on an open list with no option highlighted now moves to the last enabled option (ArrowDown still moves to the first), instead of doing nothing. Matches the closed-list behaviour and the ARIA APG.

- [#6542](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6542) [`87b1d68`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/87b1d683d1bb8c528be11e6a374749427c0207f2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `CommandPalette` no longer drops items whose `group` is missing from the `groups` prop. `groups` now controls order only: listed groups render first, and any other group that has items is appended after them.

- [#6419](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6419) [`3b2f1f3`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3b2f1f39af26f3bcd51d44551aadf1d2fb9f34ca) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - fix: one Escape now closes only the topmost open overlay. `useEscapeKey` keeps a module-level overlay stack, so a Dialog over a Drawer, or a Popover inside a Dialog, no longer both close on a single keypress; the next Escape reaches the layer beneath. Hook signature unchanged.

- [#6472](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6472) [`c6b1654`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c6b1654bd75e34e36395cef019384bdcf0677879) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Table renders a column's `ariaLabel` as visually-hidden text inside the `<th>` when `header` is empty, so axe's `empty-table-header` rule (which needs text content, not `aria-label`) passes. Visible layout is unchanged.

- [#6544](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6544) [`8860d89`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/8860d89b8b342ff839c9b07b0346f22835fa0ef0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Toast catalog metadata is now `include: false`: it has no declarative renderer, so the AI catalog prompt no longer offers it.

## 0.5.1

### Patch Changes

- [#6333](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6333) [`e29fefc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e29fefc09fa01d9441566f05111965848d1d3624) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Finish ADR-025: Avatar, DepartureBoard, Ferrofluid, Handshake, NeonSign, SilkFlow, SplitFlap, WatchLoader and `useScrollReveal` now read reduced motion from `useMotionPreset().reduced` instead of framer-motion's `useReducedMotion()`, and `useBoop` takes its spring from the preset rather than the deprecated `boop` token. `useDeviceContext` now reads the device on its first render, so reduced-motion users never get one commit of the animated path. Full-motion behaviour is unchanged.

## 0.5.0

### Minor Changes

- [#6328](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6328) [`a86c3a4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a86c3a4bda582ab04f8c5f87cd6be8a43b1d9e6e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `useMotionPreset()` now owns reduced motion and boop (ADR-025). It returns two new fields — `reduced` (the one `prefers-reduced-motion` signal) and `boop` (a ready `whileHover` target, at-rest under reduced motion) — and 38 components and hooks now resolve their transitions, boop hover, and reduced-motion check through it instead of importing `tokens/motion` statics or calling framer-motion's `useReducedMotion()`.

  Behaviour change: under reduced motion, Popover, DropdownMenu, ContextMenu, HoverCard, ToastAnimated, and AnimatedTag now transition in zero time (previously 0.1s), and Button/Dialog's previously ungated `precision` transitions are instant too. The `boop` and `reduced` exports of `./motion` are deprecated in favour of `useMotionPreset()`; nothing is removed.

## 0.4.2

### Patch Changes

- [#6324](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6324) [`30f6f21`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/30f6f2128ca3058339990e93a9de98c0e4ad521b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix axe-serious findings on `TapeChart` and `SegmentedControl`: unselected `SegmentedControl` segments now use `--rialto-text-secondary` (was tertiary, 4.07:1 on the recessed track), checked-in `TapeChart` bar metadata uses primary text (was 4.33:1), and the horizontally scrolling `TapeChart` grid is keyboard-focusable.

## 0.4.1

### Patch Changes

- [#6309](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6309) [`638ea70`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/638ea70420ed12edf417e1ef4c7f8b24d6957bc4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional `ariaLabel` to `Table` column definitions, giving a visually empty header (e.g. a trailing actions column) an accessible name.

## 0.4.0

### Minor Changes

- [#6298](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6298) [`78a3a5a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/78a3a5abe633016405619a4d20fc1d8f36b799f9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Add optional controlled `open` / `onOpenChange` props to `Popover` (uncontrolled behaviour is unchanged). `DatePicker`, `DateRangePicker` and `TimePicker` now close via controlled state instead of remounting the popover.

## 0.3.4

### Patch Changes

- [#6262](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6262) [`bc4f92c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/bc4f92cc20e3fade846d19c1acc7d6c5837a8f9a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tag `error` variant: deepen text color toward `--rialto-text-primary` so it meets WCAG AA 4.5:1 (axe color-contrast) in light and dark themes.

- [#6271](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6271) [`58903c5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/58903c5e9a4f89fe5af8f63bd15f2543fa426253) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Tag: keep the variant tint on hover for interactive error/success tags so text stays at 4.5:1 contrast (was surface-matte, 4.2:1 in dark).

## 0.3.3

### Patch Changes

- [#6251](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6251) [`c4b91d4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c4b91d4debcbb81bb399a9e293ca063eefd195ce) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Footer: add `linksLabel` prop (default "Footer links") so the rich variant's link-columns nav can be given a unique accessible name when several footers share a page (axe `landmark-unique`).

## 0.3.2

### Patch Changes

- [#6237](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6237) [`8332525`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/83325253c2686eddb9cb2c98a04f2aaaac282d14) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - NavigationMenu: keep the dropdown open when keyboard focus moves from the trigger into the panel (previously the trigger blur armed a close timer that nothing cancelled, stranding focus on `<body>`).

- [#6197](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6197) [`0fdb5a4`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0fdb5a4d35d9444cf713f98ba8fc6d1229205501) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - A11y iteration 2 (form components): Select exposes `aria-required` and names its listbox from `aria-label`/`aria-labelledby`; NumberInput ignores arrow keys and disables its steppers when `readOnly`; PinInput cells carry `aria-invalid`/`aria-required`; Autocomplete names its listbox, clears `aria-activedescendant` when closed or empty, closes on Tab, and merges a consumer `aria-describedby` with its hint.

- [#6228](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6228) [`3f7f693`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3f7f693769aaf02c26b7b967bc4d4ee418bc11ab) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Memoize Combobox filtered options so they are not recomputed on unrelated re-renders.

- [#6240](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6240) [`f8836d8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/f8836d8698dfe2f4bb1c096a421a643e38cad09c) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Resolve Alert, Autocomplete, Banner, Combobox, Tooltip, PinInput, ImageUpload and Slider motion configs through `useMotionPreset()` (ADR-025) instead of importing `tokens/motion` directly. Autocomplete and Banner dropdown/entrance transitions now collapse to an instant transition under reduced motion.

- [#6232](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/6232) [`d77ae3a`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d77ae3a048d062d85ee4f4c77eef06f1d61e465b) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - TapeChart: stabilize the `leadingHeader` element passed to `TapeChartDayHeader` so its `memo` skips re-renders on focus/selection changes.

## 0.3.1

### Patch Changes

- [#5937](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5937) [`e510f81`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e510f81b563e2552235e566ede9f03595044f7af) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **useFocusTrap: skip disabled elements when choosing a trap candidate** — `FOCUSABLE_SELECTOR` (shared by `Dialog`, `Drawer`, and every other overlay built on `useFocusTrap`) previously matched `button`/`input`/`select`/`textarea` elements regardless of `disabled` state. A panel whose first (or only) focus candidate was disabled silently failed to receive initial focus, since `.focus()` on a disabled element is a no-op. Disabled elements are now excluded from both initial focus and Tab-wrap; `[href]` links (which have no native `disabled` attribute) are unaffected.

- [#5992](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5992) [`43fb645`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/43fb6451a35afe4104cc33cb8fb19da158a4146e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **TextArea: set `aria-invalid` when the character counter goes over the limit** — the "over limit" state (derived from `maxLength`) previously turned the counter text red and announced once via a polite live region, but never set `aria-invalid` unless the consumer also explicitly passed `error`. A screen-reader user tabbing back to an over-limit field got no persistent invalid signal, while a sighted user saw it continuously via the red counter. `aria-invalid` is now set from `error || isOver`, matching the sighted experience.

## 0.3.0

### Minor Changes

- [#4818](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4818) [`a2421e5`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a2421e5a58fff788a8203b18c0b3ae09b1b89723) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Checkbox: uncontrolled mode via new `defaultChecked` prop** — a `Checkbox` rendered without `checked`/`onCheckedChange` previously stayed permanently unchecked (React pinned the input at the `checked = false` default). It now holds internal state seeded from `defaultChecked` when `checked` is not provided, updated on the input's `onChange` handler. Fully controlled usage (`checked` + `onCheckedChange`) is unchanged.

  The `required` prop, previously declared on `CheckboxProps` but never applied, now reaches the native input as `required` and `aria-required`.

- [#3881](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3881) [`3f16018`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3f160185e7706ffeed2be6bb18405a961830d8df) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **BREAKING: `DateRange` migrated from `Date` objects to `yyyy-mm-dd` ISO strings** (ADR-024), matching the vocabulary `Calendar`/`DatePicker` already use.

  - `DateRangeValue`'s `start`/`end` fields are now `string | null` (was `Date | null`)
  - `DateRangeProps.min`/`max` are now `string` (was `Date`)
  - `isDateDisabled`'s parameter is now an ISO `yyyy-mm-dd` string (was `Date`)

  Migrate consumers by replacing `Date` construction/formatting at the `DateRange` boundary with plain ISO strings, e.g. `new Date(2026, 6, 15)` → `"2026-07-15"`.

- [#3959](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3959) [`6dc1aaa`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6dc1aaa6a0a3668cb9d74d897e8e3b4f73c06c60) Thanks [@claude](https://github.com/apps/claude)! - Add `DateRangePicker` — a popover-hosted date-range field composing `Popover` + `DateRange`. Controlled via a `DateRangeValue` of ISO `yyyy-mm-dd` strings, matching the vocabulary `Calendar`/`DatePicker`/`DateRange` already share (ADR-024). Picking the first endpoint keeps the popover open; completing the range (or pressing Escape) closes it and returns focus to the trigger.

- [#4720](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4720) [`1d61892`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/1d61892037ec6e1ecd0ef673460d6a4ae811092a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **New `Handshake` instrument** — visualises a multi-party exchange (an OIDC sign-in, a webhook confirmation, a device pairing) as LED-capped stations joined by recessed grooves.

  - `stations` (two or more names, in track order) render as `StatusLED`s; `state` is `"idle" | "negotiating" | "settled" | "failed"` (default `"negotiating"`); `lane` picks which leg carries the credential and clamps to the nearest leg.
  - While `negotiating`, a single gold credential pulse shuttles along the active leg and its endpoint LEDs breathe — the only place the accent appears. `settled` re-lights every LED with the success token; `failed` lights the active lane's endpoints with the error token; `idle` is dark.
  - Renders as `role="img"` with a required `aria-label`; the track is `aria-hidden`. `prefers-reduced-motion` parks the pulse mid-groove (`data-reduced-motion`). `size` `"sm" | "md" | "lg"`, `showLabels` to hide station names. Exposes `data-state` and `data-lane` on the root.

- [#5579](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5579) [`a0fdf53`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a0fdf53d35ee1d7019cbd7d255a3d2c772b9acf0) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **New component `Letterboard`** — a vintage diner letterboard that renders text as individual moulded letter pieces slotted into the ridges of a recessed plate, each piece independently ink (black) or accent (red). Takes `lines`, where a row is either a plain string (all ink) or a list of `{ text, accent }` runs, plus `size` (`sm`/`md`/`lg`) and `align` (`start`/`center`/`end`). Purely presentational and motionless — a letterboard only changes when somebody's hands change it.

  Accessible text is not the tiles: the plate is `aria-hidden`, and the sign's words are rendered separately as ordinary visually-hidden paragraphs (one per row, author casing preserved), with accent runs marked `<strong>` so the red never carries meaning on its own. Every colour resolves to an existing base token — the letter pieces sit on `--rialto-surface` with `--rialto-text-primary` / `--rialto-error` glyphs, the pair already measured at WCAG AA in both themes.

- [#4784](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4784) [`12227d6`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/12227d63f8b4cc2c53d4ff75c3494724024e07b9) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **New `NeonSign` instrument** — visualises a venue's trading state as a neon tube spelling OPEN on a recessed housing, with the fact stated in words beneath it.

  - `state` is `"open" | "opening-soon" | "closed" | "unset"` (required — a sign with no state would be a lie). `open` lights the tube with the success token and strikes on when entered; `opening-soon` warms it gold and breathes — the only place the accent appears; `closed` is dark glass on the plate; `unset` drops the tube and the plate for a dashed outline.
  - Owns no clock and no timezone: the consumer derives the state and the label. Renders as `role="img"` with a required `aria-label` that is also the visible caption (`showCaption` to hide it); housing, tube and caption are `aria-hidden`.
  - All motion is opacity-only CSS keyframes bound to `data-state`, so no React state or effect drives it. `prefers-reduced-motion` removes the strike and parks the breathe (`data-reduced-motion`). `size` `"sm" | "md" | "lg"`. Exposes `data-state` on the root.

- [#3962](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3962) [`9c3dfbd`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/9c3dfbdffe4e532bf801ca24f8e5930bc8be67c0) Thanks [@claude](https://github.com/apps/claude)! - **AuthMascot — removed.** The `AuthMascot` component and its `MascotState` type have been removed from the design system. It was a decorative element carrying a per-component accessibility/reduced-motion maintenance cost that no longer fits the design direction. The `@mattbutlerengineering/rialto/AuthMascot` subpath export, the `MascotState` type export, and the catalog registry entry are gone. Consumers rendering `<AuthMascot />` must remove the import and render call; there is no drop-in replacement.

- [#4655](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4655) [`b64f413`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b64f41327ba7db4c1d5a2c5d1d28a4481bc45ce4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **TapeChart: overlapping reservations now render as per-row lanes with a classified overlap state** (backfilled for [#4442](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/4442) / `e4c30808`, which shipped without a changeset)

  - New public `classifyOverlap?: (a, b) => TapeChartOverlapKind` prop decides whether two reservations whose visible spans overlap in one room are a `"conflict"` or `"shared"` occupancy. Called once per overlapping pair, earlier start first. Default: every overlap is a conflict. Cancelled and no-show reservations never reach the classifier.
  - Every positioned bar gains an `overlap?: TapeChartOverlapKind` field — the worst kind across every pair the bar belongs to (`conflict` beats `shared`), absent when the bar overlaps nothing. Rendered as `data-overlap` and `data-lane` / `--tapechart-bar-lane` on the bar; rows expose `data-lane-count` / `--tapechart-lane-count`.
  - New `overlapLabels` strings (default `{ conflict: "Double-booked", shared: "Shared occupancy" }`, deep-merged like `statusLabels`); `TapeChartFormattedParts` gains `overlapLabel`, spoken right after the status in the default reservation aria template.
  - Row-height behavior change: a room whose reservations overlap now grows by one lane pitch per extra lane (derived `--tapechart-lane-pitch`), so overlapping bars sit in their own lanes instead of stacking on top of each other. One-lane rows are pixel-identical to before. Conflict bars get the error-family tint, a red inline-start edge, and a 12px conflict glyph before the title.

- [#4816](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4816) [`ddf6994`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ddf6994aae6c89875e3bfe96aae3f00c5efd3fcd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Toast: optional `action` button (`action?: { label, onClick }` on `ToastData`) — renders an inline action in the toast and dismisses on activation. Powers undoable flows like the drivers demo's delete Undo.

### Patch Changes

- [#4965](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4965) [`faea428`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/faea42888bbe86bd5f36fd26102b941fb0bd2d74) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`Autocomplete`: memoize the filtered options list** — `filtered` (and the `comboboxItems` alias fed into `useCombobox`) is now computed via `useMemo`, keyed on `options` and the current input value, instead of running a full `.filter()` over the entire options list on every render. Matches the pattern already used in `CommandPalette`. No behavior change — this is purely a stability/perf fix for unrelated re-renders.

- [#5471](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5471) [`266b9bc`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/266b9bc9cedb44a2f47fed6a41b2d46365b32667) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Button: 44px touch-target floor on `size="sm"` under coarse-pointer (touch) devices** — the compact `.sm` size variant rendered at 23px tall with no minimum, well under the WCAG 2.5.8 target-size minimum for touch. `Button.module.css` now adds `min-block-size: 44px` to `.sm` scoped strictly behind `@media (pointer: coarse)`, so mouse/trackpad density is unchanged and every existing `size="sm"` call site picks up the fix automatically.

- [#5721](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5721) [`55619f0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/55619f048a7c5126b75de6124f99e4d9bab4157e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Documented: `ChatPanel` is not usable from a registry install.** `ChatPanel` (and its `useChatStream` hook) imports `@mbe/api-client/streaming`, a private, workspace-only package that is never published anywhere. Rialto's build externalizes that import rather than bundling it, so a registry consumer would need to supply `@mbe/api-client` themselves — not possible outside this monorepo, since the package isn't resolvable from any registry. `ChatPanel` is therefore usable only by workspace-internal consumers of this monorepo. See the README's new Compatibility section.

- [#5086](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5086) [`24bbdf8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/24bbdf88f4f30f966c52bdec23e57a24845f757e) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `ChatPanel` now surfaces send failures inline as an assistant-side error message with a "Try again" action, instead of silently leaving the composer stuck. `useChatStream` gained a `retry()` that replays the last request without requiring the user to retype it.

- [#4844](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4844) [`0048e92`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/0048e92746eb76114a786e36e40b692e0020a229) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Reliable error announcements in `Combobox`** — the error hint now announces via a freshly-mounted `role="alert"` element (mutually exclusive, distinctly-keyed from the plain hint span) instead of toggling `role="alert"` on an always-mounted node. `role="alert"` is spec-reliable on insertion-with-content; toggling `role` on a pre-existing node is not guaranteed to announce. Converges `Combobox` on the shape [#4841](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/4841) already applied to `Input`, `NumberInput`, `PinInput`, `Select`, and `TextArea`. The listbox's polite live region (open/loading/result-count announcements) is unaffected — it was already a separate, always-mounted node.

- [#5316](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5316) [`3749ed1`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/3749ed125a6ed002ae88d6cd7e816d5133733eb3) Thanks [@claude](https://github.com/apps/claude)! - **`rankCommandMatch` now matches its own JSDoc** — the exported `CommandPalette` ranking helper trims its `query` argument before matching and returns `null` (not `0`) for an empty or whitespace-only query, as documented. Internal callers already pre-trim, so `CommandPalette`'s own ranking behavior is unchanged.

- [#5269](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5269) [`e081648`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e0816489007c45db91ca3c22ba9ce281432cbac7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`CommandPalette` ranks its matches** — results are ordered by how well each label matches the query instead of by `items` order: a label that starts with the query ranks above one where a later word starts with it, above a plain substring, above an initials match; groups reorder by the best match they contain (ties keep `groups` order), so Enter and ArrowDown act on the strongest match rather than the first group's first item. The initials match is now strict — each query character has to open the next word and the query cannot be longer than the label has words — so "walk" no longer surfaces "Waitlist". The rule is exported as the pure `rankCommandMatch(label, query)` (`0 | 1 | 2 | 3 | null`) for consumers that want to apply it themselves. An empty query still lists every item in `groups` order.

- [#5269](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5269) [`e081648`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e0816489007c45db91ca3c22ba9ce281432cbac7) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`Drawer` gains `size="compact"`** — a fourth size for a panel that sits beside a working surface rather than replacing it. `side="bottom"` renders at `min(40vh, 240px)` (a tablet bottom sheet that leaves the rows above it readable — `default`'s `min(50vh, 480px)` covered all but three); `side="right"` / `side="left"` render at `min(320px, calc(100vw - 48px))`. The three existing sizes are unchanged.

- [#5708](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5708) [`c13da22`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c13da225d5c8275adf43f3131880401e78417703) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`DropdownMenu`: fix focus not returning to the trigger on close** — `useReturnFocus` captured `document.activeElement` in a plain `useEffect`, but `DropdownMenu`'s own "focus the first menu item on open" effect runs in a `useLayoutEffect`, which always flushes before passive effects regardless of hook-declaration order. That meant `useReturnFocus` captured the just-focused menu item as "the trigger" instead of the element that actually opened the menu, so closing the menu (Escape, selecting an item, or clicking the trigger again) left focus stranded on the menu instead of returning it. `useReturnFocus`'s capture now runs in a `useLayoutEffect` too, so it always wins the race against any consumer that moves focus into its panel from a layout effect. Dialog, Drawer, CommandPalette, Popover, and ContextMenu already captured correctly (their focus-stealing effects are passive) and are unaffected.

- [#5087](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5087) [`d822a96`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d822a96e07bee8341c397bea16ece57174f74184) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Dialog/Drawer: fix focus trap initial target and restore-on-unmount** — `useFocusTrap` no longer defaults keyboard focus to a dismiss/Close button; it now skips any element marked `data-focus-trap-skip-initial` (Dialog and Drawer mark their Close buttons this way) and falls back to the first remaining focusable element. Consumers can also pass an explicit `{ initialFocus }` ref to `useFocusTrap` to target a specific element.

  `useReturnFocus` now restores focus to the trigger both when `open` transitions to `false` and when the component unmounts entirely while still open (previously only the former was handled) — fixing the case where a parent stops rendering the Dialog/Drawer instead of toggling `open` first.

  Both changes are additive and backward compatible; no existing consumer usage changes behavior unless it relies on the Close button receiving initial focus.

- [#4851](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4851) [`93d2be8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/93d2be897a4e12a47f431a79906783d7ed02397a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`Hero` title entrance changes from fade+rise to transform-only rise** — the title is Hero's largest-contentful-paint candidate, and fading it in from `opacity: 0` kept it unpainted until the entrance settled, directly delaying LCP (fixes the ~1387ms render-delay class; Refs [#4847](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/4847)). The title now stays fully opaque from first paint and only its position (`translateY`) animates. Eyebrow, subtitle, divider, and actions are unaffected — they keep the original opacity+transform fade-up entrance.

- [#4909](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4909) [`c3e11ef`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c3e11efeed9855bc8a71effa78fc5b774a75f1af) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Fix `ImageUpload` keyboard bypass of the "Replace" button** — the outer tile's keydown handler stayed active even when a preview was showing, so Enter/Space reopened the file picker directly instead of routing through the nested "Replace" button, diverging from mouse behavior (where the tile's click handler was already gated by `hasPreview`) and nesting a real `<button>` inside an ancestor with `role="button"`. Enter/Space on the tile now no-ops when a preview is present; the "Replace" button remains the way to swap the image. No-preview behavior is unchanged.

- [#4831](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4831) [`7d6fec9`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/7d6fec998af2daec0d84b7d4aa180ca3a88888b1) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`Input`: fixed a duplicate error-message node** — when `error` and `hint` were both set, the hint text was rendered twice: once in the visible hint `<span>`, and again in a separate, always-mounted, visually-hidden `aria-live="polite"` region intended only to announce it to screen readers. Both nodes carried identical text, so any DOM-text query (`textContent`, `getAllByText`) returned the message doubled, even though sighted users only ever saw it once.

  The visible hint `<span>` now doubles as the live region — it gains `role="status"`/`aria-live="polite"`/`aria-atomic="true"` when `error` is true, instead of a second hidden `<span>` echoing the same text. `aria-describedby` still points at the same stable id, and the "announces the error hint via a polite status region" contract is unchanged.

- [#4347](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4347) [`a29a4ae`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/a29a4ae8d01d362e59c5101d5444d6fa84efff56) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Two accessible-name/value defects fixed — both invisible to axe.**

  `SegmentedControl` spread `{...props}` onto its outer wrapper while `role="radiogroup"` sat on an inner element, so an `aria-label` passed by a caller named the wrapper and left the radiogroup itself unnamed — for every consumer. `aria-label` and `aria-labelledby` now reach the radiogroup; all other props still land on the wrapper. No API change.

  `Meter` reported `aria-valuenow="0"` when it had no value, announcing a definite zero where the truth was unknown. `value` now accepts `null` for "no data". Because `role="meter"` requires `aria-valuenow` and has no ARIA spelling of "unknown", the indeterminate case renders as `role="progressbar"` with `aria-valuenow` omitted — the one role whose contract defines an omitted value as indeterminate — over an unfilled, dimmed track, with `showValue` showing a placeholder instead of `0%`.

  Determinate `Meter` behaviour is unchanged. `MeterProps["value"]` widens from `number` to `number | null`, which is source-compatible for callers passing a number.

- [#5424](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5424) [`28e5151`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/28e5151c254ee3b2e57c547368b73f604e186b48) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`NavigationMenu`: bridge keyboard focus into dropdown panels** — a `NavTrigger` with children had no `onKeyDown` handler, so ArrowDown/ArrowUp/Home/End/Escape presses while focused on the trigger never reached the panel's existing roving-focus handler, and every child link was `tabIndex={-1}`. Keyboard-only users could open a dropdown but had no way to move focus into it or activate any child link (a WCAG 2.1.1 Keyboard failure). The trigger button now shares the same `onKeyDown` handler as the panel, so ArrowDown from the trigger correctly moves focus to the first child menuitem, and the existing roving behavior continues once focus is inside.

- [#4775](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4775) [`dc42d4f`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/dc42d4fb41c3d3ea5e173e764fa5a4c9d3f941d4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `PinInput` renders every cell when the value is empty or partial. `chars` was derived via `value.padEnd(length, "").slice(0, length).split("")`, but `String.prototype.padEnd` with an empty fill string is a documented no-op — so an empty `value` rendered zero cells, and a partial value rendered only `value.length` cells instead of `length`. Cells are now derived from `length` directly (`Array.from({ length }, (_, i) => value[i] ?? "")`), so the field always renders exactly `length` cells regardless of how much has been typed. No API change.

- [#4813](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4813) [`6422b34`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/6422b34b852b14000f63c1cd88dc6a92689c3ce2) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix `PinInput` `onComplete` never firing. The completion guard was `next.length === length && !next.includes("")`, but `next` is a string and `String.prototype.includes("")` is always `true` — so `!next.includes("")` was always `false` and `onComplete` never fired, on any input. The `includes` check was written for an array (checking for empty cells) but `next` is a string, where `next.length === length` alone already guarantees no empty cells. Removed the dead clause.

- [#5702](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5702) [`1488878`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/14888788929c5d313c4d4fee39fe59c94cc82425) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Popover: trap keyboard focus and add `aria-modal`** — `Popover`'s panel now uses the shared `useFocusTrap` hook (matching `Dialog`/`Drawer`/`CommandPalette`), so Tab/Shift+Tab cycles only within the open panel instead of letting keyboard users tab out into page content behind it. The panel also now carries `aria-modal="true"` alongside its existing `role="dialog"`, so assistive tech's understanding of the panel matches its actual focus behavior.

  Initial-focus behavior is unchanged: the first focusable element in the panel (the Close button, when a `title` is provided) still receives focus on open.

- [#4841](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4841) [`e8f892c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/e8f892c1798f12b00186a629f3b19cf1ad0c392a) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Reliable, non-duplicated error announcements in `Input`, `NumberInput`, `PinInput`, `Select`, `TextArea`** — error messages now announce via a freshly-mounted `role="alert"` element instead of a conditionally-mounted `role="status"`/`aria-live="polite"` region (Input) or an always-mounted hidden echo region (NumberInput/PinInput/Select/TextArea). `role="alert"` is spec-reliable on insertion-with-content; `status`/`polite` regions are not guaranteed to announce when they are born already populated. This also removes the duplicate DOM text the four siblings carried (visible hint + hidden echo saying the same thing). Non-error announcements (PinInput's "Code complete", TextArea's character counter) are unchanged — they still use the always-mounted polite status region.

- [#3292](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3292) [`2517346`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2517346fabc348883787c9a474874d2bcf6e7b76) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **RadialGauge — removed.** The `RadialGauge` analog dial has been removed from the design system. For bounded 0–100 metrics use `Meter`, which exposes the same `role="meter"` accessible contract (value / min / max, visible readout, and label). The `@mattbutlerengineering/rialto/RadialGauge` subpath export, the catalog entry, and the `/components/radial-gauge` showcase page are gone.

- [#5196](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5196) [`2ccf995`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/2ccf9959ea1e95e66ba1692eb03e4c7b215c95de) Thanks [@github-actions](https://github.com/apps/github-actions)! - **Revert: useFocusTrap Tab-wrap boundary re-query at keydown time.** The change shipped in the previous patch (re-querying focusable elements on every Tab keydown instead of once at effect setup) failed post-deploy smoke tests in production and has been reverted via the auto-rollback workflow. `useFocusTrap` is back to querying focusable elements once at effect setup; the dynamic-boundary behavior will be re-investigated in a follow-up issue.

- [#4845](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4845) [`fb80390`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/fb803901b1246b25c3a602fb143af7dae5ba5666) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Build output: `rollupOptions.external` now reads from a shared `libExternal` module** (`packages/rialto/scripts/lib-external.ts`), reused by a new build-source regression test. No runtime behavior changes for consumers — `@mbe/api-client` and its subpaths were already externalized ([#3317](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/3317)); this refactor just adds a gate so a future component can't reintroduce an un-externalized workspace import without a test failing first. See [#4843](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/4843).

- [#4898](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4898) [`d91d34c`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/d91d34ce8aae3efa053c7b90e56d672ca6d8e7ee) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`RialtoProvider` now syncs `<meta name="theme-color">` on theme change** — the two static, media-keyed `theme-color` tags every app ships in `index.html` only track the OS `prefers-color-scheme` query, so an explicit in-page theme toggle (independent of OS preference) left the mobile browser chrome color stale after switching themes. `RialtoProvider` now mutates both tags' `content` to the resolved theme's `--rialto-surface` value on every theme change, keeping the frame in sync with the rendered page. The static tags are left in place unchanged as the pre-hydration/no-JS fallback.

- [#5085](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5085) [`ddae3c0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ddae3c00ad4b8fb699098488e70cba4107b26709) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Fix `Select` listbox being occluded by a sibling `Card`** — the open dropdown is now rendered via `createPortal` to `document.body` and positioned imperatively from the trigger's viewport rect, instead of being absolutely positioned inside the trigger's wrapper. Previously, any ancestor with a CSS stacking context (e.g. `Card`'s `position: relative` + transform-based hover lift) trapped the dropdown's `z-index`, so a `Select` followed by another `Card` painted the listbox underneath that sibling — a mouse/touch click intended for an option landed on the sibling instead (keyboard selection still worked). `useCombobox`'s outside-press detection gained an additive `extraContainerRefs` option so a portaled listbox is still treated as "inside" for dismiss purposes.

  The dropdown's `z-index` is raised from `50` to `10000` — the portal escapes into the root stacking context, where it now shares space with every other non-portaled rialto overlay (`Dialog`/`Popover`/`DropdownMenu`/`NavigationMenu`/`Combobox` at `100`, `Drawer`/`CommandPalette` at up to `9999`). At `50` the dropdown lost to all of them, reproducing the exact occlusion this fix was written for — just relocated from `Card` to any overlay a `Select` is nested inside (e.g. a `Select` inside a `WalkInDialog`/`NewReservationDialog` in `apps/hospitality`).

- [#4911](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4911) [`b0973ca`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/b0973ca747ab0a88d0865efb74b15a0d733a77fa) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **Fix `Table` sortable column headers' accessibility semantics** — sortable headers put `onClick`/`onKeyDown`/`tabIndex` directly on the `<th role="columnheader">`, which has no operable semantic role, so many screen readers never announced them as actionable. The click/keyboard interaction now lives on a nested `<button type="button">` wrapping the header label and sort icon (matching the pattern already used by `DataTable`), while `aria-sort` and `role="columnheader"` stay on the `<th>`. Non-sortable columns are unchanged.

- [#3849](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/3849) [`41da868`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/41da8685d01dd26464108163dfc1fe62eeb30e56) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - Fix Toast container overflowing the viewport on screens ≤480px: the mobile media query anchors the fixed container with both inline insets but inherited `width: 100%`, which over-constrains the box and pushes it past the right viewport edge by the start inset. The container now sizes from its insets (`width: auto`).

- [#5047](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5047) [`c8431d8`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/c8431d80f19e704f9d714a780b4c7a485f6b63a4) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - `Tooltip`'s `show()` armed a new `setTimeout` on every call without clearing the previous one, so a single ref could only ever track the most recent timer. Since the wrapper binds `show` to both `onMouseEnter` and `onFocus`, hovering a trigger and then clicking it fired `mouseEnter` and `focus` in sequence — two `show()` calls before any `hide()` — orphaning the first timer. `hide()` could no longer reach it, so moving the pointer away and tabbing away left a ghost timer that reopened the tooltip after the delay with nothing hovered or focused. `show()` now keeps at most one pending timer (a no-op if one is already armed, anchoring the delay to the first trigger rather than restarting it on the second), and a new unmount effect clears any pending timer so a trigger that unmounts inside the delay window doesn't leak one. No API change.

- [#5405](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/5405) [`49636ec`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/49636ec10e6ced6540b29f7ae7f927e71c35f9cd) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - **`useEscapeKey` ignores an Escape whose default was already prevented** — a listbox nested inside a `Dialog`/`Drawer` (rialto `Autocomplete`/`Combobox`, or an app composition over `useCombobox`) calls `preventDefault()` on the Escape that closes it; the overlay's document-level handler now treats that as "already consumed" and no longer closes on the same keypress. An unconsumed Escape closes the overlay exactly as before.

- [#4732](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/4732) [`ce6aab0`](https://github.com/mattbutlerengineering/mattbutlerengineering/commit/ce6aab04a2b701f868cac5fa899ea1eb3a6b5e3d) Thanks [@mattbutlerengineering](https://github.com/mattbutlerengineering)! - WatchLoader: fix the caseback so it reads as a movement, not a clutter of overlapping parts.

  - The rotor now spins on its pivot. Its group's bounding box was asymmetric (half-annulus + weight), so `transform-box: fill-box` rotated it about a point 19 units above the axle and it wobbled; a bearing race circle makes the bounds symmetric.
  - Re-laid the movement: the balance wheel no longer sits on top of three gears, and the centre/third wheels' bodies no longer intersect. The layout is pure data (`movement.ts`) with a clearance test.
  - Balance swing and escape-wheel ticks are CSS keyframes (`ease-in-out` pendulum, `steps(15)` ticks) instead of a `setInterval`-driven spring — no JS timers, everything on the compositor, and the reduced-motion snapshot now parks every part and ghosts the rotor so the movement beneath still reads.
  - Thinner, slightly translucent rotor; visible centre hub; bridges get an edge so they read on the plate.

## 0.1.12

### Patch Changes

- **TapeChart — layout fix.** Two long-standing CSS grid bugs (since component introduction in `d27300e`): `.gridBody` was a 2-col grid whose 25 direct children got auto-placed into alternating columns, producing a 2-rooms-per-row layout; `.dayHeader`'s template didn't reserve a column for the leading "Rooms" header, pushing the last day cell to wrap onto a second row. Fixed by switching `.gridBody` to `flex-direction: column` and prepending a `roomCol` track to `.dayHeader`'s grid template. Visible symptoms went away at 24 rooms × 14 days; smaller consumers may not have noticed.

## 0.1.11

### Patch Changes

- **MasterOverride — hold-to-engage (`requireHold`):** opt-in dead-man-switch mode that requires pressing and holding the switch for a threshold (default 1000ms, clamped to [250, 5000]ms) before it engages. Asymmetric by design — disengaging remains a single click. Works with pointer (`pointerdown`), keyboard (Enter or Space, ignoring OS key-repeat), and cancels cleanly on `pointerup`, `pointerleave`, `keyup`, or pointer release outside the element. A gold conic-gradient progress ring fills around the switch track during the hold (driven by a Framer `MotionValue` via CSS custom property, so 60fps visual updates cause zero React re-renders). Live region announces hold start ("Hold to arm {label}"), cancel ("Arming cancelled"), and success ("{label} engaged"); announcements self-clear via a snapshot pattern when `armed` or `on` subsequently change.
- **MasterOverride — `labelTransition="splitflap"`:** opt-in replacement of the crossfaded `idleLabel` / `activeLabel` spans with a single `SplitFlap` mechanical cell above the switch track. Cascades between values on toggle using the library's flagship Solari-style primitive. Length defaults to `max(idleLabel.length, activeLabel.length)`; override with the new `labelLength` prop.
- Both features are additive and opt-in — existing consumers see no behavioral or visual change.

## 0.1.10

### Patch Changes

- **New primitive — `Heading`:** dedicated semantic heading with decoupled `level` (1–6, drives the rendered `h{level}` tag) and `size` (1–6, visual override). Sizes 1–4 use the display font (Bricolage Grotesque) for page/section titles; sizes 5–6 switch to the sans font with medium weight for UI-chrome headings (Dialog, Drawer, Card, etc.) — matches the design system rule reserving the display font for hero/page titles. Mirrors `Text`'s `color` / `align` / `truncate` / `as` API for a consistent authoring surface.
- **Consumer refactors:** `PageHeader`, `Dialog`, `Drawer`, and `ErrorBoundary` now use `Heading` instead of hand-rolled `<h1>` / `<h2>` with bespoke `.title` styles. Each consumer's CSS is pared back to layout-only concerns (margin, color, line-height). Chalkboard intentionally stays on its chalk-script theme — routing it through Heading would strip everything Heading provides.
- **Fix — `MasterOverride`:** state labels (`STANDBY` / `ENGAGED`) were absolutely positioned inside the switch track and the lever clipped them across its travel. Labels now sit on the housing as siblings of the track, with `justify-content: space-between`. Lever travel bumped from 42% → 75% so it visually reaches the end-stops like a real hardware toggle. Asymmetric padding on `.switchBody` keeps the stacked column fitting the `sm` bezel.

## 0.1.9

### Patch Changes

- **Avatar visual refresh:** machined-aluminum gradient face with hairline bezel, recessed LED status dots that glow in their own hue and gently breathe on live states (online / busy / away), and engraved initials fallback via a two-pass text-shadow. All motion honors `prefers-reduced-motion`.
- **Avatar splitflap swap:** new `transition="fade" | "splitflap"` prop. With `"splitflap"`, changing `src` runs the image through a two-flap horizontal reveal that mirrors the library's `SplitFlap` aesthetic. Default `"fade"` preserves the legacy crossfade.
- **Avatar internals:** replaced the boolean `imgFailed` flag with a `failedSrc` derivation so a fresh URL is retried automatically (removes a cascading-render effect).

## 0.1.8

### Patch Changes

- **New component:** `TapeChart` — hospitality rack-chart component. Grid of day-cells per room with reservation bars overlaid, suited for front-desk occupancy views.
- **Bug fix:** `SplitFlap` back-face rendering — removed a redundant back-face `div` from each cell and corrected an earlier overcorrection. Animation now uses a single transformed face per digit.

## 0.1.7

### Patch Changes

- **Build:** Add `types` field + stub `.d.ts` to the `./styles` subpath export. Without it, consumer apps building under TypeScript bundler resolution failed with `TS2882: Cannot find module or type declarations for side-effect import of '@mattbutlerengineering/rialto/styles'` after the 0.1.6 multi-entry export changes activated stricter resolution.

## 0.1.6

### Patch Changes

- **Accessibility:** Remove `aria-disabled` from `readOnly` inputs (`TextArea`, `NumberInput`) — `readOnly` is sufficient on its own and the coexistence was an anti-pattern.
- **Accessibility:** `NumberInput` now sets `aria-invalid="true"` when in error state (mirrors `Input` behavior).
- **Tree-shaking:** Per-component subpath exports via multi-entry Vite build. Consumers importing `Button` from the root barrel now pull ~5.7 kB instead of 245 kB (-97.7%). Direct subpath imports (`@mattbutlerengineering/rialto/Button`) pull ~1.3 kB. Root barrel import still works unchanged.
- **Release machinery:** Wired up Changesets for automated version bumps and CHANGELOG generation — future releases run via `pnpm changeset` + `pnpm version-packages`.

## 0.1.5

### Patch Changes

- New components: `MasterOverride`, `SplitFlap`, `Chalkboard`, `SplitScreenExit`, `Ferrofluid`.
- Accessibility fixes for overlay components (focus management and ARIA on Dialog / Popover / Sheet).
- Post-`/simplify` refactor across the new components (token usage, prop API cleanup, reduced bespoke CSS).

> Releases prior to 0.1.5 were published manually and are not catalogued here.
> Future entries will be generated automatically by [Changesets](https://github.com/changesets/changesets).
