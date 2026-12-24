# AgentMark

A compact presence mark showing the agent's current state in a header or assistant surface.

## When to use

In a `Drawer` header (`icon` slot) or beside an assistant title to show whether the agent is idle, thinking, working, streaming, waiting for confirmation, or incognito. For a generic status dot: `StatusLED`. For an "AI" disclosure badge with an explanation popover: [AgentLabel](AgentLabel.md). See the [decision tree](../decision-tree/index.md).

## Content

Each state maps to a built-in localized label under `messages.agentState` (`en-US`, `en-GB`, `es-MX`, `fr-CA`). Pass `label` to override it when the screen can be more specific (for example, "Checking floor plan"). Pass `decorative` when adjacent text already states the exact status. See [component text limits](../content/component-text.md).

## States

- `idle`: calm, static plum outline on elevated surface.
- `thinking`: plum tinted ring with gentle opacity/scale breathing.
- `working`: plum tinted ring with steady slow rotation.
- `streaming`: verdigris tinted ring with gentle opacity/scale pulse.
- `awaiting`: warm amber `--rialto-accent` fill with `--rialto-text-on-accent` glyph and subtle glow ring.
- `incognito`: recessed dashed ring with eye-off glyph, completely static.

## Accessibility

- Role: `role="img"` with `aria-label` from `label ?? messages.agentState[state]`; `aria-hidden="true"` when `decorative` is true.
- Keyboard map: none (non-interactive status mark).
- Focus management: none.
- Non-colour cues: `incognito` switches to a dashed border and eye-off glyph; `awaiting` adds a central dot inside the spark; active states add subtle motion.
- Touch target: none (non-interactive).
- Reduced motion: resolves through `useMotionPreset()`; active states collapse to static `{ opacity: 1, scale: 1, rotate: 0 }` with `{ duration: 0 }`.
- Announcements: none (wrap adjacent text in a live region when announcing state transitions).

## Consistency

Sizes are `sm` (20px), `md` (24px), and `lg` (32px). Colors come strictly from `--rialto-*` tokens (`--rialto-plum`, `--rialto-verdigris`, `--rialto-accent`, `--rialto-text-on-accent`, `--rialto-surface-recessed`, `--rialto-text-secondary`). All dimensions use CSS logical properties.

## Do and don't

| Do                                                         | Don't                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| Pass `decorative` when adjacent text names the exact state | Duplicate the same label for screen readers            |
| Pair `awaiting` with a clear prompt or confirmation card   | Rely on color alone to ask staff to act                |
| Use inside `Drawer` `icon` slot for assistant drawers      | Replace `AgentLabel` on agent-written records or cards |

## Gaps

None found.
