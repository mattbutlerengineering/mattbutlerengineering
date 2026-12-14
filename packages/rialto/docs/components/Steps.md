# Steps

A progress indicator for a multi-step flow, horizontal or vertical, with optional click-back.

## When to use

A wizard or onboarding flow with a known number of ordered steps, such as setting up a venue. Peer views that are not ordered: [Tabs](Tabs.md). A single long task with a percentage: [Progress](Progress.md). Page location: [Breadcrumb](Breadcrumb.md). See the [decision tree](../decision-tree/index.md).

## Content

Each `label` is a short noun or verb phrase, two words or fewer (`Details`, `Payment`); `description` is one optional line of support ([component text](../content/component-text.md)). Keep step names stable as the flow runs.

## States

Complete (check mark), current (accent), upcoming, and not complete (a number, set with `completed: false` on an earlier step that was skipped). The component has no disabled, loading or error state; the caller shows step errors in the step's own content.

## Accessibility

- The container is `role="list"` named "Progress steps" (localized); each step is a `role="listitem"`.
- The current step has `aria-current="step"`. With `onStepClick` set, that moves onto the step's button.
- With `onStepClick`, each step is a button: Enter or Space goes to it. Without it, steps are not focusable.
- Complete and current are distinguished by the check mark, number and label weight as well as colour.
- Focus ring on the step node from `--rialto-shadow-focus`.
- Reduced motion: none beyond CSS transitions. Touch target: the step button is the whole step; the node is 24 to 28 px. Announcements: none; move focus to the new step's heading in the caller.

## Consistency

- `orientation="horizontal"` for a wide wizard, `"vertical"` for a side rail; `compact` hides descriptions and tightens spacing for narrow places.
- Count from zero: `currentStep` is an index.
- Allow `onStepClick` only for steps the guest can safely revisit.

## Do and don't

| Do                                             | Don't                                  |
| ---------------------------------------------- | -------------------------------------- |
| `currentStep={1}` for the second step          | Pass a one-based number                |
| Move focus to the new step's heading on change | Rely on Steps to announce the change   |
| Use `completed: false` for skipped steps       | Show a check on a step nobody finished |

## Gaps

- No live announcement when `currentStep` changes.
- The step node is 28 px (24 px when `compact`) and there is no `(pointer: coarse)` rule, so it is below the 44 px touch floor.
