# @mbe/mfe

The contract between the shell and the apps it hosts ([ADR-084](../../docs/adr/ADR-084-apps-load-as-federation-remotes-in-one-shell.md)).

- `.`: app routing, `linkTarget`, and the host types. No React.
- `./react`: `SiteNav`. Apps render it wherever they would render `GlobalNav`.
- `./vite`: `remoteConfig`, the build of each app's federation remote.

A hosted app exports `./mount`, which takes an element and returns an unmount. Unmount must dispose the router. Code in `main.tsx` that runs on load must sit behind `if (!window.__mbeHost)`.
