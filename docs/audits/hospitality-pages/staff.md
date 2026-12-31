# Hospitality page audit: staff (signed-in) routes

> Status, 2026-12-30: every issue this report cites, other than #15215, has since been closed. Findings and screenshots predate some of those fixes, so recheck against `main` before filing anything.

Half of #15215. Guest and public routes are audited separately. Ranking follows
[PRODUCT.md](../../../PRODUCT.md): what a venue or guest feels comes first.

## Method and limits

- Route list from the router in `apps/hospitality/src/main.tsx` (the signed-in `<App />` branch).
- App run locally with a fake OIDC session and the e2e API mocks (`e2e/api-mocks.ts`), plus extra
  mocks for briefing, table status, end of service, explain, walk, history, activity and group.
  Fixture data, one venue, an admin account, clock at 18:30 UTC.
- Desktop shots are 1280 px wide, phone shots 375 px (touch), both at device scale 1. Long pages are
  captured taller, up to 1800 px (desktop) or 2000 px (phone), so Settings, Terminology and the
  availability guide are cut off.
- Not seen: tablet width, dark theme, other locales, the Host and Manager roles, populated states
  for waitlist, blocks, date exceptions, alternate schedules, history, activity and recovery cases,
  open dialogs and drawers, and the walk page's 3D scene (the headless browser could not draw it).
- Judged from screenshots and targeted source reads. Nothing was tested on a real device or with
  real staff.

## Verdict summary

| Route                                             | Verdict                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `/timeline` (also `/`) Timeline                   | improve                                                                                    |
| `/dashboard` Dashboard                            | merge (Owner decides) with Tonight's Service and The night in numbers; until then, improve |
| `/group` Group command center                     | improve                                                                                    |
| `/briefing` Tonight's Service                     | keep, improve the summary                                                                  |
| `/host` Host stand                                | keep, improve on phone                                                                     |
| `/reservations` Reservations                      | keep, improve on phone                                                                     |
| `/waitlist` Waitlist                              | improve                                                                                    |
| `/guests` Guests                                  | improve (split into tabs)                                                                  |
| `/night` The night in numbers                     | improve (candidate to absorb the Dashboard's trends)                                       |
| `/activity` Activity                              | keep, improve on phone                                                                     |
| `/events` Events                                  | keep, improve                                                                              |
| `/events/:id` Event request detail                | keep                                                                                       |
| `/availability` Availability overview             | keep                                                                                       |
| `/availability/booking-rules` Booking rules       | keep, improve                                                                              |
| `/availability/history` Availability history      | merge into Activity (Owner decides)                                                        |
| `/availability/calendar` Availability calendar    | keep, improve                                                                              |
| `/availability/schedules` Weekly schedules        | improve                                                                                    |
| `/availability/exceptions` Date exceptions        | keep                                                                                       |
| `/availability/blocks` Blocks                     | keep                                                                                       |
| `/availability/floor-plans` Floor plans list      | improve                                                                                    |
| `/availability/floor-plans/:id` Floor plan editor | keep, improve                                                                              |
| `/availability/explain` Explain this day          | keep                                                                                       |
| `/availability/explain/walk` Walk a request       | merge into Explain this day (Owner decides)                                                |
| `/help/availability` How availability works       | merge with Terminology into one Help page (Owner decides)                                  |
| `/terminology` Terminology                        | merge into Help (Owner decides)                                                            |
| `/menus` Menus                                    | keep                                                                                       |
| `/menus/:menuId` Menu editor                      | improve                                                                                    |
| `/booking-widget` Booking widget                  | keep                                                                                       |
| `/chat` Chat                                      | keep, fix phone input                                                                      |
| `/profile` Profile                                | merge into Settings (Owner decides)                                                        |
| `/settings` Settings                              | improve (split)                                                                            |
| `/admin` Admin users                              | remove (Owner decides)                                                                     |
| `/onboarding` Onboarding                          | keep, improve on phone                                                                     |
| `*` Not found (signed in)                         | keep                                                                                       |

Already filed, so not repeated as new work: #15200 (closed), #15201, #15203 (closed), #15205,
#15206, #15209, #15213.

## Across every page

- On a phone there are two identical-looking menu buttons stacked: the site menu in the top bar and
  the app menu beside the breadcrumb. Deep breadcrumbs also wrap to two lines.
- Signed-in staff see the portfolio site's navigation (Home, Design System, Gen Playground,
  Engineering) above the dashboard on the mattbutlerengineering.com host. It costs a row on every
  screen and means nothing to a venue.
