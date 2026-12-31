# Hospitality consistency audit, December 2026

Spacing, duplicate text, hierarchy, duplicate functionality, and breadcrumb, label and URL consistency in `apps/hospitality`. Tracked in #15344. Page purpose is covered separately by the [page audit](hospitality-pages/README.md) (#15215).

Rules: [page standard](../design/hospitality-page-standard.md), ADR-086 to 089.

## Method

- Source: the route table in `src/main.tsx`, the four catalogs, page components and CSS.
- Screens: the responsive audit at 375, 768, 1024 and 1440 with a fake session and mocked API.
- Checks: `page-anatomy.test.ts`, `page-names.test.ts` and the probe's `touching` count.

Not checked: open dialogs and drawers, the Host and Manager roles, dark theme, and rendered pages in en-GB, es-MX and fr-CA. Public checkout and menu pages were not reviewed: they did not render during the audit (#15335, fixed since by #15366).

## Findings

#15336, #15338 and #15352 merged during the audit. Rows they fixed say so. #15357 merged later and names the menu in the menu record's title, and #15413 names it in the crumb.

| Topic     | Finding                                                                            | Where                                                     | Rule    | Issue  |
| --------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- | ------- | ------ |
| Spacing   | Header buttons touch (fixed by #15412)                                             | Guests, Event detail                                      | ADR-086 | #15345 |
| Spacing   | Card buttons and stacked cards touch (fixed by #15412)                             | Floor plans, Guests, Dashboard                            | ADR-086 | #15345 |
| Spacing   | Dining experiences form unstyled (fixed by #15336)                                 | Settings                                                  | ADR-049 | #15334 |
| Spacing   | 31 files draw a header with no `PageBody`, so section gaps differ                  | dashboard pages                                           | ADR-086 | #15346 |
| Width     | 7 stylesheets cap or centre their page, so headers start in different places       | availability pages, Booking widget, Settings, Terminology | ADR-086 | #15346 |
| Width     | Guest pages cap at 28rem, 600px and 64rem, not 40rem or 48rem (no check)           | Invite, Feedback, Slot alert, Proposal                    | ADR-086 | #15346 |
| Hierarchy | Stat tiles inside cards                                                            | Guests                                                    | ADR-086 | #15346 |
| Hierarchy | 22 files have a subheading as large as or larger than the title (fixed by #15413)  | Terminology is the clearest                               | ADR-087 | #15347 |
| Labels    | Record pages do not name the record ("Details", or "Floor Plan") (fixed by #15413) | Events, Menus, Floor plan                                 | ADR-048 | #15348 |
| Labels    | "Back to" links in the header (fixed by #15413)                                    | 6 pages, mostly Availability                              | ADR-046 | #15348 |
| Labels    | es-MX title and nav differ; fr-CA apostrophes differ (fixed by #15413)             | Timeline, Waitlist                                        | ADR-088 | #15348 |
| Labels    | Nav, crumb and title disagree                                                      | Admin, Group, Availability, Floor plans, Walk, guide      | ADR-088 | #15350 |
| Labels    | Old and new words for one concept                                                  | Availability overview, Terminology                        | ADR-088 | #15350 |
| URLs      | Segment does not match the label                                                   | `/night`, `/briefing`, `/host`, `/admin`, `/group`        | ADR-088 | #15350 |
| Text      | Member since, last updated and email status appear twice (fixed by #15394)         | Profile                                                   | ADR-089 | #15349 |
| Text      | Empty state repeats a visible button (fixed by #15394)                             | Menus, Waitlist                                           | ADR-089 | #15349 |
| Function  | Duplicate pages and a second language picker (day counts were fixed by #15338)     | see issue                                                 | ADR-089 | #15351 |

## Routes

"Clean" means none of the findings above, not that the page is free of problems.

| Route                                                                         | Findings                 |
| ----------------------------------------------------------------------------- | ------------------------ |
| `/dashboard`                                                                  | function, width/body     |
| `/timeline`, `/`                                                              | function, width/body     |
| `/reservations`, `/briefing`                                                  | width/body, function     |
| `/waitlist`                                                                   | width/body               |
| `/host`                                                                       | URL                      |
| `/guests`                                                                     | tiles, width/body        |
| `/night`                                                                      | URL, width/body          |
| `/activity`                                                                   | function, width/body     |
| `/events`                                                                     | width/body               |
| `/events/:id`                                                                 | width/body               |
| `/group`                                                                      | names, width/body        |
| `/availability`                                                               | names, words, width/body |
| `/availability/booking-rules`, `history`, `schedules`                         | width/body               |
| `/availability/exceptions`, `blocks`                                          | words, width/body        |
| `/availability/calendar`                                                      | width/body               |
| `/availability/explain`, `explain/walk`                                       | width/body               |
| `/availability/floor-plans`, `:id`                                            | names, width/body        |
| `/help/availability`, `/terminology`                                          | names, width/body        |
| `/menus`, `/menus/:menuId`                                                    | width/body               |
| `/booking-widget`                                                             | width/body               |
| `/settings`                                                                   | function, width/body     |
| `/profile`                                                                    | function, width/body     |
| `/admin`                                                                      | names, width/body        |
| `/chat`                                                                       | width/body               |
| `/onboarding`                                                                 | clean                    |
| redirects (`/floor-plans`, `/setup`, old availability URLs, `/callback`)      | no page                  |
| `/book`, `/v`, `/reservations/manage`                                         | clean (guest layout)     |
| `/slot-alerts/manage`, `/i`, `/p`, `/feedback`                                | width                    |
| `/book/:venueSlug/checkout`, `/menu/:venueSlug`, `/menu/:venueSlug/:menuSlug` | not reviewed (#15335)    |
