---
id: ADR-062
title: Services Log Through the Shared Logger, Never console
status: active
date: 2026-12-13
---

# ADR-062: Services Log Through the Shared Logger, Never console

## Context

The shared logger redacts sensitive keys, so guest fields (names, emails, phone numbers) stay out of service logs. A bare `console.warn` or `console.error` bypasses that redaction and the structured JSON shape the log pipeline reads. `base.js` allowed `console.warn`, `console.error` and `console.info` everywhere, so nothing stopped one from appearing in a service. The best-practices audit (#12034, tracker #12009) flagged it, and #12087 split out this step.

## Decision

`no-console` is `error`, with no console method allowed, for non-test source under `services/*/src/**` and `packages/service-bootstrap/src/**`. Test files (`*.test.ts`, `*.spec.ts`) and `generated/` keep the base setting.

- The rule lives in `packages/config/eslint/service.js` (`@mbe/config/eslint/service`). The three services use its default export (node tier plus the rule). `packages/service-bootstrap` uses `serviceBaseConfig`, the base tier plus the rule, because it linted with base rules only before and moving it to the type-aware node tier is a separate change.
- The `allow` list is explicit (`["__none__"]`, not a console method): ESLint keeps a rule's options when only the severity is overridden, and the rule schema rejects an empty array.
- Pinned by `scripts/__tests__/service-no-console.test.mjs`, which resolves each package's real config and fails if the rule is downgraded, gains an allowance, or its globs stop covering nested source files.
- Every call that existed when the rule landed was moved onto the logger, so there are no bulk suppressions. A new call fails `pnpm lint`; never `--suppress-all` to make one pass.
- Code with no logger yet takes one inline `// eslint-disable-next-line no-console -- <reason>` that names why. The sites are: `packages/service-bootstrap` `observability/sdk.ts` (the telemetry mode line runs before Fastify exists) and `start-service-server.ts` (the catch for a failed `buildApp()`, so no instance); `services/agent` `services/logger.ts` (the fallback until `setServiceLogger` binds pino); `services/reservations` `services/service-log.ts` (the fallback before `setServiceLogger` binds pino, used by config checks that run ahead of the Fastify instance).
- The telemetry allowlists behind that redaction are pinned too: `packages/service-bootstrap/src/observability/telemetry-allowlist.test.ts` (`METADATA_KEYS`, `APP_EXPORTED_SCOPES`, with a shrink-only exception ratchet) and `packages/sentry/src/redact-keys.test.ts` (credential keys), #12092.
- The CORS helpers in service-bootstrap take an optional logger; `createServiceApp` passes `fastify.log`, and a caller with none logs nothing.

- Observability coverage is enforced by `scripts/check-observability-coverage.mjs` (in `repo-audit`, #12093): every deployable under `services/*` and `apps/*` imports the shared Sentry init (`@mbe/sentry` or `@mbe/service-bootstrap`), and every service is named in the Sentry heartbeat (`.github/workflows/sentry-heartbeat.yml` and its target registry `scripts/sentry-heartbeat-targets.mjs`). Gaps live in the shrink-only `scripts/observability-coverage-allowlist.json`.

Out of scope: changing the logger library, redacting more keys, and the `packages/sentry` `redact.ts` policy.

## Consequences

- A new `console.*` call in service code fails lint instead of reaching review.
- The few inline disables are a greppable list of pre-logger code (`grep -rn "eslint-disable-next-line no-console" services packages/service-bootstrap`).

## Alternatives Considered

- Allow `warn` and `error` (the base setting): rejected, those are the calls most likely to carry an error object that holds guest data.
- Suppress the existing calls in bulk and migrate later: rejected, it leaves the redaction gap open and the lint rule unproven; the calls were moved in the same change.
- A custom local rule that flags guest-looking arguments: rejected, high false-positive and false-negative rate; banning the channel is simpler and checkable.
- Put the rule in `node.js`: rejected, that tier is shared with tools, `agent-core` and smoke tests, where console output is the product.

## See Also

- #12087, #12034, #12009
- `packages/config/eslint/service.js`
- `scripts/__tests__/service-no-console.test.mjs`