- At 1280×800 the dashboard needs about 455 px of extra scrolling on every page with the side
  rail, which holds 20 or more entries. Account and Admin items sit below the fold.

## Routes

### Timeline: `/timeline` (also `/`)

| Desktop                                              | Phone                                            |
| ---------------------------------------------------- | ------------------------------------------------ |
| ![Timeline, desktop](img/staff/timeline-desktop.jpg) | ![Timeline, phone](img/staff/timeline-phone.jpg) |

**Why it exists.** The default screen: who sits where, when, tonight.

**Primary action.** Seat a walk-in or act on a booking. Clear: `Walk-in` is the one primary button and bookings are blocks on the grid.

**Improvements.**

- Phone: the date row, four stat tiles, the time-upgrade bar and filter chips take about 600 of 812 px, so one booking shows above the fold. Collapse the tiles into one line.
- The `Disabled · 0 moved · View changes (0)` bar shows when time upgrades are off (`TimeUpgradeStatusBar` renders in every mode). Hide it when the mode is off and there are no changes.
- `Reservations 4` includes the cancelled booking, while Dashboard says 3 for the same day.

**Verdict: improve.**

### Dashboard: `/dashboard`

| Desktop                                                | Phone                                              |
| ------------------------------------------------------ | -------------------------------------------------- |
| ![Dashboard, desktop](img/staff/dashboard-desktop.jpg) | ![Dashboard, phone](img/staff/dashboard-phone.jpg) |

**Why it exists.** Answers "how is tonight going?" (theme 2), and holds lapsing guests, deposit exposure, channels and turned-away demand.

**Primary action.** No single one. Five equal secondary buttons sit under six tiles, so nothing leads.

**Improvements.**

- `Today's reservations` (3) disagrees with Timeline and Reservations (4): one excludes cancelled and no-shows, the others include them.
- Much of it repeats Timeline, Reservations and Tonight's Service. Move tonight's counts to Tonight's Service and the trends (turned away, channels, lapsing) to an insights page.
- Six large tiles push today's bookings below the fold on a phone.

**Verdict: merge (Owner decides) with Tonight's Service and The night in numbers; until then, improve.**

### Group command center: `/group`

| Desktop                                                       | Phone                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| ![Group command center, desktop](img/staff/group-desktop.jpg) | ![Group command center, phone](img/staff/group-phone.jpg) |

**Why it exists.** An owner of several venues compares tonight across them.

**Primary action.** Open one venue's Host stand, Timeline or Briefing. Clear.

**Improvements.**

- `$240.00` overflows its stat tile at both widths.
- Tiles are a box inside a box. Use one surface per figure.
- With one venue in the group the totals repeat the single card below. Show totals from two venues up.

**Verdict: improve.**

### Tonight's Service: `/briefing`

| Desktop                                                       | Phone                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| ![Tonight's Service, desktop](img/staff/briefing-desktop.jpg) | ![Tonight's Service, phone](img/staff/briefing-phone.jpg) |

**Why it exists.** The pre-shift read for the team: who is coming, occasions, requests.

**Primary action.** Read it at the line-up. The list is clear.

**Improvements.**

- No headline for the night: total covers, bookings, peak time, count of occasions and requests. Staff have to count cards.
- Both cards say `Table 1` in mock data; a flag for a double-booked or unassigned table would help, if the data allows it.

**Verdict: keep, improve the summary.**

### Host stand: `/host`

| Desktop                                            | Phone                                          |
| -------------------------------------------------- | ---------------------------------------------- |
| ![Host stand, desktop](img/staff/host-desktop.jpg) | ![Host stand, phone](img/staff/host-phone.jpg) |

**Why it exists.** The door: floor state, waitlist and next arrivals together.

