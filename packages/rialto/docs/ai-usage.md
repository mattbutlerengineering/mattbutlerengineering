# AI Agent Guide to Rialto

How to use Rialto when building interfaces with AI assistance.

---

## Finding Components

Rialto has 128 component directories under `src/components/`. The table lists the most used,
by category; `registry.json` lists every export.

| Category       | Components                                                                                            | When to use                |
| -------------- | ----------------------------------------------------------------------------------------------------- | -------------------------- |
| **Forms**      | Input, NumberInput, Select, Checkbox, Radio, PinInput, Slider, Toggle, TextArea                       | Collecting user input      |
| **Buttons**    | Button, CopyButton, IconButton, SegmentedControl                                                      | Triggering actions         |
| **Feedback**   | ToastProvider, Alert, Banner, Progress, Meter, Skeleton, EmptyState                                   | Communicating status       |
| **Overlays**   | Dialog, ConfirmDialog, Drawer, Popover, Tooltip, HoverCard, CommandPalette, DropdownMenu, ContextMenu | Layered content            |
| **Navigation** | Tabs, Breadcrumb, Pagination, NavigationMenu, Sidebar, Navbar, Steps                                  | Moving between views       |
| **Data**       | Table, DataList, Tree, Badge, Tag, Stat, Timeline                                                     | Displaying structured data |
| **Layout**     | Card, Stack, Divider, Collapsible, Accordion, AspectRatio, ScrollArea                                 | Structuring content        |
| **Typography** | Text, Kbd                                                                                             | Styled text                |
| **Identity**   | Avatar                                                                                                | User representation        |

Toasts: wrap the app in `ToastProvider` once, then call `useToast()`.

## Rules

How strong each rule is. **Must** and **must not** are defects if broken; **should** and
**should not** need a reason to depart from.

| Strength       | Rule                                                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Must**       | Take every color, space, radius and shadow from a `--rialto-*` token.                                                      |
| **Must**       | Give every control an accessible name: a visible `label`, or `aria-label`.                                                 |
| **Must**       | Resolve motion through `useMotionPreset()`, which handles reduced motion.                                                  |
| **Must not**   | Invent a component, prop or value. If it is not in `registry.json`, it does not exist.                                     |
| **Must not**   | Use `--rialto-accent` as a text color or a decorative background.                                                          |
| **Must not**   | Call Framer Motion's `useReducedMotion()`.                                                                                 |
| **Should**     | Use the purpose-built component (`ConfirmDialog` for a yes or no, `EmptyState` for none, `CopyButton` for clipboard copy). |
| **Should**     | Read a component's description for its `Not for` line before choosing it.                                                  |
| **Should not** | Restyle a component's internals; use its props or component tokens.                                                        |

## When no component fits

1. Search `registry.json` names and descriptions, and the guides in `docs/quick-reference/`.
2. Compose it from existing parts (`Stack`, `Card`, `Text`, `Button`) with tokens. Keep it in the
   app.
3. If it would need its own keyboard model, focus management or ARIA pattern, **stop**. Do not
   hand-roll it: file a GitHub issue labelled `area:rialto` saying what is needed and why the
   existing components do not do it, and tell the person you are building for.

## Token Rules

**Always use tokens.** Never hardcode colors, spacing, radii, or shadows.

```css
/* Correct */
background: var(--rialto-surface-elevated);
padding: var(--rialto-space-md);
border-radius: var(--rialto-radius-default);

/* Wrong */
background: #fdfcfa;
padding: 16px;
border-radius: 6px;
```

### Token prefix

All tokens use the `--rialto-*` prefix.

### Color tokens

| Token                       | Use for                                          |
| --------------------------- | ------------------------------------------------ |
| `--rialto-surface`          | Page background                                  |
| `--rialto-surface-elevated` | Cards, popovers                                  |
| `--rialto-surface-recessed` | Inputs, tracks                                   |
| `--rialto-text-primary`     | Headings, body                                   |
| `--rialto-text-secondary`   | Descriptions, labels                             |
| `--rialto-text-tertiary`    | Placeholders, timestamps                         |
| `--rialto-border`           | Default borders                                  |
| `--rialto-accent`           | Focus rings, active states, primary buttons ONLY |

### Spacing tokens

4px base unit: `--rialto-space-2xs` (4px) through `--rialto-space-4xl` (96px).

### Radius tokens (hierarchy-based)

| Token                     | Value  | Use for         |
| ------------------------- | ------ | --------------- |
| `--rialto-radius-sharp`   | 2px    | Badges, chips   |
| `--rialto-radius-default` | 6px    | Buttons, inputs |
| `--rialto-radius-soft`    | 10px   | Cards, dialogs  |
| `--rialto-radius-round`   | 9999px | Pills, avatars  |

## Common Patterns

### Component file structure

```
src/components/ComponentName/
├── ComponentName.tsx
└── ComponentName.module.css
```

### Props conventions

- `variant` — visual style; the allowed values differ per component (Button: `"primary"`, `"secondary"`, `"ghost"`). Read them from `values` in `registry.json`
- `size` — dimensions (`"sm"`, `"md"`, `"lg"`)
- `disabled` — boolean for disabled state
- All components use `forwardRef`

### Styling

- CSS Modules (`.module.css` files)
- Surface compositions from `src/styles/surfaces.module.css`
- Use `composes` to share surface patterns

### Animation

- Framer Motion for interactive animations
- CSS transitions for simple hover color changes
- Resolve transitions with `useMotionPreset()`; it is instant under reduced motion
- Presets: `precision` (0.15s crisp), `spring` (detent), `springGentle` (dialogs)

### Accessibility

- All interactive elements keyboard accessible
- Focus states use `--rialto-shadow-focus` (gold glow ring)
- ARIA attributes where semantics aren't implicit
- WCAG AA contrast (4.5:1 for normal text)
- Minimum 24x24px target size for interactive elements

## Component token overrides

Component-scoped tokens live in `src/tokens/component-tokens.css`. They let a surface or an app change one component's paint without touching its CSS:

```css
/* A lighter well for inputs on a tinted band */
[data-surface="tinted"] {
  --rialto-input-bg: var(--rialto-surface-elevated);
}
```

The file lists every one, for Button, Input, Select, Card, Tabs and the focus ring. Other components read semantic tokens directly and have no override. A token exists only if a stylesheet reads it ([ADR-098](../../../docs/adr/ADR-098-a-component-token-exists-only-if-it-is-read.md)).

## Reference files

| File                             | Purpose                                    |
| -------------------------------- | ------------------------------------------ |
| `CLAUDE.md`                      | Authoring rules, token usage, motion rules |
| `registry.json`                  | Props, values, keyboard, tagged defaults   |
| `src/tokens/`                    | All design tokens (CSS + DTCG JSON)        |
| `src/styles/surfaces.module.css` | Surface material compositions              |
| `src/showcase/App.tsx`           | Showcase application                       |
