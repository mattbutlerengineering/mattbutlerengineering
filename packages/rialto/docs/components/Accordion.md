# Accordion

A stack of sections where one, or several, can be open at a time.

## When to use

A set of parallel, related sections: FAQ answers, grouped settings, a policy split by topic. One section only: [Collapsible](Collapsible.md). Peer views of one subject that switch: [Tabs](Tabs.md). Steps in order: [Steps](Steps.md). See the [decision tree](../decision-tree/index.md).

## Content

Each `title` is a short noun phrase or question, parallel with its siblings ([component text](../content/component-text.md)). Give each item a stable `id`. `content` is secondary detail; keep the total list short enough to scan, about seven items at most.

## States

Each section is closed or open, with hover, focus and disabled (`disabled` on an item). `defaultOpen` lists the ids open at first. By default opening one closes the rest; set `multiple` to allow several. Open state is held inside the component: there is no controlled prop. Loading, error and empty belong to the content.

## Accessibility

- Each section is a [Collapsible](Collapsible.md): a `button` with `aria-expanded` and `aria-controls`, and a `role="region"` panel named by its trigger.
- Triggers sit in a heading; set `headingLevel` (`h2` to `h6`, default `h3`) to fit the page outline.
- Keyboard: Enter or Space opens or closes the focused section. ArrowDown and ArrowUp move to the next or previous header, wrapping. Home and End jump to the first or last header.
- Every header is its own tab stop; arrows are an addition, not a roving tab index.
- Disabled sections carry `aria-disabled`. Arrow keys still land on them because they are not removed from the focus list.
- The chevron rotates and the state is in `aria-expanded`, so colour is not the only cue.
- Reduced motion: the spring is dropped, as in Collapsible.
- Touch target and announcements: none beyond the expanded state.

## Consistency

- Do not nest an Accordion in an Accordion panel.
- Keep `multiple` the same for every Accordion on a screen of the same kind.
- Item `id` values must be unique and stable, since open state is keyed by id.

## Do and don't

| Do                                           | Don't                                    |
| -------------------------------------------- | ---------------------------------------- |
| Parallel titles: "Cancellations", "Deposits" | Mix questions, nouns and sentences       |
| `headingLevel` matched to the page           | Leave every Accordion at `h3`            |
| `multiple` when guests compare sections      | Force one open when comparing is the job |
| Stable `id` per item                         | Use array index as `id` and reorder      |

## Gaps

- No controlled open state, so a parent cannot open a section after first render.
- Arrow keys do not skip disabled sections.
- Open state is lost when the Accordion unmounts, and content is unmounted when a section closes.