**Primary action.** `Seat` an arriving party. Clear, and the best-focused screen in the app.

**Improvements.**

- Phone: the floor plan fits to 43% and table labels become tiny. Offer zoom to section, or a table list, and check the tap size of a table.
- `Alice Joh…` truncates the name. Let the name wrap before the party size.
- Carol Davis has no `Seat` button and nothing says why.
- No walk-in or add-to-waitlist button here; the host has to leave the stand.

**Verdict: keep, improve on phone.**

### Reservations: `/reservations`

| Desktop                                                      | Phone                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------- |
| ![Reservations, desktop](img/staff/reservations-desktop.jpg) | ![Reservations, phone](img/staff/reservations-phone.jpg) |

**Why it exists.** Find, filter and manage a day's bookings.

**Primary action.** `New reservation`. Clear.

**Improvements.**

- Phone: each card ends in a full-width `View` button, about one booking and a half per 400 px. Make the card the tap target.
- `View` opens the Timeline with the booking selected, which the label does not say.
- Desktop stat tiles repeat the Timeline's; one summary line is enough.

**Verdict: keep, improve on phone.**

### Waitlist: `/waitlist`

| Desktop                                              | Phone                                            |
| ---------------------------------------------------- | ------------------------------------------------ |
| ![Waitlist, desktop](img/staff/waitlist-desktop.jpg) | ![Waitlist, phone](img/staff/waitlist-phone.jpg) |

**Why it exists.** Queue walk-ins and tell them when the table is ready.

**Primary action.** Add a party, then notify or seat the next one.

**Improvements.**

- The add form is always open and first, so on a phone the queue starts below about 800 px. Show the queue first with an `Add` button that opens the form (populated queue not seen).
- The empty state's `Add a Guest` duplicates the form directly above it.

**Verdict: improve.**

### Guests: `/guests`

| Desktop                                          | Phone                                        |
| ------------------------------------------------ | -------------------------------------------- |
| ![Guests, desktop](img/staff/guests-desktop.jpg) | ![Guests, phone](img/staff/guests-phone.jpg) |

**Why it exists.** Guest directory, Regulars Club and the Recovery Desk (unhappy guests to follow up).

**Primary action.** Find a guest. Search is there, but `Add Guest` is the highlighted action.

**Improvements.**

- Three jobs stacked on one page. The Recovery Desk, the time-sensitive one, is at the very bottom. Give it its own tab or route, with a count in the nav.
- The VIP / Regular / New / Corporate tiles take a screen on a phone and do not appear to filter. Turn them into filter chips.
- `Regulars Club` settings (days early, weekly cap) are venue configuration in the middle of a directory.

**Verdict: improve (split into tabs).**

### The night in numbers: `/night`

| Desktop                                                       | Phone                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| ![The night in numbers, desktop](img/staff/night-desktop.jpg) | ![The night in numbers, phone](img/staff/night-phone.jpg) |

**Why it exists.** The morning-after look: covers, turns, no-shows, rating, open recovery cases.

**Primary action.** Pick a date and read. Clear.

**Improvements.**

- `Open recovery cases` links nowhere (the page has no links). Link it to the Recovery Desk.
- The time-upgrade pilot card shows even when the pilot is `Disabled`, and is bigger than the night's own empty figures. Hide it when off.
- No comparison with last week or with the same weekday, so a number has no meaning on its own.

