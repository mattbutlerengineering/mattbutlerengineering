---
id: ADR-084
title: Apps Load as Module Federation Remotes in One Shell
status: active
date: 2026-12-29
---

# ADR-084: Apps Load as Module Federation Remotes in One Shell

## Context

`marketing`, `hospitality`, `rialto-web` and `gen` each bundled `GlobalNav`. A navigation change needed four redeploys, and moving between apps reloaded the page (#14915, which replaces #7995).

## Decision

- **Federation with `@module-federation/vite`.** Each app has a second build (`vite.mfe.config.ts`, helper `@mbe/mfe/vite`) that writes a remote exposing `./mount` under `dist/mfe/`. The standalone build is unchanged.
- **Nothing is shared between remotes.** Each mounts its own React root and router. There is no version contract across independent deploys, and no invalid hook calls. The cost is one React copy per remote.
- **`apps/nav` is the navigation remote.** It renders rialto's `GlobalNav` and builds the menu itself, so a menu change ships by deploying `nav` alone. The app still supplies its identity, path, labels, theme and mobile-menu state.
- **`apps/shell` owns the document.** It moves the one navigation node into the slot `SiteNav` renders inside the hosted app, so the node is never remounted and no layout changes. A page that renders no `SiteNav` shows no navigation.
- **The edge composes the document.** In shell mode the app's own HTML keeps its title, social tags and status; its code and body are swapped for the shell's (`infrastructure/worker/shell-routes.js`).
- **URLs and caching.** Entries are `<app prefix>/mfe/remoteEntry.js` and `/_nav/mfe/remoteEntry.js`. Entries and `style.css` are revalidated; only hashed files under `/assets/` are immutable.
- **Styles.** The shell links the current app's stylesheet and removes it on leaving, so one app's global CSS never applies to another.
- **Trust.** Remotes are same-origin only, so `script-src` is unchanged. Chunks fetched by `import()` carry no integrity hash; the same is true of the standalone apps' lazy chunks.
- **Token exposure: accepted and contained.** Any same-origin script can already read the hospitality token from `localStorage`. In one document, code from a public app can also wrap `fetch`. All four apps come from this repository and one lockfile, no third-party script is added, and the shell wraps neither `fetch` nor `XMLHttpRequest`.
- **Unsaved work.** An app that cancels `beforeunload` keeps the browser's prompt: the shell leaves that move to a document load.
- **Fallbacks.** A remote gets 15 seconds to answer. If the navigation remote fails, each app renders its bundled `GlobalNav`. If an app remote fails, the shell shows the navigation, a retry and a home link. If the shell is unreachable, the edge serves the app's own page.

## Rollout

Shell mode is off by default, so merging changes nothing for visitors.

1. Merge. `deploy-static.yml` deploys the `nav` and `shell` Workers and the remotes.
2. `pulumi config set shellWorkers true` on the `prod` stack, commit it, and deploy. This binds the two Workers to the edge router.
3. Try it with `?mbe-shell=on` (a 30-day cookie). `?mbe-shell=off` returns.
4. To make it the default, set `shellMode` to `on`. `off` disables it for everyone. eat-sheet.com never uses the shell.
5. Once it stays on, declare the two bindings inline in `bindings` so the drift audit expects them.

## Consequences

- An app starts fresh each time the visitor enters it; no state is kept alive.
- The shell downloads a navigation remote on top of each app, including a second copy of React and of rialto's styles.
- Each app calls `initSentry` once, on first load, so after several switches an error can be attributed to the app loaded last.
- The navigation stays up for up to four seconds on entering an app that turns out to show none.

## Alternatives

- **Plain `import()` of each app with no federation** (the #7995 design): fewer dependencies, but the Owner asked for module federation.
- **Shared React and router singletons:** smaller downloads, but independent deploys would have to agree on versions.
- **Keeping apps alive while hidden:** out of scope; the #7995 spike showed router and theme problems.

## Links

- Contract: `packages/mfe` · Shell: `apps/shell/README.md` · Edge: `infrastructure/worker/shell-routes.js`
- Enforcing tests: `apps/shell/src/shell.test.ts`, `infrastructure/worker/shell-routes.test.js`, `packages/mfe/src/SiteNav.test.tsx`
