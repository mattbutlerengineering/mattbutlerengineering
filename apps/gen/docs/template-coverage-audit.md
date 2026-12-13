# Template Gallery Coverage Audit

Which components in the AI-generation catalog does at least one Template Gallery prompt
reach for, and which does none of them ask for?

Regenerated for #9655 against the catalog as it stands after the widening in #9524 and the
components added since (FileUpload, Listbox, TagsInput). Earlier passes of this document
are in `git log`; none of their numbers carry over.

## Result

`apps/gen/src/components/TemplateGallery.tsx` ships **44** templates. They reach
**71 of 78** catalog components.

Unreached (7): ErrorBoundary, GlobalNav, GuestCards, Navbar, ReservationList, SourceChip, SplitScreenExit.

Before #9655 the gallery had 38 templates reaching 54 of 77. The 15 components it gained
are CommandPalette, ContextMenu, FileUpload, HoverCard, ImageUpload, Meter, Progress,
SegmentedControl, Sidebar, Slider, Tag, TagsInput, TextArea, ThemeToggle and Tree.

## What "reached" means, and its limit

Each template is a free-text `prompt` handed to the generator. There is no prompt to
component mapping: the model picks components at run time. "Reached" means the prompt's
wording plausibly steers the model toward that component, by naming it or by describing
what it is for. It is a judgement about the **prompt** text (not the `description` field),
and it is not a guarantee that the model emits the component. No generation was run to
produce this document.

Two rules keep the judgement honest:

- **One phrase, one component.** When a phrase fits a specific component better than a
  general one, only the specific one is credited. "A confirmation Dialog" reaches
  ConfirmDialog, not Dialog; Dialog is reached separately by `modal-form-dialog`.
- **Semantic matches are marked.** A row marked _semantic_ below rests on a description of
  purpose with no component name in it. Those are the weakest claims in the table.

## What is pinned by a test

`src/components/TemplateGallery.coverage.test.tsx` holds this audit as data. Every claim
in the table below is a template id plus a phrase, and the test fails if that phrase is no
longer in that template's prompt. It also fails when:

- a component joins or leaves the catalog without being classified as reached, implied or
  unreached;
- the counts above change (catalog size, template count, reached, unreached);
- this document's counts or its unreached list disagree with the test.

So a reworded prompt, a new template or a wider catalog all force this file to be
revisited. What the test cannot check is whether a phrase really steers the model; that
part stays a judgement.

`src/components/TemplateGallery.catalog.test.tsx` is the opposite guard: no template
description or prompt may name an off-catalog rialto component or a plain-language
equivalent (chart, calendar, date picker, toast). Anything off-catalog the model
improvises renders as a silent SeamFallback placeholder. Adding a component to the catalog
is a separate decision; do not widen that guard to dodge it.

## The catalog being measured

The generator can only use `catalog.componentNames` from `@mbe/rialto-catalog/catalog`.
Counted from source for this pass:

- `packages/rialto/src/components/` has **103** component directories (`_ambient` is a
  shared utility directory, not a component).
- **86** of them have a co-located `*.catalog.ts`.
- **8** of those are marked `include: false` and are kept out of the catalog: Calendar,
  ChatPanel, DatePicker, DateRange, Form, FormField, TimePicker, Toast.
- That leaves **78** components on offer.

The 18 directories with no catalog metadata are Chalkboard, Champagne, Constellation,
Contour, DustMotes, Ember, FeedbackDialog, Fireflies, FlipDot, Letterboard, NeonSign,
SilkFlow, SplitFlap, Steam, TapeChart, Toolbar, VisuallyHidden and WatchLoader. The
decorative and ambient ones were deferred on purpose by #9524 and are out of scope here.

The previous revision of this document gave the catalog as "82 of 97". That figure counted
`*.catalog.ts` files and did not subtract the `include: false` ones.

## Usage counts