**Verdict: improve (candidate to absorb the Dashboard's trends).**

### Activity: `/activity`

| Desktop                                              | Phone                                            |
| ---------------------------------------------------- | ------------------------------------------------ |
| ![Activity, desktop](img/staff/activity-desktop.jpg) | ![Activity, phone](img/staff/activity-phone.jpg) |

**Why it exists.** Audit trail: who changed what.

**Primary action.** Find one change. The filters are there.

**Improvements.**

- Two chip rows, an actor picker, two dates and a search box fill a phone screen before any entry. Collapse into one `Filter` button.
- `From` / `To` repeat the `Tonight` preset. Show them only for a custom range.
- Card content alignment was filed as #15213, since closed (not visible here: the mock returns no entries).
- Test drift: the shared e2e mock wraps this response in `{ data }`, the endpoint schema does not, so the page shows a load error under `mockApi`.

**Verdict: keep, improve on phone.**

### Events: `/events`

| Desktop                                          | Phone                                        |
| ------------------------------------------------ | -------------------------------------------- |
| ![Events, desktop](img/staff/events-desktop.jpg) | ![Events, phone](img/staff/events-phone.jpg) |

**Why it exists.** The owner's inbox for large-party requests.

**Primary action.** Open a new request and reply. The card is clickable but has no visible affordance; `+ New Event Inquiry` is the loud button.

**Improvements.**

- Lead with new requests; make the inquiry button secondary.
- The pipeline strip reads `$0.00` four times, including for a new request that has no price yet. Hide amounts until a proposal exists.

**Verdict: keep, improve.**

### Event request detail: `/events/:id`

| Desktop                                                              | Phone                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| ![Event request detail, desktop](img/staff/event-detail-desktop.jpg) | ![Event request detail, phone](img/staff/event-detail-phone.jpg) |

**Why it exists.** Decide on one request.

**Primary action.** `Build proposal`, with `Decline` beside it. Very clear.

**Improvements.**

- Show whether the requested date and time are free, so the owner can answer without opening the calendar.
- Empty fields (`Not given`) take as much room as real ones.

**Verdict: keep.**

### Availability overview: `/availability`

| Desktop                                                               | Phone                                                             |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- |
| ![Availability overview, desktop](img/staff/availability-desktop.jpg) | ![Availability overview, phone](img/staff/availability-phone.jpg) |

**Why it exists.** The rules that decide what guests can book, in order of precedence.

**Primary action.** Change tonight, or edit a rule. Clear and well structured.

**Improvements.**

- `Check a date` is an empty box with no hint of what happens next.
- `Change tonight` is a small underlined link, though it is the urgent job. Make it a button.

**Verdict: keep.**

### Booking rules: `/availability/booking-rules`

| Desktop                                                           | Phone                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Booking rules, desktop](img/staff/av-booking-rules-desktop.jpg) | ![Booking rules, phone](img/staff/av-booking-rules-phone.jpg) |

**Why it exists.** Online limits (notice, horizon, party size, pacing) and the deposit policy.

**Primary action.** `Save`. Two separate Save buttons on one page.

**Improvements.**

- Deposits are money policy buried under booking rules. Give them their own rail item.
- `Changes here are not listed in History` reads as a warning; say where they can be seen, or list them.

**Verdict: keep, improve.**

### Availability history: `/availability/history`

| Desktop                                                            | Phone                                                          |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| ![Availability history, desktop](img/staff/av-history-desktop.jpg) | ![Availability history, phone](img/staff/av-history-phone.jpg) |

**Why it exists.** What changed in availability, with undo.

**Primary action.** Undo the last change. Not visible in the empty state.

**Improvements.**

- Overlaps Activity filtered to Availability (the page even links there). Keep it for undo, or move undo into Activity and drop this page.
- The empty state could say which changes will appear.

**Verdict: merge into Activity (Owner decides).**

### Availability calendar: `/availability/calendar`

| Desktop                                                              | Phone                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| ![Availability calendar, desktop](img/staff/av-calendar-desktop.jpg) | ![Availability calendar, phone](img/staff/av-calendar-phone.jpg) |

**Why it exists.** A month view of which hours cover each date, with close and pause.

**Primary action.** Close or change a date. `Close…` is visible; tapping a day is not signposted.

**Improvements.**

- The page is titled `Availability`, the same as the overview. Title it `Calendar`.
- Regular days are blank cells. Show open hours or a closed mark per day.
- The phone view lists only two days under a `Month` toggle, with no sign that others are hidden or why.

**Verdict: keep, improve.**

### Weekly schedules: `/availability/schedules`

| Desktop                                                          | Phone                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Weekly schedules, desktop](img/staff/av-schedules-desktop.jpg) | ![Weekly schedules, phone](img/staff/av-schedules-phone.jpg) |

**Why it exists.** The regular week per service.

**Primary action.** Edit a service's hours. Possible, but buried in repetition.

