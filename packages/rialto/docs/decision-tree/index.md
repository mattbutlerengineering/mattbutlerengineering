# Component decision tree

<!-- Generated from decision-tree.json by scripts/render-decision-tree.mjs. Edit the JSON, then run the script. -->

Start from the job, not the component name. Each group has a flowchart and a lookup table. The machine-readable source is [decision-tree.json](./decision-tree.json); agents read that file.

Related: [patterns](../patterns/index.md) (how components combine), [content design](../content/index.md) (the words), and the older [master decision tree](../quick-reference/master-decision-tree.md) (form-level detail). How loading, success and failure show is decided in [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md).

Groups: [Tell the user something](#tell-the-user-something), [Ask the user to confirm or decide](#ask-the-user-to-confirm-or-decide), [Choose from options](#choose-from-options), [Enter data](#enter-data), [Show data](#show-data), [Navigate](#navigate), [Show progress and loading](#show-progress-and-loading), [Reveal more detail](#reveal-more-detail), [Show status and counts](#show-status-and-counts), [Lay out and structure](#lay-out-and-structure), [Decoration and ambient effects](#decoration-and-ambient-effects).

## Tell the user something

```mermaid
flowchart TD
  A[Tell the user something] --> B{Must they act before continuing?}
  B -- yes --> C[Dialog]
  B -- no --> D{How long does it matter?}
  D -- a moment --> E[Toast]
  D -- whole page --> F[Banner]
  D -- one region --> G[Alert]
  D -- one field --> H[FormField helper or error text]
```

| I need to...                                             | Use              | Not this, because...                                    |
| -------------------------------------------------------- | ---------------- | ------------------------------------------------------- |
| Confirm a quick result that needs no follow-up           | `Toast`          | Alert: it stays on the page and clutters the screen.    |
| Warn about something affecting the whole page or account | `Banner`         | Toast: it vanishes before staff can read it.            |
| Explain a problem or note inside one region              | `Alert`          | Banner: it implies the whole page is affected.          |
| Say what is wrong with one field                         | `FormField`      | Toast: the message is detached from the field.          |
| Interrupt for something that blocks the task             | `Dialog`         | Banner: it can be ignored.                              |
| Show a section has nothing in it yet                     | `EmptyState`     | Alert: empty is not an error.                           |
| Catch a render crash and offer a retry                   | `ErrorBoundary`  | Alert: it cannot catch thrown render errors.            |
| Ask the user for feedback on the product                 | `FeedbackDialog` | Dialog: FeedbackDialog already has the form and states. |

## Ask the user to confirm or decide

```mermaid
flowchart TD
  A[Ask the user to decide] --> B{Destructive or hard to undo?}
  B -- yes --> C[ConfirmDialog]
  B -- no --> D{Needs a form or long content?}
  D -- short, blocks the task --> E[Dialog]
  D -- keeps the page in view --> F[Drawer]
  D -- a lot of room --> G[Own page]
```

| I need to...                                          | Use              | Not this, because...                                                                       |
| ----------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------ |
| Confirm a delete, cancel or other hard-to-undo action | `ConfirmDialog`  | Dialog: ConfirmDialog already wires focus, labels and the destructive button.              |
| Collect a few fields and block until done             | `Dialog`         | Drawer: it hides that the task is blocking.                                                |
| Edit details while the list stays visible             | `Drawer`         | Dialog: it covers the context the user is comparing against.                               |
| Offer a reversible action                             | `Toast`          | ConfirmDialog: ask for confirmation only when undo is not possible; offer undo in a toast. |
| Run a command by name or shortcut                     | `CommandPalette` | DropdownMenu: it cannot search.                                                            |

## Choose from options

```mermaid
flowchart TD
  A[Choose from options] --> B{One or many?}
  B -- many --> C{How many options?}
  C -- up to 5 --> D[Checkbox]
  C -- free text allowed --> E[TagsInput]
  C -- more --> F[Listbox]
  B -- one --> G{How many options?}
  G -- 2 to 5 compact --> H[SegmentedControl]
  G -- 2 to 5 described --> I[RadioGroup via Checkbox group]
  G -- 5 to 15 --> J[Select]
  G -- 15 or more or async --> K{Free text allowed?}
  K -- no --> L[Combobox]
  K -- yes --> M[Autocomplete]
  A --> N{On or off?}
  N -- applies now --> O[Toggle]
  N -- on submit --> D
```

| I need to...                                                | Use                | Not this, because...                                   |
| ----------------------------------------------------------- | ------------------ | ------------------------------------------------------ |
| On or off that applies immediately                          | `Toggle`           | Checkbox: a checkbox implies a submit step.            |
| On or off, or several picks, applied on submit              | `Checkbox`         | Toggle: a toggle implies immediate effect.             |
| One of 2 to 5, compact and horizontal                       | `SegmentedControl` | Select: it hides options that fit on screen.           |
| One of 5 to 15, short labels                                | `Select`           | SegmentedControl: it overflows.                        |
| One of 15 or more, searchable or loaded async, fixed values | `Combobox`         | Select: no search.                                     |
| One value from suggestions where free text is allowed       | `Autocomplete`     | Combobox: it rejects values outside the list.          |
| Pick from a visible list inside a panel                     | `Listbox`          | Select: Select collapses the list behind a trigger.    |
| Collect several free-text values                            | `TagsInput`        | Input: it holds one value.                             |
| Pick a reservation time from open times                     | `TimeSlots`        | TimePicker: TimeSlots only offers times that are open. |

## Enter data

```mermaid
flowchart TD
  A[Enter data] --> B{What kind?}
  B -- short text --> C[Input]
  B -- long text --> D[TextArea]
  B -- number --> E{Exact?}
  E -- exact --> F[NumberInput]
  E -- approximate --> G[Slider]
  B -- date --> H[DatePicker]
  B -- date range --> I[DateRangePicker]
  B -- time --> J[TimePicker]
  B -- fixed code --> K[PinInput]
  B -- file --> L[FileUpload]
  B -- image --> M[ImageUpload]
```

| I need to...                                   | Use                            | Not this, because...                           |
| ---------------------------------------------- | ------------------------------ | ---------------------------------------------- |
| A short line of text                           | `Input`                        | TextArea: it invites an essay.                 |
| A prefix, suffix or attached button on a field | `InputGroup`                   | Absolute-positioned custom markup.             |
| Several lines of text                          | `TextArea`                     | Input: it cannot wrap.                         |
| An exact number such as party size             | `NumberInput`                  | Slider: it cannot hit an exact value reliably. |
| An approximate value on a range                | `Slider`                       | NumberInput: exact entry is not needed.        |
| A single date                                  | `DatePicker`, `Calendar`       | Input: free-typed dates are error-prone.       |
| A start and end date                           | `DateRangePicker`, `DateRange` | Two DatePickers: they cannot enforce order.    |
| A time of day                                  | `TimePicker`                   | Input: free-typed times are error-prone.       |
| A fixed-length code                            | `PinInput`                     | Input: no per-digit focus handling.            |
| A document or file                             | `FileUpload`                   | Input type=file: no drag, progress or errors.  |
| An image with preview                          | `ImageUpload`                  | FileUpload: no preview or crop.                |
| A labelled field with helper and error text    | `FormField`, `Form`            | A bare input with a custom label.              |

## Show data

```mermaid
flowchart TD
  A[Show data] --> B{Shape of the data?}
  B -- columns, sort, filter --> C[DataTable]
  B -- simple rows --> D[Table]
  B -- label and value pairs --> E[DataList]
  B -- hierarchy --> F[Tree]
  B -- events in order --> G[Timeline]
  B -- numbers over time --> H[BarChart]
  B -- grouped content --> I[Card]
  B -- one number --> J[Stat]
```

| I need to...                                                             | Use               | Not this, because...                                              |
| ------------------------------------------------------------------------ | ----------------- | ----------------------------------------------------------------- |
| Many rows with sorting, filtering or editing                             | `DataTable`       | Table: it has no sort or filter behaviour.                        |
| A numbered citation that opens the record behind a claim in a chat reply | `SourceChip`      | Badge: it is a read-only label, not a link.                       |
| A small static grid of rows and columns                                  | `Table`           | DataTable: it is more than the task needs.                        |
| Label and value pairs about one thing                                    | `DataList`        | Table: there is no column structure.                              |
| A hierarchy the user expands                                             | `Tree`            | Accordion: it does not nest deeply.                               |
| Events in time order                                                     | `Timeline`        | Table: order is the point.                                        |
| Compare quantities                                                       | `BarChart`        | Table: shape is lost.                                             |
| A self-contained group of content                                        | `Card`            | A bordered div.                                                   |
| A person's picture or initials                                           | `Avatar`          | Image: no fallback.                                               |
| Today's reservations in a list                                           | `ReservationList` | Table: ReservationList carries status, party size and vocabulary. |
| The floor plan across rooms and time                                     | `TapeChart`       | Timeline: it has no room axis.                                    |
| Guest profiles with risk and visits                                      | `GuestCards`      | Card: GuestCards uses the shared guest vocabulary.                |
| Arrivals and departures on a board                                       | `DepartureBoard`  | Table: the board is read at a distance.                           |

## Navigate

```mermaid
flowchart TD
  A[Navigate] --> B{Where?}
  B -- app sections --> C[Sidebar]
  B -- top bar --> D[Navbar or GlobalNav]
  B -- panels in one page --> E[Tabs]
  B -- steps in order --> F[Steps]
  B -- where am I --> G[Breadcrumb]
  B -- pages of results --> H[Pagination]
  B -- two views of the same data --> I[SegmentedControl]
  B -- a menu of links --> J[NavigationMenu]
```

| I need to...                                                  | Use                             | Not this, because...                                         |
| ------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------ |
| Top-level sections of the app                                 | `Sidebar`                       | Tabs: tabs are for panels inside a page.                     |
| A top bar with brand and global links                         | `Navbar`, `GlobalNav`, `AppBar` | Sidebar: keep one primary nav.                               |
| Switch panels within a page                                   | `Tabs`                          | Sidebar: it implies page-level navigation.                   |
| A multi-step flow with order                                  | `Steps`                         | Tabs: steps imply sequence.                                  |
| A multi-step form where later steps depend on earlier answers | `Wizard`                        | Steps alone: it only draws progress and holds no form state. |
| Show the path to the current page                             | `Breadcrumb`                    | Sidebar: the path is not the structure.                      |
| Move through pages of results                                 | `Pagination`                    | Infinite scroll: it loses the user's place.                  |
| Switch the view of the same data                              | `SegmentedControl`              | Tabs: the content is the same.                               |
| A dropdown of grouped links                                   | `NavigationMenu`                | DropdownMenu: that menu is for actions, not links.           |
| Page title and primary action                                 | `PageHeader`                    | A custom heading row.                                        |
| Page footer links                                             | `Footer`                        | Navbar.                                                      |

## Show progress and loading

```mermaid
flowchart TD
  A[Show progress or loading] --> B{Duration known?}
  B -- yes --> C[Progress]
  B -- no --> D{What is loading?}
  D -- content shape known --> E[Skeleton]
  D -- a button --> F[Button loading]
  D -- a branded wait --> G[PaperLoader or KitchenTimerLoader or WatchLoader]
  A --> H{Multi-step?}
  H -- yes --> I[Steps]
  A --> J{A level, not a task?}
  J -- yes --> K[Meter]
```

| I need to...                                       | Use                                                | Not this, because...                        |
| -------------------------------------------------- | -------------------------------------------------- | ------------------------------------------- |
| A task with known completion                       | `Progress`                                         | A spinner: it hides how long is left.       |
| Content that will appear in a known shape          | `Skeleton`                                         | A spinner: it causes layout shift.          |
| A button whose action is running                   | `Button`                                           | A page loader: it blocks unrelated work.    |
| A long unknown wait that may carry brand character | `PaperLoader`, `KitchenTimerLoader`, `WatchLoader` | These on dense staff screens: use Skeleton. |
| Where the user is in a multi-step flow             | `Steps`                                            | Progress: steps are discrete.               |
| A level against a limit, such as capacity          | `Meter`                                            | Progress: a meter is not a task.            |

## Reveal more detail

```mermaid
flowchart TD
  A[Reveal more detail] --> B{How much?}
  B -- a label --> C[Tooltip]
  B -- a short preview on hover --> D[HoverCard]
  B -- interactive content on click --> E[Popover]
  B -- sections in the page --> F{One or many open?}
  F -- one at a time --> G[Accordion]
  F -- independent --> H[Collapsible]
  B -- a lot, keep context --> I[Drawer]
  B -- actions --> J[DropdownMenu or ContextMenu]
```

| I need to...                                | Use               | Not this, because...                                    |
| ------------------------------------------- | ----------------- | ------------------------------------------------------- |
| A short label for an icon or truncated text | `Tooltip`         | Popover: tooltips never take focus.                     |
| Why a control is disabled                   | `DisabledTooltip` | Tooltip: a disabled control cannot take hover or focus. |
| A rich preview on hover                     | `HoverCard`       | Tooltip: it holds text only.                            |
| Interactive content next to a trigger       | `Popover`         | HoverCard: touch users cannot hover.                    |
| Grouped sections, one open at a time        | `Accordion`       | Collapsible: it has no group behaviour.                 |
| One section that expands in place           | `Collapsible`     | Accordion: it is more than the task needs.              |
| A menu of actions from a button             | `DropdownMenu`    | NavigationMenu: it is for links.                        |
| Actions on right-click or long-press        | `ContextMenu`     | DropdownMenu: it needs a trigger button.                |
| A keyboard shortcut hint                    | `Kbd`             | Plain text.                                             |
| A long list inside a fixed height           | `ScrollArea`      | A raw overflow container.                               |

## Show status and counts

```mermaid
flowchart TD
  A[Show status or count] --> B{What?}
  B -- a status word --> C[Badge]
  B -- a user-selectable label --> D[Tag]
  B -- live on or off state --> E[StatusLED]
  B -- a headline number --> F[Stat]
  B -- a level --> G[Meter]
```

| I need to...                                 | Use         | Not this, because...       |
| -------------------------------------------- | ----------- | -------------------------- |
| A status word with a tone, such as Confirmed | `Badge`     | Tag: it is interactive.    |
| A label the user can add, select or remove   | `Tag`       | Badge: it is read-only.    |
| A live or health indicator                   | `StatusLED` | Badge: no motion or pulse. |
| A headline number with a label               | `Stat`      | Card with custom text.     |

## Lay out and structure

```mermaid
flowchart TD
  A[Lay out content] --> B{What?}
  B -- space children --> C[Stack]
  B -- heading --> D[Heading]
  B -- body text --> E[Text]
  B -- separate regions --> F[Divider]
  B -- keep a ratio --> G[AspectRatio]
  B -- landing hero --> H[Hero]
  B -- toolbar of actions --> I[Toolbar]
  B -- copy a value --> M[CopyButton]
  B -- icon only action --> J[IconButton]
  B -- text action --> K[Button]
  B -- screen reader only text --> L[VisuallyHidden]
```

| I need to...                                                                                     | Use              | Not this, because...                                                                                                                                            |
| ------------------------------------------------------------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Space children in a row or column                                                                | `Stack`          | Margins on each child.                                                                                                                                          |
| A heading with the right level                                                                   | `Heading`        | A hand-rolled h1 to h6.                                                                                                                                         |
| Body, caption or label text                                                                      | `Text`           | A bare span.                                                                                                                                                    |
| Separate two regions                                                                             | `Divider`        | A border on one child.                                                                                                                                          |
| Keep media at a ratio                                                                            | `AspectRatio`    | Fixed heights.                                                                                                                                                  |
| A landing or marketing hero                                                                      | `Hero`           | A staff screen: staff screens start with the task.                                                                                                              |
| A row of related actions                                                                         | `Toolbar`        | Loose buttons.                                                                                                                                                  |
| A text action                                                                                    | `Button`         | A link styled as a button when it navigates.                                                                                                                    |
| Copy a confirmation code, URL, ID, contact detail, or snippet to the clipboard                   | `CopyButton`     | IconButton or Button: CopyButton already handles clipboard writes, errors, animated confirmation, tooltips, localization, and polite live-region announcements. |
| An icon-only action                                                                              | `IconButton`     | Button: IconButton requires an accessible name. For copying values, use CopyButton.                                                                             |
| Text for assistive tech only                                                                     | `VisuallyHidden` | display: none, which hides it from them too.                                                                                                                    |
| Switch theme                                                                                     | `ThemeToggle`    | A custom toggle.                                                                                                                                                |
| A chat surface                                                                                   | `ChatPanel`      | A custom message list.                                                                                                                                          |
| Starter cards on an empty chat                                                                   | `PromptStarters` | A fixed list of prompts that ignores the venue's data.                                                                                                          |
| One to three next steps after a reply                                                            | `FollowUpChips`  | A row of generic questions.                                                                                                                                     |
| A clarifying question with listed answers                                                        | `ChoiceCard`     | Free text the agent has to parse.                                                                                                                               |
| Find and resume a past chat                                                                      | `ChatHistory`    | Listbox: it has no search, delete or resume.                                                                                                                    |
| Show what an agent is doing, step by step                                                        | `AgentActivity`  | A single spinner line, which hides what is happening.                                                                                                           |
| Show an agent's steps for approval before they run                                               | `PlanPreview`    | AgentActivity: it reports work already under way.                                                                                                               |
| Mark a record or card the agent wrote and explain what it did                                    | `AgentLabel`     | Badge: it cannot say what the agent did or which data it used.                                                                                                  |
| Show an agent's current presence state (idle, thinking, working, streaming, awaiting, incognito) | `AgentMark`      | StatusLED: it is a generic dot with no agent states or incognito cue. AgentLabel: it discloses what the agent wrote.                                            |
| Show which screen the agent can see, with a way to stop sharing it                               | `ContextChip`    | Tag: it removes a value, not what the agent is allowed to read.                                                                                                 |
| Tell staff the agent saved something, with an Undo and a stated window                           | `UndoToast`      | ToastProvider: its toast has no Undo window and dismisses while focused.                                                                                        |

## Decoration and ambient effects

```mermaid
flowchart TD
  A[Add decoration] --> B{Dense staff screen or field being filled in?}
  B -- yes --> C[None]
  B -- no --> D{Reduced motion?}
  D -- yes --> E[Static version only]
  D -- no --> F[Ambient or paper component, paused offscreen]
```

| I need to...                                                                  | Use                                                                                                                | Not this, because...                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| A quiet ambient backdrop on a guest or marketing surface                      | `Fireflies`, `DustMotes`, `Constellation`, `Steam`, `Ember`, `SilkFlow`, `Contour`                                 | Staff screens, or beside a field being filled in.                    |
| A paper-craft moment such as a receipt, ticket or stamp                       | `PaperEnvelope`, `PaperFold`, `PaperReceipt`, `PaperStamp`, `PaperTear`, `PaperTicket`, `StickerPeel`, `Handshake` | Routine actions done 100 times a day.                                |
| A venue sign or board look                                                    | `NeonSign`, `Chalkboard`, `Champagne`, `Letterboard`, `SplitFlap`, `FlipDot`, `SplitScreenExit`                    | Body content: decoration never carries the only copy of information. |
| A low-fidelity hospitality vignette for a guest welcome, wait or confirmation | `HospitalityScene`                                                                                                 | Dense staff tables or beside a field being filled in.                |
| A 3D interactive physical card for a payment preview or venue loyalty pass    | `TiltCard`, `PaymentCard`, `LoyaltyCard`                                                                           | Standard layout panels (use Card) or collecting raw card numbers.    |