The usage column is one signal: occurrences of `\b<ComponentName>\b` across
`apps/hospitality/src` and `apps/rialto-web/src` (`.ts` and `.tsx` files), counted fresh for
this pass. It shows which components are proven in shipping product surfaces, and it is
what ranks the unreached list.

## Coverage table (all 78 catalog components)

| Component        | Reached?    | Template and the phrase the claim rests on                                                                                     | Usage |
| ---------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ | ----- |
| Accordion        | Yes         | app-shell ("built from an Accordion"), compact-toolbar ("accordion panel")                                                     | 19    |
| Alert            | Yes         | notification-center ("alert messages")                                                                                         | 315   |
| AppBar           | Yes         | app-shell ("an AppBar")                                                                                                        | 0     |
| AspectRatio      | Yes         | blog-layout ("featured image"), _semantic_                                                                                     | 10    |
| Autocomplete     | Yes         | feature-flags-panel ("autocomplete search field")                                                                              | 26    |
| Avatar           | Yes         | team-directory ("an avatar"), blog-layout ("author bio")                                                                       | 60    |
| Badge            | Yes         | analytics-dashboard ("Badges showing"), capacity-monitor ("a badge")                                                           | 372   |
| Banner           | Yes         | notification-center ("announcement banner")                                                                                    | 67    |
| BarChart         | Yes         | analytics-dashboard ("a BarChart")                                                                                             | 0     |
| Breadcrumb       | Yes         | docs-wiki-page ("breadcrumb trail")                                                                                            | 39    |
| Button           | Yes         | secure-verification ("resend code Button"), delete-confirmation-flow ("delete Button"), modal-form-dialog ("Add Guest button") | 1698  |
| Card             | Yes         | analytics-dashboard ("KPI cards"), kanban-board ("task cards"), restaurant-reservations-board ("a Card listing")               | 730   |
| Checkbox         | Yes         | delete-confirmation-flow ("acknowledgment Checkbox"), survey-form ("checkboxes for")                                           | 169   |
| Collapsible      | Yes         | timeline ("expandable details"), _semantic_                                                                                    | 33    |
| Combobox         | Yes         | compact-toolbar ("combobox field")                                                                                             | 15    |
| CommandPalette   | Yes (#9655) | command-search-palette ("Command palette")                                                                                     | 20    |
| ConfirmDialog    | Yes         | settings-modal-flow and delete-confirmation-flow ("confirmation Dialog")                                                       | 59    |
| ContextMenu      | Yes (#9655) | floor-plan-browser ("right-click menu")                                                                                        | 7     |
| DataList         | Yes         | record-detail-panel, sales-dashboard, integration-handshake (each names "DataList")                                            | 245   |
| DataTable        | Yes         | analytics-dashboard ("recent activity DataTable"), data-table ("Sortable, filterable data table")                              | 41    |
| DateRangePicker  | Yes         | covers-report ("DateRangePicker")                                                                                              | 2     |
| DepartureBoard   | Yes         | live-departures-board ("a DepartureBoard")                                                                                     | 22    |
| Dialog           | Yes         | modal-form-dialog ("opens a Dialog")                                                                                           | 96    |
| DisabledTooltip  | Yes         | command-search-palette ("a tooltip on any unavailable command"), delete-confirmation-flow ("starts disabled with a Tooltip")   | 23    |
| Divider          | Implied     | layout primitive, no prompt names it                                                                                           | 146   |
| Drawer           | Yes         | settings-modal-flow ("slide-out Drawer")                                                                                       | 92    |
| DropdownMenu     | Yes         | row-actions-menu ("opens a DropdownMenu")                                                                                      | 28    |
| EmptyState       | Yes         | loading-empty-states ("a friendly EmptyState")                                                                                 | 104   |
| ErrorBoundary    | No          |                                                                                                                                | 10    |
| FileUpload       | Yes (#9655) | guest-list-import ("drops in a CSV file")                                                                                      | 6     |
| Footer           | Yes         | docs-wiki-page ("site footer")                                                                                                 | 34    |
| GlobalNav        | No          |                                                                                                                                | 20    |
| GuestCards       | No          |                                                                                                                                | 2     |
| Handshake        | Yes         | integration-handshake ("a Handshake instrument")                                                                               | 70    |
| Heading          | Yes         | help-center-page ("section headings")                                                                                          | 163   |
| Hero             | Yes         | landing-page ("with hero"), app-shell ("a hero section")                                                                       | 41    |
| HoverCard        | Yes (#9655) | command-search-palette ("a hover card")                                                                                        | 20    |
| IconButton       | Yes         | compact-toolbar ("icon buttons")                                                                                               | 45    |
| ImageUpload      | Yes (#9655) | menu-item-editor ("a photo upload")                                                                                            | 3     |
| Input            | Yes         | appointment-scheduler ("an Input for"), settings-modal-flow ("Toggles and Inputs")                                             | 354   |
| InputGroup       | Yes         | checkout-form ("shipping, payment"), _semantic_                                                                                | 22    |
| Kbd              | Yes         | keyboard-shortcuts ("physical keyboard key")                                                                                   | 67    |
| Listbox          | Yes         | host-stand-sections ("Listbox")                                                                                                | 7     |
| MasterOverride   | Yes         | feature-flags-panel ("a master override toggle")                                                                               | 27    |
| Meter            | Yes (#9655) | capacity-monitor ("as meters")                                                                                                 | 54    |
| Navbar           | No          |                                                                                                                                | 10    |
| NavigationMenu   | Yes         | app-shell ("NavigationMenu")                                                                                                   | 6     |
| NumberInput      | Yes         | inventory-editor ("stepper-based number inputs")                                                                               | 32    |
| PageHeader       | Yes         | docs-wiki-page ("a page header")                                                                                               | 208   |
| Pagination       | Yes         | data-table ("pagination")                                                                                                      | 42    |
| PinInput         | Yes         | secure-verification ("6-digit PinInput")                                                                                       | 26    |
| Popover          | Yes         | appointment-scheduler ("a Popover")                                                                                            | 19    |
| Progress         | Yes (#9655) | survey-form and guest-list-import ("a progress bar")                                                                           | 56    |
| ReservationList  | No          |                                                                                                                                | 37    |
| ScrollArea       | Yes         | activity-log-panel ("fixed-height ScrollArea")                                                                                 | 12    |
| SegmentedControl | Yes (#9655) | preferences-panel ("a segmented control")                                                                                      | 75    |
| Select           | Yes         | survey-form ("a select for")                                                                                                   | 368   |
| Sidebar          | Yes (#9655) | manager-back-office ("a sidebar")                                                                                              | 12    |
| Skeleton         | Yes         | loading-empty-states ("Skeleton loading placeholders")                                                                         | 186   |
| Slider           | Yes (#9655) | survey-form ("sliders for rating")                                                                                             | 26    |
| SourceChip       | No          |                                                                                                                                | 4     |
| SplitScreenExit  | No          |                                                                                                                                | 5     |
| Stack            | Implied     | layout primitive, no prompt names it                                                                                           | 1482  |
| Stat             | Yes         | analytics-dashboard, sales-dashboard, metrics-ticker (each names "Stat"), manager-back-office ("headline numbers")             | 85    |
| StatusLED        | Yes         | admin-dashboard ("system health indicators"), _semantic_                                                                       | 29    |
| Steps            | Yes         | registration-form ("Multi-step"), _semantic_                                                                                   | 58    |
| Table            | Yes         | sales-dashboard ("top products Table"), restaurant-reservations-board, pricing-page, guest-list-import ("a table of the rows") | 693   |
| Tabs             | Yes         | tabbed-settings-panel ("organized into tabs"), appointment-scheduler ("Tabs for the available days")                           | 31    |
| Tag              | Yes (#9655) | guest-list-import ("a short tag")                                                                                              | 239   |
| TagsInput        | Yes (#9655) | menu-item-editor ("a tags field")                                                                                              | 6     |
| Text             | Implied     | typography primitive, no prompt names it                                                                                       | 3073  |
| TextArea         | Yes (#9655) | survey-form and menu-item-editor ("a text area")                                                                               | 54    |
| ThemeToggle      | Yes (#9655) | manager-back-office ("theme toggle")                                                                                           | 4     |
| TimeSlots        | Yes         | appointment-scheduler ("available time slots"), _semantic_                                                                     | 2     |
| Timeline         | Yes         | timeline ("Activity timeline")                                                                                                 | 104   |
| Toggle           | Yes         | preferences-panel ("a list of toggles"), settings-modal-flow ("Toggles and Inputs")                                            | 95    |
| Tooltip          | Yes         | help-center-page ("help Tooltips")                                                                                             | 54    |
| Tree             | Yes (#9655) | floor-plan-browser ("as a tree")                                                                                               | 12    |

Reached: 68 by a claim, plus 3 implied primitives, makes 71. Unreached: 7.

## The unreached seven, ranked by usage

| Rank | Component       | Usage | Why no template asks for it                                                                                                     |
| ---- | --------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1    | ReservationList | 37    | A chat-reply element. Its rows are copied from a tool result (`localTime`, raw `status`), which a gallery prompt does not have. |
| 2    | GlobalNav       | 20    | The bar that moves between this site's own apps. Not a screen a visitor would ask to have generated.                            |
| 3    | ErrorBoundary   | 10    | A safety wrapper with no text of its own. Nobody asks for one by describing a screen.                                           |
| 4    | Navbar          | 10    | A side navigation panel, the same job as Sidebar. A prompt that says "a sidebar" names Sidebar, so Navbar is not credited.      |
| 5    | SplitScreenExit | 5     | A closing transition for a finished flow, not something a still screen shows.                                                   |
| 6    | SourceChip      | 4     | A numbered citation that cites a record the chat reply already holds. A still gallery screen has no claim to cite.              |
| 7    | GuestCards      | 2     | A chat-reply element like ReservationList: cards are filled from a guest lookup tool's result.                                  |

Listbox and DateRangePicker were the two gaps worth a template; both now have one
(host-stand-sections, covers-report). The seven above are unreached for a reason that a
prompt should not paper over.

## Templates changed by #9655

Four prompts were reworded and four templates added. Each is written as a request for a
real screen, and names a component only where a person plausibly would.

| Template (`id`)        | Change   | Category     | Components it newly reaches           |
| ---------------------- | -------- | ------------ | ------------------------------------- |
| survey-form            | reworded | Forms        | Slider, TextArea, Progress            |
| preferences-panel      | reworded | Forms        | SegmentedControl                      |
| capacity-monitor       | reworded | Feedback     | Meter                                 |
| command-search-palette | reworded | Feedback     | CommandPalette, HoverCard             |
| floor-plan-browser     | added    | Data Display | Tree, ContextMenu                     |
| menu-item-editor       | added    | Forms        | ImageUpload, TagsInput (and TextArea) |
| guest-list-import      | added    | Forms        | FileUpload, Tag (and Progress, Table) |
| manager-back-office    | added    | Dashboards   | Sidebar, ThemeToggle (and Stat)       |

The four rewordings undo swaps made by #7421, when these components were off-catalog and
the prompts were moved onto substitutes (Select, Input and Tabs for text areas and a progress bar,
Tabs for a segmented control, counters for meters, Dialog and Combobox for hover cards in a
command search). The components those prompts used in the meantime are all still reached,
by these or by other templates.

Of the 27 components #9524 cataloged, ChatPanel is `include: false` and 22 of the other 26
are now reached. The four that are not are ErrorBoundary, GlobalNav,
Navbar and SplitScreenExit, for the reasons in the table above.