**Improvements.**

- 28 `Edit` / `Remove` buttons for a week where all days match. Group identical days into one row, or make the cell the edit target.
- Phone: the table scrolls sideways and shows three days, with `Remove` as prominent as `Edit`.

**Verdict: improve.**

### Date exceptions: `/availability/exceptions`

| Desktop                                                          | Phone                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Date exceptions, desktop](img/staff/av-exceptions-desktop.jpg) | ![Date exceptions, phone](img/staff/av-exceptions-phone.jpg) |

**Why it exists.** Holidays and one-off hours.

**Primary action.** `Add date exception`. Clear.

**Improvements.**

- The empty state says nothing about what an exception is. Lead with the `13 holidays not planned` prompt, which is the useful thing here.

**Verdict: keep.**

### Blocks: `/availability/blocks`

| Desktop                                             | Phone                                           |
| --------------------------------------------------- | ----------------------------------------------- |
| ![Blocks, desktop](img/staff/av-blocks-desktop.jpg) | ![Blocks, phone](img/staff/av-blocks-phone.jpg) |

**Why it exists.** Closures and pauses of the venue, a channel, section or table.

**Primary action.** `Add block`. Clear; `Pause online` beside it.

**Improvements.**

- `Blocks` here, `Closures and pauses` on the overview, `Close…` on the calendar: one word is needed.
- The empty state gives no example of when to use it.

**Verdict: keep.**

### Floor plans list: `/availability/floor-plans`

| Desktop                                                            | Phone                                                          |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| ![Floor plans list, desktop](img/staff/av-floor-plans-desktop.jpg) | ![Floor plans list, phone](img/staff/av-floor-plans-phone.jpg) |

**Why it exists.** Choose or create a room layout.

**Primary action.** Open a plan. The card works.

**Improvements.**

- The preview is a generic icon. Show the actual layout.
- With one plan the list is a needless step; the rail already links to it. Open the plan directly when there is only one.
- Phone: `Delete` is always visible on the card. Move it into a menu.

**Verdict: improve.**

### Floor plan editor: `/availability/floor-plans/:id`

| Desktop                                                                   | Phone                                                                 |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![Floor plan editor, desktop](img/staff/av-floor-plan-editor-desktop.jpg) | ![Floor plan editor, phone](img/staff/av-floor-plan-editor-phone.jpg) |

**Why it exists.** Draw tables, walls and joinable combinations. Feeds what can be booked.

**Primary action.** `+ Add Table`, then `Saved`. Clear on desktop.

**Improvements.**

- Phone: the canvas fits to 39% and drawing is impractical. Say so, or offer a list editor there.
- The table list shows bare `1`, `2`. Add seats and section.
- The status legend (seated, needs bussing) is service state, not layout.

**Verdict: keep, improve.**

### Explain this day: `/availability/explain`

| Desktop                                                        | Phone                                                      |
| -------------------------------------------------------------- | ---------------------------------------------------------- |
| ![Explain this day, desktop](img/staff/av-explain-desktop.jpg) | ![Explain this day, phone](img/staff/av-explain-phone.jpg) |

**Why it exists.** Why a time is or is not bookable: answers a guest or owner on the spot.

**Primary action.** Read the reason and follow the fix link. Very clear.

**Improvements.**

- Little to change. Heading levels are large for the amount of content; tighten so more times fit.

**Verdict: keep.**

### Walk a request: `/availability/explain/walk`

| Desktop                                                   | Phone                                                 |
| --------------------------------------------------------- | ----------------------------------------------------- |
| ![Walk a request, desktop](img/staff/av-walk-desktop.jpg) | ![Walk a request, phone](img/staff/av-walk-phone.jpg) |

**Why it exists.** One request replayed gate by gate.

**Primary action.** Step to the stopping gate and follow its fix link.

**Improvements.**

- The 3D passage takes a large blank box above the facts when it cannot draw. Hide the canvas on failure and keep it below the answer.
- `Reason code: blocked` and `gates` are engine words.
- Explain already gives the reason and fix for each time. Fold this in as an expandable row.

**Verdict: merge into Explain this day (Owner decides).**

### How availability works: `/help/availability`

