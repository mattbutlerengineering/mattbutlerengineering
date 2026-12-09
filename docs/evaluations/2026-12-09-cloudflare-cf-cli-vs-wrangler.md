# Cloudflare cf CLI 1.0 vs Wrangler — December 2026

Evaluation for #11579: should deploys move off `wrangler@3.114.17` to the Cloudflare `cf` CLI, or to Wrangler 4.x? **Verdict: stay on Wrangler, upgrade 3 to 4 first (#11590), and defer the `cf` move.** Not urgent. Nothing in this evaluation changes a workflow, pin or config.

Method: public Cloudflare docs only, read 2026-12-09. `cf` was not installed and `cf migrate --dry-run` was **not run** (see Not verified).

## Current State

| Item              | Value                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pin               | `wrangler@3.114.17` everywhere, held by `scripts/__tests__/wrangler-cli-pin.test.mjs`                                                                                      |
| Production deploy | `deploy-static.yml`: `wrangler deploy --config apps/<app>/wrangler.toml` for marketing, hospitality, rialto-web                                                            |
| Auto-rollback     | `deploy-static.yml`: `wrangler rollback --name <worker> --message ...` after failed post-deploy verification                                                               |
| Preview           | `preview-deploy.yml`: `wrangler deploy --config ... --no-bundle`, greps the `workers.dev` URL from the log; teardown with `wrangler delete --name`                         |
| Config            | `wrangler.toml` in `infrastructure/worker` and `apps/{gen,hospitality,marketing,rialto-web}`; static apps use `[assets]` and `[[headers]]`, no build step                  |
| Parsers of config | `check-{analytics,rate-limit,service}-bindings`, `resource-audit.mjs`, `ui-quality/edge-topology.mjs`, `tier-escalation.mjs`, `packages/agent-core/src/deploy-verifier.ts` |

## What the docs say (changelog 2026-12-08, "Migrate a Wrangler project", "cf for Wrangler users", "Wrangler to cf reference")

