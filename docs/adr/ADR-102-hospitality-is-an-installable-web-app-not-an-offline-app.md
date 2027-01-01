---
id: ADR-102
title: Hospitality Is an Installable Web App, Not an Offline App
status: active
date: 2027-01-01
---

# ADR-102: Hospitality Is an Installable Web App, Not an Offline App

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (findings U5, U19 and U20).

## Context

Staff could not put the app on a tablet's Home Screen with its own icon, and the host stand screen could go to sleep. The portfolio site also claimed an offline app that did not exist.

## Decision

1. Signed-in pages link a web app manifest and a Home Screen icon. The installed app opens in its own window.
2. Guest pages link neither. A guest who saves a booking page must get that page back, not the staff app.
3. There is no service worker. A reload needs a network and always gets the current build.
4. The only offline promise is that what is already on an open screen stays there.
5. The service screens hold a wake lock while staff ask for it.

## Consequences

- Each host installs under its own name: `app.webmanifest` on mattbutlerengineering.com and `eat-sheet.webmanifest` on eat-sheet.com. Their paths are relative, because the app sits at `/hospitality/` on one and at the root on the other.
- `InstallLinks.test.tsx` checks the manifests, the icon sizes and that no service worker is registered.

## Alternatives

**A full offline shell.** No venue has asked for it, and a stale bundle during service is worse than a retry.
