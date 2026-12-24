# Component guidance

One page per component: when to use it, copy, states, accessibility, consistency, do and don't. Pages state what the source and tests show, so a statement here that the code contradicts is a bug in the page. They link to, and do not restate, the [decision tree](../decision-tree/index.md), the [content guide](../content/index.md), the [patterns](../patterns/index.md), the [token rules](../../CLAUDE.md) and the [responsive checklist](../../../../docs/ui-quality/responsive.md).

New component: copy [TEMPLATE.md](TEMPLATE.md) to `<Name>.md`. `scripts/component-guidance.test.ts` fails a component that has no page and is not in `docs/components/guidance-baseline.json`. That baseline is a ratchet: it only shrinks. Writing a page for a listed component means deleting its entry; the test fails until you do.

## Written

| Component                               | Job                                        |
| --------------------------------------- | ------------------------------------------ |
| [Button](Button.md)                     | Run an action                              |
| [CopyButton](CopyButton.md)             | Copy text to the clipboard with feedback   |
| [IconButton](IconButton.md)             | Run an action with an icon only            |
| [Input](Input.md)                       | One line of text                           |
| [TextArea](TextArea.md)                 | Several lines of text                      |
| [Select](Select.md)                     | Pick one value from a fixed list           |
| [Checkbox](Checkbox.md)                 | Toggle a yes or no choice                  |
| [Dialog](Dialog.md)                     | Modal task or detail                       |
| [ConfirmDialog](ConfirmDialog.md)       | Ask a yes or no question                   |
| [Alert](Alert.md)                       | Inline message about one area              |
| [Banner](Banner.md)                     | Page-level message                         |
| [Toast](Toast.md)                       | Brief result message                       |
| [AgentActivity](AgentActivity.md)       | What the agent is doing, by step           |
| [PlanPreview](PlanPreview.md)           | Steps to approve before they run           |
| [EmptyState](EmptyState.md)             | Nothing to show yet                        |
| [Skeleton](Skeleton.md)                 | Loading placeholder                        |
| [DropdownMenu](DropdownMenu.md)         | List of actions from a trigger             |
| [Tag](Tag.md)                           | Removable or selectable label              |
| [Badge](Badge.md)                       | Status or count label                      |
| [SourceChip](SourceChip.md)             | Cite the record behind a claim             |
| [Wizard](Wizard.md)                     | Multi-step form                            |
| [Toggle](Toggle.md)                     | Switch a setting on or off                 |
| [InputGroup](InputGroup.md)             | Join a field and its button                |
| [Form](Form.md)                         | Validate fields on submit                  |
| [FormField](FormField.md)               | Connect a field to Form validation         |
| [Slider](Slider.md)                     | Pick a number by position                  |
| [SegmentedControl](SegmentedControl.md) | Switch between a few options               |
| [PinInput](PinInput.md)                 | Fixed-length code entry                    |
| [NumberInput](NumberInput.md)           | Number with steppers                       |
| [TagsInput](TagsInput.md)               | Free-text tags as chips                    |
| [Listbox](Listbox.md)                   | Always-visible option list                 |
| [FileUpload](FileUpload.md)             | Pick or drop files                         |
| [ImageUpload](ImageUpload.md)           | Pick or drop one image                     |
| [Combobox](Combobox.md)                 | Search and pick from a list                |
| [Autocomplete](Autocomplete.md)         | Text with suggestions                      |
| [DatePicker](DatePicker.md)             | Pick one date                              |
| [PromptStarters](PromptStarters.md)     | Starter cards on an empty chat             |
| [FollowUpChips](FollowUpChips.md)       | Next steps after a reply                   |
| [ChoiceCard](ChoiceCard.md)             | Clarifying question with answers           |
| [ChatHistory](ChatHistory.md)           | Find and resume past chats                 |
| [AgentLabel](AgentLabel.md)             | Mark agent-written work                    |
| [AgentMark](AgentMark.md)               | Compact agent presence state mark          |
| [ContextChip](ContextChip.md)           | Show what the agent can see                |
| [UndoToast](UndoToast.md)               | Say the agent saved, with Undo             |
| [Progress](Progress.md)                 | Show task completion or a wait             |
| [Meter](Meter.md)                       | Show a level inside a range                |
| [StatusLED](StatusLED.md)               | Show a state as a dot                      |
| [ErrorBoundary](ErrorBoundary.md)       | Fallback for a render error                |
| [Tooltip](Tooltip.md)                   | Short hint on hover or focus               |
| [DisabledTooltip](DisabledTooltip.md)   | Say why a control is disabled              |
| [Popover](Popover.md)                   | Click-opened panel by a control            |
| [HoverCard](HoverCard.md)               | Rich preview on hover or focus             |
| [Drawer](Drawer.md)                     | Edge panel for secondary content           |
| [FeedbackDialog](FeedbackDialog.md)     | Report a bug or idea                       |
| [Stack](Stack.md)                       | Space children in a row or column          |
| [Divider](Divider.md)                   | Rule between sections                      |
| [Card](Card.md)                         | Group related content in a panel           |
| [Heading](Heading.md)                   | Page and section titles                    |
| [Text](Text.md)                         | Body, caption and label text               |
| [Tabs](Tabs.md)                         | Switch between peer panels                 |
| [Breadcrumb](Breadcrumb.md)             | Show where a page sits                     |
| [Pagination](Pagination.md)             | Page through a long list                   |
| [Steps](Steps.md)                       | Progress through a flow                    |
| [Avatar](Avatar.md)                     | Picture or initials for a person           |
| [Stat](Stat.md)                         | One headline figure with a change          |
| [Kbd](Kbd.md)                           | Show a key or shortcut                     |
| [Collapsible](Collapsible.md)           | Show or hide one section                   |
| [Accordion](Accordion.md)               | Stack of sections, one or many open        |
| [Navbar](Navbar.md)                     | Side panel with search, user and links     |
| [Sidebar](Sidebar.md)                   | Collapsible nav for app sections           |
| [Footer](Footer.md)                     | Page footer, utility or rich               |
| [Toolbar](Toolbar.md)                   | Related controls as one tab stop           |
| [PageHeader](PageHeader.md)             | Page title band with path and actions      |
| [AppBar](AppBar.md)                     | Slim top bar with brand and actions        |
| [GlobalNav](GlobalNav.md)               | Cross-app bar for this site                |
| [NavigationMenu](NavigationMenu.md)     | Top links with dropdown groups             |
| [DataTable](DataTable.md)               | Sortable grid with row selection           |
| [Table](Table.md)                       | Read-only table with column sorting        |
| [DataList](DataList.md)                 | Label and value pairs for one record       |
| [Timeline](Timeline.md)                 | Events in order with status                |
| [Tree](Tree.md)                         | Nested items to expand and select          |
| [HospitalityScene](HospitalityScene.md) | Low-fidelity animated hospitality vignette |
| [TiltCard](TiltCard.md)                 | Physical 3D tilt/flip card primitive       |
| [PaymentCard](PaymentCard.md)           | 3D masked payment and deposit card preview |
| [LoyaltyCard](LoyaltyCard.md)           | Venue-themed 3D member loyalty card        |

Every other component is listed in `guidance-baseline.json` and still needs a page, in batches by docs category (form-fields, feedback, layout, data-display, navigation, overlays). Tracking issue: #11925.
