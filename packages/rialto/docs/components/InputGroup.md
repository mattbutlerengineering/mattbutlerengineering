# InputGroup

Joins a field and its button (or a select) into one connected row.

## When to use

A field with one adjoining action, such as a search box with `Go`, or a value with a unit select. Labelled fields in a column: lay them out with [forms](../patterns/forms.md). One icon inside a field: use the field's own icon props. See the [decision tree](../decision-tree/index.md).

## Content

None of its own. The children carry the labels; see [Input](Input.md) and [Button](Button.md).

## States

None of its own. Each child keeps its own default, focus, disabled and error states. It only removes inner radii and collapses double borders.

## Accessibility

- Renders `<div role="group">`; extra props, including `aria-label` or `aria-labelledby`, are forwarded.
- Keyboard: none of its own; Tab visits each child in order.
- Focus, announcements, touch target and reduced motion: none; they come from the children.

## Consistency

Children share a height through the size tokens and the joined-control surface contract (ADR-054, ADR-073), so mix only controls of the same size. The row is as wide as its controls and never wider than its container; a Select's 200px minimum width is handled in its CSS.

## Do and don't

| Do                                                                                                   | Don't                                    |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `<InputGroup aria-label="Search guests"><Input aria-label="Name" /><Button>Go</Button></InputGroup>` | Three or more buttons packed in a group  |
| Same `size` on every child                                                                           | An unlabelled group of unlabelled fields |

## Gaps

- `role="group"` has no name unless the caller passes one; nothing requires it.
- No `size` or `disabled` prop to apply to all children at once.
