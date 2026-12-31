# Hospitality page standard

How a dashboard page is built. The decisions are [ADR-046](../adr/ADR-046-every-page-has-one-primary-button-in-its-header.md) to 050, 054, and [086](../adr/ADR-086-dashboard-pages-share-one-rhythm-and-three-widths.md) to [089](../adr/ADR-089-each-figure-and-action-has-one-home.md). Today's gaps are in the [2026-12 consistency audit](../audits/hospitality-consistency-2026-12.md).

## Anatomy

```tsx
<>
  <PageHeader title={t("x.title")} description={t("x.description")} aside={actions} />
  <PageBody width="full">
    <section aria-labelledby="x-heading">
      <Heading level={2} size={5} id="x-heading">
        {t("x.section")}
      </Heading>
    </section>
  </PageBody>
</>
```

- `aside`: at most one primary button, no "Back to" link. The breadcrumb is the way back.
- `PageBody`: owns the gap between sections. The page root adds no padding, width or margin.

## Spacing

| Between                  | Token                            |
| ------------------------ | -------------------------------- |
| Page sections            | `PageBody` (`--rialto-space-lg`) |
| Cards or fields in a set | `--rialto-space-md`              |
| Buttons in a row         | `--rialto-space-sm`              |
| A label and its value    | `--rialto-space-xs` or `-2xs`    |

## Surfaces

- A panel is rialto `Card`; where it cannot be, compose `panel` from `src/styles/panel.module.css` ([ADR-091](../adr/ADR-091-surfaces-share-one-outline-and-docked-chrome-one-row.md)).
- A tile or row composes `row` from the same file: outlined, `--rialto-radius-default`, no shadow.

## Width

`full` for tables, boards and grids. `reading` (48rem) for prose. `form` (40rem) for single-column forms. Start-aligned.

## Headings

Page `PageHeader`, section `level={2} size={5}`, subsection `level={3} size={6}`, card label `Text as="h2" variant="label"`.

## Routes, names and owners

"Now" is filled where the three names differ today.

| URL                          | Name                   | Owns                                | Now                                          |
| ---------------------------- | ---------------------- | ----------------------------------- | -------------------------------------------- |
| `/dashboard`                 | Dashboard              | trends: lapsing guests, turned away | crumb is the root "Home"                     |
| `/timeline`                  | Timeline               | tonight's seating grid, walk-in     | es-MX title differs                          |
| `/reservations`              | Reservations           | find and change a booking           |                                              |
| `/waitlist`                  | Waitlist               | the queue                           | fr-CA apostrophe differs                     |
| `/host`                      | Host stand             | seating at the door                 |                                              |
| `/briefing`                  | Tonight's Service      | the pre-shift read                  | not sentence case (#15350)                   |
| `/night`                     | The night in numbers   | the morning-after figures           |                                              |
| `/guests`                    | Guests                 | guest records, recovery, regulars   |                                              |
| `/activity`                  | Activity               | who changed what                    |                                              |
| `/events`                    | Events                 | large-party requests                |                                              |
| `/group`                     | All venues             | cross-venue figures                 | title "Group Command Center"                 |
| `/availability`              | Availability           | what guests can book                |                                              |
| `/availability/calendar`     | Calendar               | one month of hours                  | none                                         |
| `/availability/floor-plans`  | Floor plans            | room layouts                        | crumb "Where guests sit", title "Floor Plan" |
| `/availability/explain`      | Explain this day       | why a time is or is not bookable    |                                              |
| `/availability/explain/walk` | Walk a request         | one request, gate by gate           | title "Walk a request through the gates"     |
| `/help/availability`         | How availability works | the staff guide                     | crumb "Availability"                         |
| `/terminology`               | Terminology            | the dashboard's words               |                                              |
| `/menus`                     | Menus                  | menus and sold-out dishes           |                                              |
| `/booking-widget`            | Booking widget         | the public link, QR and embed       |                                              |
| `/settings`                  | Settings               | venue and personal configuration    |                                              |
| `/profile`                   | Profile                | your own account                    |                                              |
| `/admin`                     | Users                  | platform accounts                   | title and crumb "Admin"                      |

## New page checklist

- [ ] No existing page does this job ([ADR-089](../adr/ADR-089-each-figure-and-action-has-one-home.md)).
- [ ] `PageHeader` and `PageBody`, with a width from the table.
- [ ] One name, listed in `src/pages/page-names.test.ts`, in all four catalogs.
- [ ] Added to the table above.
- [ ] `pnpm --dir apps/hospitality responsive:check` adds no finding.
