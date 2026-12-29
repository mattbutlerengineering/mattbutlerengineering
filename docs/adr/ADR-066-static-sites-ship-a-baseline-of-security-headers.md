---
id: ADR-066
title: Static Sites Ship a Baseline of Security Headers
status: active
date: 2026-12-14
---

# ADR-066: Static Sites Ship a Baseline of Security Headers

Split of #12030's header steps (#12067), part of tracker #12009. The issue reserved this as "ADR-063"; ADR-063 to ADR-065 were taken on main by the time it landed, so it takes the next gap-free id (`check-adr` rejects a non-sequential one; same precedent as ADR-064).

## Context

`apps/marketing` and `apps/rialto-web` are static sites served by Workers. Their response headers come from `apps/*/public/_headers`. Nothing checks that file carries the headers every public page should have: a CSP with `frame-ancestors` (clickjacking), `X-Content-Type-Options` (MIME sniffing) and `Referrer-Policy` (referrer leakage). A new static site, or an edit that drops a block, would ship without them unnoticed.

## Decision

- **`scripts/check-security-headers.mjs`**, wired into `pnpm repo-audit` (`REPO_AUDIT_CHECKS` in `scripts/run-repo-audit.mjs`, shared `runCheck()` reporter, also `pnpm check:security-headers`), reads every `apps/*/public/_headers` and requires the catch-all (`/*`) block to carry `Content-Security-Policy` containing `frame-ancestors`, `X-Content-Type-Options` and `Referrer-Policy`. Header names match case-insensitively. A header set only on a narrower path such as `/assets/*` does not count.
- **Existing gaps are a ratchet allowlist**, `scripts/security-headers-allowlist.json`, keyed `missing-header`, then file, then header name; same shape and semantics as ADR-063 and ADR-064. A gap not in the list fails, and an entry that is now satisfied also fails until removed, so the list only shrinks.
- **`--write-allowlist`** regenerates the file from the current tree, used once to seed it.
- **Already covered, not duplicated:** `pnpm audit` (`audit:security` in `ci.yml`), secret scanning, gitleaks and CodeQL already exist.
- **Out of scope:** changing any CSP value, services' Fastify headers, fixing allowlisted gaps (burn-down issue instead), upgrading tools.

## Consequences

A new static site, or a regression in an existing `_headers`, fails `pnpm repo-audit` naming file and header. The check is static: it proves the file declares the headers, not that the edge serves them (the edge router may set or override headers on the public domain).

## Alternatives

- **A runtime header scanner (fetch the live sites and inspect responses):** rejected. It needs network in CI, is flaky, reports after deploy rather than in the PR, and cannot express a per-file ratchet.
- **Enforce with no allowlist (fix all gaps first):** rejected. Changing header values is a separate, riskier change (CSP can break pages); the ratchet stops regressions now.
- **A third-party header linter or new dependency:** rejected. The rule is three lines of text matching.

## Links

- Enforcing check: `scripts/check-security-headers.mjs` (test: `scripts/__tests__/check-security-headers.test.mjs`)
- Ratchet allowlist: `scripts/security-headers-allowlist.json`
- Pattern followed: ADR-063, ADR-064
- Enforcement (workflow permissions, #12071): `scripts/check-workflow-permissions.mjs` (test: `scripts/__tests__/check-workflow-permissions.test.mjs`, also `pnpm check:workflow-permissions`) requires every `.github/workflows/*.yml` to declare a top-level `permissions:` block and none to pair `pull_request_target` with a PR-head checkout. A `workflow_run` job must check that the run it follows came from this repo (`head_repository`), not only its name or branch. A job meant for fork runs may use no actions and fetch no files, and each fork run gets its own concurrency group (#14618). Same ratchet shape, allowlist `scripts/workflow-permissions-allowlist.json` (per rule and file; entries only shrink).
