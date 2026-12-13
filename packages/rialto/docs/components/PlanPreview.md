# PlanPreview

The steps of a multi-step action, shown before it starts, then its progress.

## When to use

Before the agent does several things in a row that staff should see first: "Find the 7pm bookings, move them to 8pm, message the guests". One write staff confirm field by field: the proposal card in ChatPanel. Work already under way, with no approval step: [AgentActivity](AgentActivity.md).

## Content

Steps are short imperative phrases in the venue's nouns, in the order they run. Buttons are Proceed, Edit and Cancel: verbs, not "OK" ([component text](../content/component-text.md)).

## States

Before the start: the steps and three buttons (Edit only when the host can edit). Once `progress` is set: each step is done, in progress or next, and the buttons go. `heldReason` disables the buttons with the reason beside them. Loading and empty do not apply.

## Accessibility

- An ordered list under a counted heading; the step in progress carries `aria-current="step"`.
- Progress is a word ("Done", "In progress", "Next"), not only a marker or a colour.
- Not a live region: the host announces progress once.
- Buttons keep a 44px target and name the reason they are held through `aria-describedby`.

## Consistency

Same card surface and button order as the proposal card (primary first, ghost cancel last). A plan with one step is a proposal, not a plan.

## Do and don't

| Do                                   | Don't                                       |
| ------------------------------------ | ------------------------------------------- |
| Show every step before anything runs | Start the plan and show the steps afterward |
| Keep Cancel available until Proceed  | Offer Proceed with no way to say no         |
| Read steps as plain sentences        | List tool names or internal ids             |

## Gaps

- The host decides how far the plan has got; the component does not match steps to tool calls.