| Desktop                                                                     | Phone                                                                   |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| ![How availability works, desktop](img/staff/help-availability-desktop.jpg) | ![How availability works, phone](img/staff/help-availability-phone.jpg) |

**Why it exists.** Staff guide to the precedence rules.

**Primary action.** Read the part you need. A long page with no contents list.

**Improvements.**

- Add a contents list, or show each section beside the editor it explains.
- Shows the main side rail while the other availability pages show the availability rail.

**Verdict: merge with Terminology into one Help page (Owner decides).**

### Terminology: `/terminology`

| Desktop                                                    | Phone                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| ![Terminology, desktop](img/staff/terminology-desktop.jpg) | ![Terminology, phone](img/staff/terminology-phone.jpg) |

**Why it exists.** Shared vocabulary for the team.

**Primary action.** Look up a word. No search or contents list.

**Improvements.**

- Add search or anchors.
- `Back to settings` is an odd exit for a page reached from the nav.

**Verdict: merge into Help (Owner decides).**

### Menus: `/menus`

| Desktop                                        | Phone                                      |
| ---------------------------------------------- | ------------------------------------------ |
| ![Menus, desktop](img/staff/menus-desktop.jpg) | ![Menus, phone](img/staff/menus-phone.jpg) |

**Why it exists.** Build guest menus and mark dishes sold out during service.

**Primary action.** `New menu`. Clear.

**Improvements.**

- Two identical `New menu` buttons in the empty state. Keep one.

**Verdict: keep.**

### Menu editor: `/menus/:menuId`

| Desktop                                                    | Phone                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| ![Menu editor, desktop](img/staff/menu-editor-desktop.jpg) | ![Menu editor, phone](img/staff/menu-editor-phone.jpg) |

**Why it exists.** Edit dishes, publish, print the QR code, mark sold out.

**Primary action.** During service it is marking a dish sold out, but that toggle sits below name, slug, status and QR settings.

**Improvements.**

- Put sections and dishes first; move name, slug and QR into a `Settings` disclosure.
- The heading stays `Menus`; show the menu's name.
- No link to see the menu as a guest.

**Verdict: improve.**

### Booking widget: `/booking-widget`

| Desktop                                                          | Phone                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Booking widget, desktop](img/staff/booking-widget-desktop.jpg) | ![Booking widget, phone](img/staff/booking-widget-phone.jpg) |

**Why it exists.** Get the public booking link, QR and embed code, and preview the guest view.

**Primary action.** `Copy link`. Clear.

**Improvements.**

- Phone: the Desktop / Tablet / Mobile preview switch has no use.
- Venue theme lives in Settings while the preview lives here. Put them together.

**Verdict: keep.**

### Chat: `/chat`

| Desktop                                      | Phone                                    |
| -------------------------------------------- | ---------------------------------------- |
| ![Chat, desktop](img/staff/chat-desktop.jpg) | ![Chat, phone](img/staff/chat-phone.jpg) |

**Why it exists.** Ask about tonight and make changes with confirmation.

**Primary action.** Type a question or tap a starter. Clear on desktop.

**Improvements.**

- Phone: the input is squeezed to about a third of the width beside `mic` and `Send`, and wraps its placeholder over three lines.
- Related issues, since closed: #15205, #15206, #15209.

**Verdict: keep, fix phone input.**

### Profile: `/profile`

| Desktop                                            | Phone                                          |
| -------------------------------------------------- | ---------------------------------------------- |
| ![Profile, desktop](img/staff/profile-desktop.jpg) | ![Profile, phone](img/staff/profile-phone.jpg) |

**Why it exists.** Your own name and arrival-chime setting.

**Primary action.** `Edit Profile`. Clear, but lost among developer details.

**Improvements.**

- A live session countdown, a token-lifetime bar and a user ID mean nothing to venue staff.
- `Member since` and `Last updated` appear twice.
- Move name and chime into Settings. See #15201 for showing who is signed in.

**Verdict: merge into Settings (Owner decides).**

### Settings: `/settings`

