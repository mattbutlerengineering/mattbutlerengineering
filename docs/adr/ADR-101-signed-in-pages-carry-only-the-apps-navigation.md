---
id: ADR-101
title: Signed-In Pages Carry Only the App's Navigation
status: active
date: 2027-01-01
---

# ADR-101: Signed-In Pages Carry Only the App's Navigation

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U7).

## Context

Signed-in staff saw a site bar above the app's own navigation. On a phone the two took 113px before the page title, and two buttons side by side opened the same menu. The site's links had already left the bar (#15402), so it held only the wordmark and the theme switch.

## Decision

1. A signed-in hospitality page has no site bar. The side nav is the only navigation.
2. The side nav's last row holds the one link back to the site, and the theme switch.
3. A phone has one menu button. It also shows who is signed in.
4. Venue setup keeps the bar, because it has no side nav. So does everything a signed-out visitor sees.

## Consequences

- Every staff page gains 64px of height, which matters most on a host stand tablet and a phone.
- The shell needs no new state. It already shows no navigation on a page that renders no `SiteNav` ([ADR-084](ADR-084-apps-load-as-federation-remotes-in-one-shell.md)).
- `App.test.tsx` and `DashboardLayout.test.tsx` fail if the bar or a second menu button returns.

## Alternatives

**Keep both bars and change one icon.** It keeps the lost height and the wrong exit.
