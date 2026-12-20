# Golden Hour

A manager adds dining experiences in Settings. Each defines a party range, a same-day window in venue time, a duration and average spend per cover in the venue currency. Removing all experiences stops new offers. The host stand keeps showing existing commitments.

## Discovery and booking

The engine lists online starts twice on the same snapshot, first for the regular duration and then for each eligible experience. A table qualifies only when the shorter stay fits and the regular stay at that start does not. For example, to offer a 75-minute dinner for two, configure a longer standard duration rule for two. The default for two is already 75 minutes.

The following scores use 5 for the strongest result in each column.

| Approach                             | Correctness | Simplicity | Limited impact | Reversibility |
| ------------------------------------ | ----------- | ---------- | -------------- | ------------- |
| Compare engine results               | 5           | 4          | 5              | 5             |
| Calculate raw gaps from the timeline | 2           | 3          | 3              | 4             |

The engine already applies pacing, service rules, active holds, buffers and venue time. Reimplementing those checks in the timeline would let display and booking diverge. The cost of comparison is an extra listing per eligible definition, capped at eight, with no extra snapshot reads.

Public availability keeps standard slots in `data` and supplies optional `offers`. Passing `experienceId` requests only that experience. To hold an offer, send its ID and exact ISO end as `acceptedDeparture`. The service looks up the opening again and assigns a qualifying table. The existing booking transaction locks the venue and table, checks the terms and conflicts and persists a snapshot of the definition. Confirmation repeats validation. Apply the reservations migration before deploying the service.

## Reading the numbers

Expand Hidden Opportunities on the timeline to see a scenario for one party size. Earliest finish including turnover wins on each table. Counts are independent table estimates. Shared pacing limits can lower the number actually sold.

The 30-day report ends on the selected service date. It counts completed experience covers and multiplies by the spend captured at booking. This measures bookings in otherwise unusable table windows. It cannot establish whether a guest would have booked another time. A host confirms departure after seating. Completion event time measures departure, so a late staff action can lower the on-time rate. The delay denominator includes only the next same-day party at that table with a recorded seating. The comparison is against that party’s scheduled start and does not establish causation.

For offer conversion, group `experience_offers` log entries by venue, experience ID and ISO start, counting each item in the offers array once per response. Divide matching `experience_confirmed` events by those impressions. Refreshes count as additional impressions. This is separate from the dashboard’s ratio of completed visits to bookings. Recommendations flag late departures and following-party delays for review before suggesting more openings.