| Desktop                                              | Phone                                            |
| ---------------------------------------------------- | ------------------------------------------------ |
| ![Settings, desktop](img/staff/settings-desktop.jpg) | ![Settings, phone](img/staff/settings-phone.jpg) |

**Why it exists.** Personal preferences and all venue configuration.

**Primary action.** Change one setting. Hard: about 20 cards in one scroll (over 10,000 px on a phone) with a Save per card.

**Improvements.**

- Split into tabs or sub-routes: You, Venue profile, Guest messages, Team, Assistant and integrations.
- Cards that only link elsewhere (`Venue`, `Help`) can go once the nav covers them.
- A disabled `Autonomous` button repeats five times outside its segmented control. Say it once.

**Verdict: improve (split).**

### Admin users: `/admin`

| Desktop                                              | Phone                                            |
| ---------------------------------------------------- | ------------------------------------------------ |
| ![Admin users, desktop](img/staff/admin-desktop.jpg) | ![Admin users, phone](img/staff/admin-phone.jpg) |

**Why it exists.** Read-only list of platform user accounts (`/api/v1/users`). No venue job: venue teams are under Settings.

**Primary action.** None beyond search.

**Improvements.**

- Remove it from the venue app, or at least from the venue nav. The breadcrumb reads `Admin > Admin`.
- `/admin` is gated to admins, so venue managers never see it.

**Verdict: remove (Owner decides).**

### Onboarding: `/onboarding`

| Desktop                                                  | Phone                                                |
| -------------------------------------------------------- | ---------------------------------------------------- |
| ![Onboarding, desktop](img/staff/onboarding-desktop.jpg) | ![Onboarding, phone](img/staff/onboarding-phone.jpg) |

**Why it exists.** First venue setup (theme 3).

**Primary action.** `Next`. Clear on desktop.

**Improvements.**

- Phone: the brand block and stepper take about 290 px, so `Next` falls below the fold. Shrink the block.
- `Back` shows on step 1. Only step 1 was seen.

**Verdict: keep, improve on phone.**

### Not found (signed in): `*`

| Desktop                                                            | Phone                                                          |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| ![Not found (signed in), desktop](img/staff/not-found-desktop.jpg) | ![Not found (signed in), phone](img/staff/not-found-phone.jpg) |

**Why it exists.** Catches a bad or stale link.

**Primary action.** `Back to tonight's service`. Very clear.

**Improvements.**

- None.

**Verdict: keep.**

### Redirect-only routes

No page of their own, so no screenshot. Verdict for all: keep while old links may exist.

| Route                                                                                       | Goes to                                         |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `/floor-plans`, `/floor-plans/:id`                                                          | the same plan under `/availability/floor-plans` |
| `/availability/hours`, `/availability/seasonal`, `…/seasonal/new`, `…/seasonal/:scheduleId` | Weekly schedules                                |
| `/availability/seasonal/compare`                                                            | Weekly schedules, compare view                  |
| `/availability/special-dates`                                                               | Date exceptions                                 |
| `/availability/closures`                                                                    | Blocks                                          |
| `/availability/map`, `/setup/hours`                                                         | Availability overview                           |
| `/setup`                                                                                    | `SetupRedirect` (not followed here)             |
| `/callback`                                                                                 | the deep link carried through sign-in           |

## Ranked change list

Venue- and guest-felt first. Duplicates were checked with `gh api search/issues`.

### 1. Make tonight's counts agree across Dashboard, Timeline and Reservations

- [ ] For one day with a cancelled and a no-show booking, all three show the same reservation and cover numbers.
- [ ] Any figure that includes cancelled bookings says so in its label.
- [ ] A test covers the shared rule.

Existing issue: none found.

### 2. Menu editor: dishes and sold-out toggles first, with a guest preview link

- [ ] On a 375×812 screen the first dish's sold-out toggle is visible without scrolling.
- [ ] The heading names the menu.
- [ ] An Active menu has a link that opens its public page.

Existing issue: none found.

### 3. Phone: put tonight's content above the fold on Timeline and Waitlist

- [ ] At 375×812 the Timeline shows at least three bookings without scrolling.
- [ ] At 375×812 the Waitlist shows the queue before the add form.

Existing issue: none found.

