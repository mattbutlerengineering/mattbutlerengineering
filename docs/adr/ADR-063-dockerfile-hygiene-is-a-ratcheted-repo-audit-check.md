---
id: ADR-063
title: Dockerfile Hygiene Is a Ratcheted repo-audit Check
status: active
date: 2026-12-14
---

# ADR-063: Dockerfile Hygiene Is a Ratcheted repo-audit Check

Split of #12033's enforce/record steps for Dockerfiles (#12085), part 9/10b of tracker #12009. The issue reserved this as "ADR-067"; renumbered to the next gap-free id at commit time, per the precedent in `docs/features/zone-batch-nonstrict-main/architecture.md` (`check-adr` rejects a non-sequential id). Renumbered again to ADR-063 after ADR-060 to ADR-062 landed on main. #12090 and #12091, which extend this ADR, reference it as ADR-067 and need updating to whatever number this ADR lands as.

## Context

Five files match `git ls-files '*Dockerfile*'`: `services/users/Dockerfile`, `services/reservations/Dockerfile`, `services/agent/Dockerfile`, `infrastructure/migrate/Dockerfile`, and the uninstantiated template `infrastructure/docker/node.Dockerfile`. `.github/workflows/ci.yml` already runs `hadolint` over them, and Trivy scans the built images for CVEs, but neither enforces three authoring practices that cost nothing to check statically and each close a real gap:

- **`FROM` without a pinned `@sha256:` digest.** A tag (`node:22-alpine`) is mutable — whoever controls the upstream repo can move it, and the next build pulls different bytes under the same name with no diff in this repo (the same hazard `check-action-pins.mjs` already closes for `uses:` in workflows, #9222). hadolint's own rule set has no check for this (DL3007 only flags `:latest`); nothing here enforced it.
- **No non-root `USER` in effect by the final `CMD`/`ENTRYPOINT`.** A container that falls back to `root` widens the blast radius of anything that escapes the app process. Four of the five files already set a non-root `USER`; the template does not, and nothing caught that.
- **`ADD` of a remote URL.** `ADD <http(s) url>` fetches at build time with no integrity check and no build-context cache; `COPY` plus a pinned, checksum-verified `RUN curl` does both. None of the current files do this, but nothing would catch it if one started.

## Decision

- **`scripts/check-dockerfile-hygiene.mjs`**, wired into `pnpm repo-audit` the same way `check-action-pins.mjs` is (`scripts/run-repo-audit.mjs`'s `REPO_AUDIT_CHECKS` array, same shared `runCheck()` reporter from `scripts/lib/fitness-check.mjs`), checks every file `git ls-files '*Dockerfile*'` returns against the three rules above.
- **Multi-stage awareness:** a `FROM` is only checked for a digest when its reference is not an earlier stage's `AS <alias>` in the same file (`FROM builder AS final` is a stage reference, not an image pull, and is never flagged). Only the file's last stage is checked for the non-root rule, since that is the stage that becomes the running container.
- **Existing gaps are a ratchet allowlist**, `infrastructure/dockerfile-hygiene-allowlist.json` (same shape as `apps/hospitality/src/design-consistency-allowlist.json`: keyed by rule, then file, then the exact identifier of the gap — the image reference for `from-digest`, the URL for `add-remote-url`). A gap not in the allowlist fails the check (new violation); an allowlist entry that no longer matches a real gap also fails (stale — forces deleting the entry instead of letting it silently cover a different future gap in the same file and rule). The one gap this PR files — the template's unpinned `node:22-alpine` — is allowlisted, not fixed, per #12085's scope (adding digests to real Dockerfiles is its own burn-down issue per file).
- **Out of scope, deliberately:** adding digests to the four real Dockerfiles, `.hadolint.yaml`, and Trivy — this check complements hadolint and Trivy, it does not replace them.

## Consequences

A new Dockerfile, or a new `FROM`/`USER`/`ADD` in an existing one, that regresses any of the three rules fails `pnpm repo-audit` (and therefore CI) immediately, naming the file, line and rule. Burn-down of the one known gap is tracked separately, not blocked here.

## Alternatives

- **Rely on hadolint alone:** rejected — its rule set has no check for digest pinning or for "non-root by the final CMD/ENTRYPOINT"; it is a linter for Dockerfile syntax and common mistakes, not these specific supply-chain and runtime-privilege practices.
- **Trivy / Docker Scout image scanning:** rejected for this check — both scan built image contents (CVEs, packages) and need a built image or a daemon; they say nothing about how the Dockerfile itself is written, and Trivy already runs in `ci.yml` for its own purpose.
- **A third-party Dockerfile-lint npm package** (e.g. `dockerfilelint`): rejected — adds a dependency for three regex-shaped rules a ~250-line script covers, and this repo already has the `scripts/check-*.mjs` + ratchet-allowlist pattern (`check-action-pins.mjs`, `design-consistency-allowlist.json`) that a new dependency would duplicate rather than reuse.
- **OPA/Conftest policy-as-code:** rejected as disproportionate — policy-as-code is the right tool for a larger, evolving rule set (the kind #12090/#12091 are evaluating for wrangler config and the resource allowlist), not three fixed string-pattern checks over five files.

## Links

- Enforcing check: `scripts/check-dockerfile-hygiene.mjs` (test: `scripts/__tests__/check-dockerfile-hygiene.test.mjs`)
- Ratchet allowlist: `infrastructure/dockerfile-hygiene-allowlist.json`
- Enforced by (wrangler config, #12090): `scripts/check-wrangler-config.mjs` applies the same ratchet to `wrangler*.toml` (compatibility date age, canary parity, literal `[vars]` secrets); allowlist `infrastructure/wrangler-config-allowlist.json`
- Enforced by (resource allowlist, #12091): `scripts/check-resource-allowlist-ratchet.mjs` (test: `scripts/__tests__/check-resource-allowlist-ratchet.test.mjs`) pins each section of `infrastructure/resource-allowlist.json` to `infrastructure/resource-allowlist-count.json`, so the allowlist only shrinks and every entry keeps a `reason`
- Pattern followed: `scripts/check-action-pins.mjs` (#9222), `apps/hospitality/src/design-consistency-allowlist.json`
