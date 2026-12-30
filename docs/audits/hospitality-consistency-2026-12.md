# Hospitality consistency audit, December 2026

Spacing, duplicate text, hierarchy, duplicate functionality, and breadcrumb, label and URL consistency in `apps/hospitality`. Tracked in #15344. Page purpose is covered separately by the [page audit](hospitality-pages/README.md) (#15215).

Rules: [page standard](../design/hospitality-page-standard.md), ADR-086 to 089.

## Method

- Source: the route table in `src/main.tsx`, the four catalogs, page components and CSS.
- Screens: the responsive audit at 375, 768, 1024 and 1440 with a fake session and mocked API.
- Checks: `page-anatomy.test.ts`, `page-names.test.ts` and the probe's `touching` count.

Not checked: open dialogs and drawers, the Host and Manager roles, dark theme, and rendered pages in en-GB, es-MX and fr-CA. Public checkout and menu pages did not render in the audit (#15335).

## Findings

| Topic     | Finding                                                                      | Where                                                       | Rule    | Issue  |
| --------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ------- | ------ |
| Spacing   | Header buttons touch                                                         | Guests, Event detail                                        | ADR-086 | #15345 |
| Spacing   | Card buttons and stacked cards touch                                         | Floor plans, Guests, Dashboard                              | ADR-086 | #15345 |
| Spacing   | Dining experiences form unstyled                                             | Settings                                                    | ADR-049 | #15334 |
| Spacing   | 31 files draw a header with no `PageBody`, so section gaps differ            | dashboard pages                                             | ADR-086 | #15346 |
| Width     | 5 stylesheets cap or centre their page, so headers start in different places | availability pages, Booking widget                          | ADR-086 | #15346 |
| Hierarchy | Stat tiles inside cards                                                      | Guests                                                      | ADR-086 | #15346 |
| Hierarchy | 22 files have a subheading as large as or larger than the title              | Terminology is the clearest                                 | ADR-087 | #15347 |
| Labels    | Record pages read "Details"                                                  | Events, Menus, Floor plan                                   | ADR-048 | #15348 |
| Labels    | "Back to" links in the header                                                | 6 pages, mostly Availability                                | ADR-046 | #15348 |
| Labels    | es-MX title and nav differ; fr-CA apostrophes differ                         | Timeline, Waitlist                                          | ADR-088 | #15348 |
| Labels    | Nav, crumb and title disagree                                                | Admin, Group, Dashboard, Floor plans, Calendar, Walk, guide | ADR-088 | #15350 |
| Labels    | Old and new words for one concept                                            | Availability overview, Terminology                          | ADR-088 | #15350 |
| URLs      | Segment does not match the label                                             | `/night`, `/briefing`, `/host`, `/admin`, `/group`          | ADR-088 | #15350 |
| Text      | Member since, last updated and email status appear twice                     | Profile                                                     | ADR-089 | #15349 |
| Text      | Empty state repeats a visible button                                         | Menus, Waitlist                                             | ADR-089 | #15349 |
| Function  | Duplicate pages, a second language picker, and day counts that disagree      | see issue                                                   | ADR-089 | #15351 |

## Routes

"Clean" means none of the findings above, not that the page is free of problems.

| Route                                                                                 | Findings                         |
| ------------------------------------------------------------------------------------- | -------------------------------- |
| `/dashboard`                                                                          | spacing, names, function         |
| `/timeline`, `/`                                                                      | es-MX title, function            |
| `/reservations`, `/briefing`                                                          | width/body, function             |
| `/waitlist`                                                                           | text, fr-CA title                |
| `/host`                                                                               | URL                              |
| `/guests`                                                                             | spacing, tiles                   |
| `/night`                                                                              | URL, headings                    |
| `/activity`                                                                           | headings, function               |
| `/events`                                                                             | width/body                       |
| `/events/:id`                                                                         | spacing, crumb, headings         |
| `/group`                                                                              | names, headings                  |
| `/availability`                                                                       | words, width/body                |
| `/availability/booking-rules`, `history`, `schedules`                                 | width/body                       |
| `/availability/exceptions`, `blocks`                                                  | words, width/body                |
| `/availability/calendar`                                                              | title                            |
| `/availability/explain`, `explain/walk`                                               | headings, back link              |
| `/availability/floor-plans`, `:id`                                                    | spacing, names, crumb            |
| `/help/availability`, `/terminology`                                                  | headings, back link, names       |
| `/menus`, `/menus/:menuId`                                                            | text, crumb                      |
| `/booking-widget`                                                                     | width                            |
| `/settings`                                                                           | #15334, function                 |
| `/profile`                                                                            | text, function                   |
| `/admin`                                                                              | names                            |
| `/chat`                                                                               | width/body                       |
| `/onboarding`                                                                         | headings                         |
| redirects (`/floor-plans`, `/setup`, old availability URLs, `/callback`)              | no page                          |
| `/book`, `/v`, `/reservations/manage`, `/slot-alerts/manage`, `/i`, `/p`, `/feedback` | clean (guest layout; see #15342) |
| `/book/:venueSlug/checkout`, `/menu/:venueSlug`, `/menu/:venueSlug/:menuSlug`         | not rendered (#15335)            |
