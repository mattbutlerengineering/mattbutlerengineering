---
launch: tracking-reservation-time-upgrades-for-guests-who-accept-a-fallback-time-13115
date: 2027-01-01
sources:
  [
    apps/hospitality/e2e/booking-preferred-time.spec.ts,
    apps/hospitality/e2e/time-upgrades-guest.spec.ts,
    "pr: #13156",
    "pr: #13658",
  ]
video: launch.mp4
---

# Launch: Reservation Time Upgrades, moving to your preferred time automatically

## What it is

Reservation Time Upgrades lets diners accept a fallback time when their preferred seating is full, and automatically move if their preferred time opens up. Guests explicitly authorize one automatic move right inside the booking flow, and can review or withdraw the request anytime before cutoff.

## What it does

A guest starts by picking a date, party size, and their preferred dining time—7:00 PM—in the online booking widget. When 7:00 PM is full, they book an 8:00 PM fallback table so their evening is secured. Right on the confirmation screen, an earlier-time upgrade card lets them choose 7:00 PM, authorize one automatic move, and save the request. On the manage-booking page, the active upgrade shows the target time, cutoff window, notification channels, and a one-click withdraw option. The moment a 7:00 PM table opens, the reservation moves atomically and updates the guest's confirmation to 7:00 PM.

## How it helps

Guests get the table they actually wanted without stalking availability or calling the host stand. Restaurants fill open prime-time cancellations automatically while keeping every reservation change transparent and revocable.
