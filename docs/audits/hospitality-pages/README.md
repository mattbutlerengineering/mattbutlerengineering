# Hospitality page audit (#15215)

Every route of `apps/hospitality`: why it exists, what the user does there, a verdict and concrete changes, with desktop and phone screenshots.

- [Signed-in staff pages](./staff.md)
- [Guest and public pages](./guest.md)

> Status, 2026-12-30: every issue this report cites, other than #15215, has since been closed. Findings and screenshots predate some of those fixes, so recheck against `main` before filing anything.

## What to do first

Venue-felt and guest-felt changes from both halves. Each report holds its full ranked list and acceptance criteria.

1. Make the Dashboard, Timeline and Reservations agree on the day's booking count (staff 1).
2. Name the venue on `slot-alerts/manage` (guest 1).
3. Fit a table offer, with Claim and Decline, on one phone screen (guest 2).
4. Put "Find Available Times" within reach on a phone (guest 3).
5. Menu editor: dishes and sold-out toggles first (staff 2).
6. Timeline and Waitlist content above the fold on a phone (staff 3).
7. Offer "Book again" on a cancelled booking (guest 4).
8. State deposit refund terms and venue contact on a proposal before payment (guest 5; the Owner supplies the terms).

Some changes need the Owner's decision: the merges and removals (staff 15 to 18), and guest 10 and 13.

## Limits

Screenshots use mocked data and a fake admin session, so they show layout, not real content. Neither half checked a real backend, dark theme, other locales or a keyboard pass. Each report lists the screens it could not render.
