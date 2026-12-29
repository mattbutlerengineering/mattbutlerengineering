# @mbe/shell

Owns the document when the site runs as microfrontends ([ADR-084](../../docs/adr/ADR-084-apps-load-as-federation-remotes-in-one-shell.md)): loads the navigation remote once, then mounts whichever app owns the URL. `e2e/` holds the conformance suite, which targets a deployed site through `BASE_URL`.

## Run it locally

The apps' own `pnpm dev` servers run standalone and need nothing from the shell. To run the composed site, build, then start the edge router with every Worker:

```bash
pnpm build --filter @mbe/marketing --filter @mbe/hospitality --filter @mbe/rialto-web --filter @mbe/gen --filter @mbe/nav --filter @mbe/shell
pnpm dlx wrangler@4.171.0 dev \
  -c infrastructure/worker/wrangler.toml \
  -c apps/shell/wrangler.toml -c apps/nav/wrangler.toml \
  -c apps/marketing/wrangler.toml -c apps/hospitality/wrangler.toml \
  -c apps/rialto-web/wrangler.toml -c apps/gen/wrangler.toml \
  --var SHELL_MODE:on --local-upstream mattbutlerengineering.com
```

Signed-in hospitality pages need the `VITE_AUTH_*` variables at build time. Delete the `.wrangler/` folders afterwards; lint reads them.

To roll back one piece in production: `wrangler rollback --name mattbutlerengineering-nav` (or `-shell`, or the app's Worker).