- `cf` 1.0 is GA and "the recommended default CLI for all Cloudflare projects, both new and existing". No page read states that Wrangler is deprecated or gives a sunset date. The "replaces Wrangler" headline is the press article's, not Cloudflare's.
- Config moves from `wrangler.toml`/`jsonc` to a typed `cloudflare.config.ts`. `cf dev|build|deploy` read only that file; Wrangler does not read it. Environments become `--mode`; `CLOUDFLARE_ENV` is not honored.
- Non-Vite Workers still build with Wrangler's bundler, and `cf` requires **Wrangler 4.163.0 or later** (older errors out). In a monorepo Wrangler must be in the Worker package's own `node_modules`, not hoisted.
- `cf build` writes `.cloudflare/output/v1/`; `cf deploy --prebuilt` ships that exact artifact. `cf deploy --prebuilt --dry-run` needs no credentials.
- `cf` has its own login (`cf auth login`); in CI both tools read `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. `cf deploy` fails if `CLOUDFLARE_ACCOUNT_ID` differs from the `accountId` recorded in Build Output.
- API commands print JSON on stdout, prompts and progress on stderr, and support `--dry-run`. Resource commands take IDs, not names, and act on remote by default.
- `cf` can run next to an unmigrated Wrangler project for account and resource commands, so adoption can be gradual.
- `cf migrate` needs a clean Git worktree and a local Wrangler (4.100.0+) for the Wrangler bundler; it reads `--wrangler-config <path>` (monorepo-friendly), writes `cloudflare.config.ts` and `wrangler.config.ts` (marked experimental), adds `cf` as a dev dependency, and leaves the Wrangler file untouched. `[required]` follow-ups (Durable Object migrations, Workflows, Containers) make it exit 1 and insert a `throw` until resolved.

## Fit against our workflows

| Workflow need                                                    | `cf` status from docs                                                                                                                                                                                                       |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy static apps                                               | Covered (`cf deploy`; positional static deploy `cf deploy ./dist` exists). `[assets]` and `[[headers]]` mapping not checked by us.                                                                                          |
| Rollback on failed verification                                  | No `cf rollback` found. Versions and deployments live under `cf workers versions` / `cf workers deployments`; a rollback is presumably `deployments create` with an old version, but no page read documents it. Unverified. |
| Preview teardown                                                 | `cf workers delete` is in the changelog (and defaults `--worker` from `worker.name`). Flags unverified against our `--name` usage.                                                                                          |
| `--no-bundle` and `--config <path>` on preview                   | No documented equivalent found. `cf migrate --wrangler-config` covers migration only. Static apps need no bundle, so this may be moot, but it is unproven.                                                                  |
| Parse the `workers.dev` URL from deploy output                   | Output format of `cf deploy` not documented in what we read. `preview-deploy.yml` would need a new source (JSON or the API).                                                                                                |
| Config-parsing scripts and tests                                 | Six scripts plus `deploy-verifier.ts` and several tests read `wrangler.toml` as a data source. All need a new source of truth or must keep reading the old file.                                                            |
| `infrastructure/worker` (service bindings, KV, analytics engine) | The hard case. Not exercised; bindings convert per docs, but the binding-check scripts assume TOML.                                                                                                                         |
| Exact-version pin with a test                                    | Needs a new pin test for `cf`; Wrangler would still need one (the bundler).                                                                                                                                                 |

## Options

| Option                                               | Cost                                                                                              | Gain                                           | Risk                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A. Stay on Wrangler 3.114.17                         | None                                                                                              | None                                           | Falls further behind; blocks any later `cf` move; unknown Wrangler 3 support window                           |
| B. **Wrangler 4.x exact pin, stay on Wrangler**      | One PR touching 2 workflows and the pin test; verify `--no-bundle`, URL output, rollback, delete  | Supported major, and the prerequisite for C    | Wrangler 4 behavior changes in our four commands (to check, see #11590)                                       |
| C. Move to `cf` after B                              | Config conversion for 5 Workers, 2 workflows, 6+ parsing scripts, pin tests, `deploy-verifier.ts` | Typed config, build-once artifact, JSON output | Missing documented rollback and preview-delete parity; two tools to pin; `wrangler.config.ts` is experimental |
| D. Hybrid: `cf deploy`, Wrangler for rollback/delete | Same as C plus both tools                                                                         | Avoids the rollback gap                        | Wrangler cannot read `cloudflare.config.ts`, so the Wrangler file must stay: two configs to keep in sync      |

## Recommendation

1. **Decision: stay on Wrangler (option B).** The `cf` gains (typed config, build-once artifact) are mostly not our pain: our static apps have no build step in the Worker and tiny configs. The costs land on the deploy safety path (auto-rollback, preview teardown, URL discovery) and on every script that parses `wrangler.toml`. Per `PRODUCT.md` focus, deploy safety of the hospitality and marketing sites outranks tooling novelty.
2. **Upgrade Wrangler 3 to an exact 4.x pin >= 4.163.0** (#11590). Both options need it. Preview deploy first (lower blast radius), then production.
3. **Revisit `cf`** when (a) a documented rollback path and `cf workers delete` parity are confirmed, (b) `cf deploy` output or `--prebuilt` gives a stable URL source for previews, and (c) Cloudflare publishes a Wrangler support window. Any of Wrangler going deprecated would also reopen this.
4. If we move later, file follow-ups then for: config conversion per app (start with `apps/marketing`), workflows, the parsing scripts and their tests, `deploy-verifier.ts`, and the pin test. Not filed now: the decision is not to move.

## Acceptance criteria status (#11579)

- Decision recorded: stay on Wrangler 4.x, with reasons (above).
- `cf migrate --dry-run` reviewed for one static app: **not done.** It needs `cf` installed, a clean worktree, and a local Wrangler 4.100.0+ (this repo has 3.x), so it cannot meaningfully run before #11590 lands. Suggested after that: `cf migrate --wrangler-config apps/marketing/wrangler.toml --dry-run`.
- Follow-up for the Wrangler 3 to 4 upgrade: filed as #11590.
- If moving, follow-ups for config, workflows and scripts: n/a, decision is not to move now.

## Not verified

- Behavior of `cf` on this repo (no dry run).
- A `cf` rollback command, the flags of `cf workers delete`, and `cf deploy` output format.
- Whether the Wrangler `[assets]` / `[[headers]]` blocks convert cleanly.
- Which exact Wrangler 4.x version to pin, and whether Wrangler 4 changes `--no-bundle`, `--config` or output parsing.
- Whether any app uses the Vite plugin (the repo static apps appear not to, from `wrangler.toml`).
- Wrangler's own support policy for 3.x and 4.x.

## Sources

- https://developers.cloudflare.com/changelog/post/2026-12-08-general-availability/
- https://developers.cloudflare.com/cf/wrangler/ , `/cf/wrangler/migrate/` , `/cf/wrangler/reference/`
