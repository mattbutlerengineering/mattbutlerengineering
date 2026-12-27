---
title: Tape chart overlaps
summary: How a booking grid stops one reservation from hiding another, and makes a double-booking look like one.
source: docs/features/tape-chart-overlaps/architecture.md
source-sha256: 2ae56e1631a2f394dc743a4af247aa901fbf2e9a75059d974c63c54c31a4b05f
---

## Problem

A tape chart is a grid of rooms against days, with each reservation drawn as a bar. Rialto, a
design system (a shared library of interface building blocks), provides one. When two
reservations for the same room overlapped in time, the later bar was painted exactly over the
earlier one. The earlier booking could not be seen or clicked, so the chart said a room was fine
while a second booking sat underneath.

Half of a fix already existed: the chart worked out a separate slot for each overlapping bar, but
never used it when drawing the screen. A test checked that calculation, not what people could see.

## Approach

Finish what was half built. In the grid view, every overlapping reservation gets its own slot,
stacked one above another, and a room's row grows to fit the slots that room needs.

The chart also tells two kinds of overlap apart. A **conflict** is a double-booking and gets an
alarming look built from the design system's existing error colors. **Shared** occupancy is a
legitimate overlap, such as a communal table or an intentional hold, and simply stacks. A product
using the chart can supply one optional rule that says which is which. Without it, every overlap
counts as a conflict.

One part of the chart works out the slots and the kind of each overlap. The parts that draw the
rows and bars only display those answers, and no new outside software is added.

## Decisions

- **Each row is as tall as its own room needs.** Sizing rows by the busiest room in the whole
  chart was rejected, so that a room with no overlaps looks as it did before.
- **The product says which overlaps are legitimate.** Having the chart guess, for example from a
  room's capacity, was rejected: capacity is the size of a party, not how many bookings can share
  a room, and only the product knows the difference.
- **One place decides what overlaps.** Letting each row work it out was rejected, because the
  rule would then be split across two places.
- **Visibility is proved by clicking in a real web browser.** A check of an isolated component
  example was rejected, because only the browser test fails when one bar covers another.
- **The library change and its demonstration ship together.** Shipping them separately was
  rejected, because it would have offered a setting that the demonstration page did not show.

## Acceptance criteria

These apply to the grid view on tablet and desktop screens. The phone layout and the list view
show every booking one by one and do not mark double-bookings.

- See every reservation for a room, and click any of them, even when they overlap.
- See three overlapping reservations as three separate bars, with only that room's row growing
  taller.
- Tell a double-booking apart from other bookings at a glance. The difference does not depend on
  color alone, and it is also given to screen readers.
- As a developer, mark overlaps as shared so they stack without a warning, and get the warning by
  default without setting anything.
- See rooms without overlaps at the same height as before, in both the roomy and compact layouts.
- Visit the [tape chart page](https://mattbutlerengineering.com/rialto/components/tape-chart) and compare a conflict with shared
  occupancy in two charts, one above the other, in its Overlaps section, and read how the optional rule is described.