### 4. Recovery Desk: its own tab, reachable from The night in numbers

- [ ] The desk is reachable in one tap from the nav or a Guests tab, without scrolling past the directory.
- [ ] `Open recovery cases` on `/night` links to it.
- [ ] An open-case count is visible before entering.

Existing issue: none found (#13688 built the desk, closed).

### 5. Host stand: usable floor on a phone, and say why a party has no Seat button

- [ ] Every table on the phone floor view has a 44 px target or a list equivalent.
- [ ] Guest names are not truncated at 375 px.
- [ ] An arrival without `Seat` shows a reason.
- [ ] Walk-in can be started from the stand.

Existing issue: none found.

### 6. Chat: full-width input on a phone

- [ ] At 375 px the text field spans the panel width, with mic and Send below or inside it.
- [ ] The placeholder fits on at most two lines.

Existing issue: none found; related, since closed, #15205, #15209.

### 7. Hide time-upgrade surfaces while the feature is off

- [ ] With mode off and no changes, `/timeline` shows no upgrade bar and `/night` no pilot card.
- [ ] With the mode on, or with past changes, both still show.

Existing issue: none found; related open #13127.

### 8. One menu button on phone, and no portfolio nav inside the signed-in app

- [ ] At 375 px a signed-in page shows one menu button that reaches app pages.
- [ ] Signed-in dashboard pages do not show Design System, Gen Playground or Engineering links (Owner decides).

Existing issue: none found.

### 9. Tonight's Service: a summary line for the line-up

- [ ] The top of `/briefing` shows covers, bookings, peak time and counts of occasions and requests for the chosen date and period.

Existing issue: none found.

### 10. Weekly schedules: group identical days

- [ ] A week with the same hours every day renders one editable row per service.
- [ ] No sideways scroll at 375 px.

Existing issue: none found.

### 11. Availability calendar: own title and visible day state

- [ ] The page heading is `Calendar`.
- [ ] Each day cell shows open hours or closed.
- [ ] The phone view says which days it lists.

Existing issue: none found.

### 12. Split Settings into sections

- [ ] Each section has its own URL.
- [ ] No section needs more than three phone screens of scrolling.
- [ ] A Host sees only sections they can save.

Existing issue: none found; related closed #14580.

### 13. Phone tidy-up: Reservations, Activity, Onboarding

- [ ] Tapping a reservation card opens it; no per-card full-width button.
- [ ] Activity filters collapse into one control at 375 px.
- [ ] Onboarding step 1 shows `Next` at 375×812 and no `Back`.

Existing issue: related, since closed, #15213 (Activity card alignment).

### 14. Small fixes: Group tile overflow, duplicate empty-state buttons, events `$0.00`, walk canvas

- [ ] `$240.00` stays inside its tile at 375 and 1280 px.
- [ ] Menus and Waitlist empty states add no second copy of a visible action.
- [ ] Events shows no amount for a request without a proposal.
- [ ] A failed 3D scene leaves no empty box.

Existing issue: none found; related closed #14853 (event expiry).

### 15. Merge the Dashboard into Tonight's Service and The night in numbers (Owner: `ready-for-human`)

- [ ] Every Dashboard figure has one named home or is dropped by decision.
- [ ] `/dashboard` redirects, and the nav has one fewer item.

Existing issue: none found; closed #10235 noted Home duplicating Timeline.

### 16. Merge Profile into Settings (Owner: `ready-for-human`)

- [ ] Name and arrival chime are editable in Settings.
- [ ] Session countdown and user ID are gone from the staff UI.
- [ ] `/profile` redirects.

Existing issue: none found; related, since closed, #15201.

### 17. Remove Admin users from the venue app (Owner: `ready-for-human`)

- [ ] The venue nav has no `Users` entry.
- [ ] `/admin` redirects or moves to a platform-only tool.

Existing issue: none found.

### 18. Consolidate availability side pages: Help, Walk, History (Owner: `ready-for-human`)

- [ ] Terminology and the guide are one Help page with a contents list; old URLs redirect.
- [ ] The walk opens from a row in Explain.
- [ ] Undo is available from one history view only.

Existing issue: none found.
