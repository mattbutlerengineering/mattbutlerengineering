# UX skills audit, December 2026

Components and apps, judged against the ten other `ux-design` skills in `wondelai/skills`. The `refactoring-ui` pass is in [refactoring-ui-2026-12.md](./refactoring-ui-2026-12.md). The Owner accepted all eight draft ADRs on 2027-01-01 (#15533). Each takes effect when it lands in `docs/adr/` with its change.

## Scores

| Skill                     | Score       | Main reason                                                            |
| ------------------------- | ----------- | ---------------------------------------------------------------------- |
| UX Heuristics             | 5/10        | Unhelpful errors, missing undo                                         |
| Design of Everyday Things | 6/10        | Hard to know what happened or to recover                               |
| Microinteractions         | 9/10        | Generous: the loading-button defect (U4) touches every `isLoading` use |
| Web Typography            | 5/10        | Invisible prose links, long lines, inverted phone headings             |
| Top Design                | 5/10        | Marketing and rialto-web only                                          |
| iOS HIG                   | 3/10        | Web parts only. Unchecked rows could raise it to 6                     |
| Improve Retention         | 7/10        | No drop-off is measured                                                |
| Lean UX                   | 3/10        | Outcomes are not measured                                              |
| Steve Jobs Design Review  | 4/10        | Verdict "not done": no cold use, no device demo                        |
| Hooked                    | Not applied | Staff use a work tool and guests book rarely. No habit loop needed     |

Scope: source on `origin/main` and CI screenshots from `main` at 1280 and 375, mocked data. Nothing was run. "Checked" marks a finding confirmed a second time in the code. The others come from one read.

## Findings

Paths are under `apps/hospitality/src/` unless stated.

### High

| ID  | Finding                                                                                                                                                                         | Fix                                                            | Checked            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------ |
| U1  | Waitlist "Cancel" removes a party in one tap, with no confirm or undo (`pages/WaitlistPage.tsx` `handleCancel`)                                                                 | Rename to "Remove" and offer Undo or confirm                   | Yes                |
| U2  | Every staff "not found" says "That reservation's gone ... Refreshing the grid", including on Menus (`i18n/catalogs/en-US.json` `apiError.notFound`). Breaks ADR-044 and ADR-057 | Neutral default. Booking screens pass their own wording        | Yes                |
| U3  | The event proposal page takes a $200 deposit and shows no cancellation terms. PR #15528 adds them                                                                               | Land #15528, then check the terms sit by the button on a phone | No                 |
| U4  | Rialto `Button isLoading` sets native `disabled`, so keyboard focus is lost on every save. Breaks ADR-057                                                                       | Use `aria-disabled` and a click guard                          | Yes                |
| U5  | `apps/marketing/src/data/projects.ts` claims "offline-capable PWA support". Hospitality has no manifest, no PWA plugin, and unregisters service workers                         | Claim only that today's bookings stay on an open screen        | Yes                |
| U6  | Nothing measures where guests or staff drop off. No page-view analytics, no booking step counts                                                                                 | Counts only, no personal data (ADR-105)                        | No                 |
| U7  | Signed-in phone screens show two menu buttons, one for the portfolio site and one for the app. Chrome takes 113px before the page title                                         | App navigation only when signed in (ADR-104)                   | Yes, in screenshot |
| U8  | Links inside paragraphs look like text: `reset.css` strips the underline and marketing story pages add none                                                                     | Underline prose links (ADR-101)                                | Yes                |

### Medium

| ID  | Finding                                                                                                                                       | Fix                                                    | Checked            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------ |
| U9  | Proposal decline panel shows "Cancel", "Decline proposal" and "Request changes" together. Decline is final in one press                       | "Back" instead of "Cancel". Confirm Decline            | No                 |
| U10 | Booking dialogs lose typed input on a backdrop tap or Escape                                                                                  | Ask before discarding (ADR-100)                        | No                 |
| U11 | "Tonight" beside the timeline date arrows opens close and pause controls. It does not go to today                                             | Label "Close or pause" and move it out of the date row | No                 |
| U12 | Table status cannot be stepped back after a wrong tap                                                                                         | Undo toast after each change (ADR-099)                 | No                 |
| U13 | Bare numbers: blocks read "4 · 6:00 PM" and phone cards end "4 guests · 1"                                                                    | "Table 1", and label the party size                    | Yes, in screenshot |
| U14 | One table state has two names: "Seated / Needs bussing" and "Occupied / Dirty"                                                                | Use the floor words (add to draft ADR-092)             | No                 |
| U15 | About 20 files show a pending action by swapping the label and disabling. `TableActionDrawer` marks every action busy at once. Breaks ADR-057 | `isLoading` on the pressed button, after U4            | No                 |
| U16 | 134 stylesheets use `:hover` and one gates it for touch. Breaks ADR-074                                                                       | Gate Button, Card and tables first                     | Yes                |
| U17 | Offline banner and stale floor plan pulses ignore reduced motion. Literal durations in rialto, hospitality and gen. Breaks ADR-033            | Add the guard and use tokens                           | No                 |
| U18 | Host stand floor plan on a phone is at 43%, tables are too small to tap, and the label hides round tables' status color                       | Open the list view first on narrow screens             | No                 |
| U19 | A host stand tablet can sleep: no screen wake lock anywhere                                                                                   | Wake lock on Host stand and Timeline                   | Yes                |
| U20 | No app icon or manifest for "Add to Home Screen"                                                                                              | Add both, no service worker (ADR-106)                  | Yes                |
| U21 | Phone marketing home: the h1 (33px) is smaller than the section h2s (48px)                                                                    | ADR-102                                                | No                 |
| U22 | Story pages run about 90 characters per line. The phone hero subtitle is 13px                                                                 | ADR-103                                                | No                 |

### Low

- The dashboard "OPEN" sign is boxed like a button.
- The guest invite envelope looks like an empty field.
- "Download .ics" is jargon.
- The staff cancel dialog presets the reason to "Guest cancelled".
- "Reservations 3" sits above "All statuses · 4", which counts the cancelled one.
- The floor name chip covers table 1.
- Reservations shows "06:00 PM" where other screens show "6:00 PM".
- Headings wrap with orphans, and story headings sit on their paragraphs.
- ADR-075 view transitions are missing on rialto-web, though `motion.md` says they exist.
- Gen's auth loading screen is a bare "Loading...".

### What works

- Booking form validation waits for blur or submit and focuses the first bad field.
- Cancel, no-show and delete dialogs say what will happen.
- Clearing a table offers Undo, and toasts pause on hover and focus.
- Guest inputs have the right keyboard types and autofill hints.
- No dark patterns seen in the guest screens.

## Proposed ADRs

Numbers start at 099, after the drafts 092-098 in the refactoring-ui audit. All are provisional.

### ADR-099: A one-press destructive action offers Undo or confirms (U1, U9, U12)

- **Decision:** reversible actions happen at once with an Undo toast. Irreversible ones use a destructive `ConfirmDialog` naming the thing and the result. "Cancel" means only "close without doing anything".
- **Consequences:** some actions need a server restore route first. Routine seating stays one tap.
- **Alternative:** confirm everything. Staff would click through by habit.

### ADR-100: Typed input is not discarded by accident (U10)

- **Decision:** a dirty `Dialog` or `Drawer` asks before a backdrop tap or Escape closes it. Rialto provides it.
- **Consequences:** one new prop. Values filled by chat count as dirty.
- **Alternative:** never close on backdrop. It slows every read-only dialog.

### ADR-101: Links in running text are underlined (U8)

- **Decision:** a link inside a sentence is underlined at rest. Nav lists, buttons and row actions are exempt. Rialto provides one prose-link style.
- **Consequences:** some baselines shift. A check can flag unstyled anchors in paragraphs.
- **Alternative:** color alone. It failed contrast before (#14211), and gold is not allowed as text.

### ADR-102: On public sites the page title is the largest heading (U21)

- **Decision:** at every width on marketing and rialto-web, the h1 is larger than any h2.
- **Consequences:** section headings step down on phones. Baselines shift.
- **Alternative:** change `Heading` defaults in rialto. Other apps rely on them.

### ADR-103: Reading text is at least 16px and at most about 65ch (U22)

- **Decision:** applies to paragraphs on marketing, rialto-web and guest pages. Staff data, labels and captions are exempt.
- **Consequences:** story text narrows while cards and images stay wide.
- **Alternative:** narrow the whole container. It squeezes cards and screenshots.

### ADR-104: Signed-in hospitality pages carry only the app's navigation (U7)

- **Decision:** no site bar when signed in. One menu button, with one link back to the site. The signed-out showcase keeps the bar.
- **Consequences:** more room on phone and tablet. The shell needs a per-route hide state (see ADR-084).
- **Alternative:** keep both bars and change one icon. It keeps the lost height and the wrong exit.

### ADR-105: Each user-facing feature names one behavior it should change (U6)

- **Decision:** a PRD with a user surface states the assumption, one counts-only measure and a keep-or-drop bar. The retro reports the number, or "no users".
- **Consequences:** guest booking needs step counts. No personal data.
- **Alternative:** a third-party analytics SDK. It adds consent, CSP and privacy work.

### ADR-106: Hospitality is an installable web app, not an offline app (U5, U19, U20)

- **Decision:** ship an icon and manifest, keep no service worker, and promise only that loaded data stays on an open screen. Service screens hold a wake lock.
- **Consequences:** an honest claim and no stale bundles. A reload still needs a network.
- **Alternative:** a full offline shell. No venue has asked for it.

## Suggested order

1. U1, U2, U4 and U5: small fixes that staff, guests or visitors feel.
2. ADR-099 and ADR-100: prevent lost work during service.
3. ADR-104 and U18, U19: the host stand on a phone or tablet.
4. ADR-105, then the public-site typography drafts.

## Not checked

- No browser, device, screen reader, keyboard or slow network. Motion and focus were judged from code.
- Booking steps 2 to 4 and the confirmation screen have no screenshots, so the main guest flow is only partly audited.
- `apps/gen` has no screenshots and was barely sampled. Most rialto components and many hospitality screens were not reviewed.
- Dark theme, RTL, other locales, Host and Manager roles, 200% zoom and load performance.
- Open PRs #15525, #15527, #15528 and #15531 change hospitality pages, so recheck those findings after they merge.
