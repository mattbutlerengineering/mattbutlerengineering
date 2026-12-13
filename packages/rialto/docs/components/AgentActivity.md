# AgentActivity

What the agent is doing, one row per step, in words staff would use.

## When to use

Inside a chat while the agent runs tools: "Checking reservations", then "Looked up the guest". The steps are the agent's own work. A set of steps staff must approve first: [PlanPreview](PlanPreview.md). A change staff must confirm: the proposal card in ChatPanel.

## Content

Each label says what the agent is doing in the venue's nouns, never a tool id or "Calling `list_today_reservations`" ([component text](../content/component-text.md)). The detail is what came back, in a sentence.

## States

Each step is `running`, `done` or `failed`. Open while any step runs or one failed; folded to "N steps done" when every step is done. Staff can open it again. A step with `detail` opens its detail behind its own toggle. Loading and empty do not apply: with no steps it renders nothing.

## Accessibility

- Not a live region. The host announces progress once, in its own status region (ChatPanel does), so a screen reader never hears the same step twice.
- Each step's state is a word ("Running", "Done", "Failed"), not only an icon or a colour.
- Toggles are buttons with `aria-expanded` and a 44px target.
- The spinner is still under reduced motion.

## Consistency

Same disclosure behaviour as Collapsible, without its animation. Failed steps stay open so a failure is never folded away.

## Do and don't

| Do                                                   | Don't                                      |
| ---------------------------------------------------- | ------------------------------------------ |
| Word each step as work: "Checking tables"            | Show tool ids or raw JSON                  |
| Leave failures open with what went wrong in `detail` | Fold a failed step away with the done ones |
| Let the host announce progress once                  | Add `aria-live` to the list                |

## Gaps

- No per-step timing yet; a long step shows only the spinner.
