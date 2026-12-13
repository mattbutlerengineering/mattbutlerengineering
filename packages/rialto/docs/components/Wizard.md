# Wizard

A multi-step form whose steps can be conditional or depend on earlier answers.

## When to use

A task too long for one screen, where a later step depends on an earlier answer (a party of 8 or more is asked for a room). A short form that fits one screen: a plain form with [Input](Input.md) fields. See the [decision tree](../decision-tree/index.md).

## Content

Step titles belong to the caller: a noun for what the step collects, under 4 words ([component text](../content/component-text.md)). Back, Next and Submit come from the locale; `submitLabel` replaces Submit on the last step only.

## States

The current step, a blocked Next or Submit (step errors shown in an alert), and the last step. `persistKey` keeps answers across a reload. Steps hidden by `when` drop their answers. Loading and empty do not apply; the caller supplies a pending state around `onSubmit`.

## Accessibility

- Focus moves to the new step's heading after each change, but not on first paint.
- A polite live region announces each step change; a blocked step renders `role="alert"`.
- After a blocked Next or Submit, focus moves to the first field marked `aria-invalid`.
- Enter validates and advances, or submits on the last step.
- Back and Next are [Button](Button.md)s, so the 44px touch floor applies.

## Consistency

Uses Steps for progress and Heading for step titles, so it matches other staged flows. Keep the step list to what the answers make reachable; do not hide steps with CSS.

## Do and don't

| Do                                                    | Don't                                   |
| ----------------------------------------------------- | --------------------------------------- |
| Declare each step's `fields` and an optional `when`   | Read answers from steps that are hidden |
| Give every step a schema so Next waits for validation | Validate only on the last step          |

## Gaps

None found.
