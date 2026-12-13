# ComponentName

One sentence: the job this component does for a venue screen.

Copy this file to `<ComponentName>.md`, named exactly like the folder in `src/components/`. Keep every `##` heading below, in this order; `scripts/component-guidance.test.ts` fails when a page misses one, or when a component has neither a page nor a baseline entry. Document only what the source, JSDoc (`@keyboard`) and tests show; put a missing behaviour under `## Gaps`, not under Accessibility.

## When to use

When it fits, when not, and the nearest alternative (link the [decision tree](../decision-tree/index.md); do not restate it).

## Content

Label and copy rules. Link the [component text limits](../content/component-text.md) instead of repeating numbers.

## States

Which of default, hover, focus, active, disabled, loading, error, empty the component shows, and which the caller must supply.

## Accessibility

Role and ARIA contract, keyboard map, focus management, accessible name, non-colour cues, touch target, reduced motion, announcements. Write "none" for an area that does not apply, so a gap is visible.

## Consistency

Tokens and sizes, allowed variants, icon placement, discouraged props, and how it matches its siblings.

## Do and don't

| Do  | Don't |
| --- | ----- |
|     |       |

## Gaps

Behaviour the component should owe but does not yet, as a list. Write "None found" when there are none. Each gap names a follow-up issue once filed.
