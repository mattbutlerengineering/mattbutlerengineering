# Tabs

Switches between a few panels of the same page, one visible at a time, with a sliding indicator under the active tab.

## When to use

Peer views of one subject: a guest's Details, Visits and Notes. Steps in a sequence: [Steps](Steps.md). Moving to another page: `Navbar` or [Breadcrumb](Breadcrumb.md). Content that should all be visible at once: [Stack](Stack.md). See the [decision tree](../decision-tree/index.md).

## Content

Each tab `label` is a noun, parallel with its siblings, two words or fewer ([component text](../content/component-text.md)). Keep the set small enough to fit one row; an overflowing list scrolls sideways.

## States

Default, hover, focus, selected and disabled. The panel content owns loading, error and empty; the tab itself never shows them. Pass `value` with `onTabChange` for controlled selection, or use `defaultTab` to pick the first selected tab while letting the component manage selection and report changes through `onTabChange`.

## Accessibility

- `role="tablist"`, `role="tab"` and `role="tabpanel"`. The selected tab has `aria-selected` and `aria-controls` pointing at its panel; the panel is named by its tab.
- Name the list with `aria-label` or `aria-labelledby`; both pass through to the tablist.
- Keyboard: ArrowLeft and ArrowRight move to and select the previous or next enabled tab, wrapping, and mirror in right-to-left layouts. Home and End select the first or last tab.
- The tab list is one tab stop. Tab moves into the panel: a panel with no tabbable content is itself a tab stop (`tabindex=0`); a panel that already contains a control is not an extra stop. If every tab is disabled the first stays reachable.
- Disabled tabs carry `aria-disabled` and are skipped by the arrow keys.
- Focus ring from `--rialto-shadow-focus`. The indicator and the active tab both show selection, so colour is not the only cue.
- Reduced motion: the indicator moves without the spring.
- Touch target: tab triggers enforce `min-block-size: 44px` under `@media (pointer: coarse)` (ADR-054). Announcements: none beyond the native selection announcement.

## Consistency

- One Tabs per region; do not nest Tabs inside a tab panel.
- Selection supports both controlled (`value` + `onTabChange`) and uncontrolled (`defaultTab`) usage. Keep the tab ids stable, since the indicator is tracked by id.
- Use it for the same job everywhere on a screen; do not mix with a `Navbar` strip that looks alike.

## Do and don't

| Do                                               | Don't                                        |
| ------------------------------------------------ | -------------------------------------------- |
| `aria-label="Guest profile"` on the list         | Leave the tablist without a name             |
| Two-word noun labels: `Visits`, `Notes`          | Verb labels or sentences                     |
| Put a [Skeleton](Skeleton.md) in a loading panel | Disable a tab to mean "loading"              |
| Keep tab ids stable between renders              | Regenerate ids and lose the active selection |

## Gaps

- Only the active panel is mounted; panel state is lost when switching tabs.
