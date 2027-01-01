# Architecture Decision Records

This directory contains Architecture Decision Records (ADRs) documenting significant technical decisions made in the mattbutlerengineering monorepo.

## Index

| ADR                                                                                      | Title                                                                                            | Status                                          | Date       |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ---------- |
| [ADR-001](ADR-001-rialto-over-tailwind.md)                                               | Design System Unification (Rialto over Tailwind)                                                 | active                                          | 2026-03-28 |
| [ADR-002](ADR-002-api-error-format.md)                                                   | API Error Format                                                                                 | active                                          | 2026-04-06 |
| [ADR-003](ADR-003-auth-architecture.md)                                                  | Auth Architecture                                                                                | active                                          | 2026-04-06 |
| [ADR-004](ADR-004-edge-routing.md)                                                       | Edge Routing                                                                                     | superseded (by ADR-011)                         | 2026-04-06 |
| [ADR-005](ADR-005-agent-worktree-isolation.md)                                           | Agent Worktree Isolation                                                                         | active                                          | 2026-04-06 |
| [ADR-006](ADR-006-health-check-architecture.md)                                          | Health Check Architecture                                                                        | superseded (by ADR-009)                         | 2026-04-06 |
| [ADR-007](ADR-007-api-versioning-strategy.md)                                            | API Versioning Strategy                                                                          | active                                          | 2026-05-16 |
| [ADR-008](ADR-008-error-handling-standard.md)                                            | Error Handling Standard                                                                          | active                                          | 2026-05-16 |
| [ADR-009](ADR-009-health-check-patterns.md)                                              | Health Check Patterns                                                                            | active                                          | 2026-05-16 |
| [ADR-010](ADR-010-service-authentication.md)                                             | Service Authentication                                                                           | active                                          | 2026-05-16 |
| [ADR-011](ADR-011-edge-routing-architecture.md)                                          | Edge Routing Architecture                                                                        | active                                          | 2026-06-14 |
| [ADR-012](ADR-012-single-primary-memory-system.md)                                       | Single Primary Memory System                                                                     | active                                          | 2026-06-21 |
| [ADR-013](ADR-013-rialto-catalog-source.md)                                              | Co-located CatalogSource for Rialto Catalog Metadata                                             | active                                          | 2026-06-21 |
| [ADR-014](ADR-014-deployment-topology.md)                                                | Deployment Topology                                                                              | active                                          | 2026-06-30 |
| [ADR-015](ADR-015-monorepo-tooling.md)                                                   | Monorepo Tooling (pnpm workspaces + Turborepo)                                                   | amended (by ADR-077, ADR-078, ADR-079, ADR-080) | 2026-06-30 |
| [ADR-016](ADR-016-green-main-merge-gating.md)                                            | Green-Main Merge-Gating Policy                                                                   | active                                          | 2026-06-30 |
| [ADR-017](ADR-017-agent-execution-architecture.md)                                       | Agent Execution Architecture                                                                     | active                                          | 2026-06-30 |
| [ADR-018](ADR-018-learning-loop-architecture.md)                                         | Continuous-Improvement / Learning-Loop Architecture                                              | active                                          | 2026-06-30 |
| [ADR-019](ADR-019-in-process-jobworker-delivery.md)                                      | In-Process JobWorker Delivery                                                                    | active                                          | 2026-07-04 |
| [ADR-020](ADR-020-hybrid-role-venue-authorization.md)                                    | Hybrid Role/Venue Authorization                                                                  | active                                          | 2026-07-05 |
| [ADR-021](ADR-021-fail-fast-auth-authority-startup-validation.md)                        | Fail-Fast Startup Validation of AUTH_AUTHORITY                                                   | active                                          | 2026-07-11 |
| [ADR-022](ADR-022-vibe-adapter-seam.md)                                                  | Earn the Vibe Seam with a Second (Reduced-Data) Adapter                                          | active                                          | 2026-07-11 |
| [ADR-023](ADR-023-merge-train-batch-composition.md)                                      | Zone-Spread Merge-Train Batch Composition                                                        | amended (by ADR-027)                            | 2026-07-11 |
| [ADR-024](ADR-024-date-value-vocabulary.md)                                              | Unified ISO-String Date-Value Vocabulary (Calendar/DatePicker/DateRange)                         | active                                          | 2026-08-06 |
| [ADR-025](ADR-025-motion-presets-through-context.md)                                     | Resolve Motion Presets Through Context, Not Imported Constants                                   | active                                          | 2026-08-15 |
| [ADR-026](ADR-026-postgres-rls-venue-backstop.md)                                        | Postgres Row-Level Security as a Venue-Scoping Backstop                                          | active                                          | 2026-09-13 |
| [ADR-027](ADR-027-same-zone-batching-under-nonstrict-main.md)                            | Same-Zone Batching Under Non-Strict Main                                                         | active                                          | 2026-10-14 |
| [ADR-028](ADR-028-rialto-localization-through-context.md)                                | Localize Rialto Through an Optional Context with Typed Per-Locale Dictionaries                   | active                                          | 2026-10-13 |
| [ADR-029](ADR-029-reservation-date-is-service-day.md)                                    | A Reservation's Date Is Its Service Day                                                          | active                                          | 2026-10-25 |
| [ADR-030](ADR-030-availability-layered-rows-pure-engine.md)                              | Venue Availability as Layered Rows with Typed Payloads, Resolved by One Pure Engine              | amended (by ADR-037, ADR-041)                   | 2026-10-25 |
| [ADR-031](ADR-031-regular-week-service-days-and-hour-sets.md)                            | A Service Row Carries Its Own Days and Per-Weekday Hour Sets                                     | superseded (by ADR-041)                         | 2026-11-03 |
| [ADR-032](ADR-032-section-closure-is-a-tables-rule-that-remembers-its-section.md)        | A Section Closure Is a Tables Rule That Remembers Its Section                                    | superseded (by ADR-041)                         | 2026-11-07 |
| [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md)                         | Expressive Motion and Atmosphere Are Allowed Repo-Wide                                           | active                                          | 2026-11-20 |
| [ADR-034](ADR-034-service-aware-mode-is-a-scoped-paint-only-override.md)                 | Service-Aware Mode Is a Scoped, Paint-Only Override, Not a Vibe Preset                           | provisional                                     | 2026-11-25 |
| [ADR-035](ADR-035-mid-tone-surfaces-are-data-surface-token-scopes.md)                    | Mid-Tone Surfaces Are data-surface Token Scopes, and Derived Tokens Re-Resolve on Every Scope    | provisional                                     | 2026-11-25 |
| [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md)                                 | PR CI Reaches CI Gate in Under 15 Minutes at p90, Measured Push to Result                        | active                                          | 2026-11-27 |
| [ADR-037](ADR-037-availability-is-one-ordered-pipeline-of-eight-gates.md)                | Availability Is One Ordered Pipeline of Eight Gates, with One Reason Code per Refusal            | active                                          | 2026-11-28 |
| [ADR-038](ADR-038-the-phone-channel-runs-the-same-pipeline.md)                           | The Phone Channel Runs the Same Pipeline, Skipping the Booking Window and the Seating Grid       | active                                          | 2026-11-28 |
| [ADR-039](ADR-039-three-soft-limits-and-a-recorded-override.md)                          | Three Soft Limits, and a Staff Override Needs a Reason Stored on the Booking                     | active                                          | 2026-11-28 |
| [ADR-040](ADR-040-a-hold-is-rechecked-and-payment-comes-before-confirmation.md)          | A Hold Is Re-Checked by the Full Pipeline, and Payment Comes Before Confirmation                 | active                                          | 2026-11-28 |
| [ADR-041](ADR-041-venue-config-folds-into-three-concepts.md)                             | Venue Availability Config Folds into Weekly Schedule, Date Exception and Block                   | active                                          | 2026-11-28 |
| [ADR-042](ADR-042-a-time-based-waitlist-opens-only-when-the-venue-is-full.md)            | A Time-Based Waitlist Opens Only on no_table or pacing and Re-Runs the Check                     | active                                          | 2026-11-28 |
| [ADR-043](ADR-043-the-gate-walkthrough-dom-first-three-js-isolated.md)                   | The Gate Walkthrough Keeps the DOM as the Source of Truth and three.js in an Isolated Lazy Chunk | active                                          | 2026-11-28 |
| [ADR-044](ADR-044-every-user-facing-refusal-offers-a-path-to-fix-it.md)                  | Every User-Facing Refusal Offers a Path to Fix It                                                | active                                          | 2026-11-29 |
| [ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md)         | Resource Icons Are Hand-Drawn Stickers Painted From Tokens                                       | amended (by ADR-071)                            | 2026-11-30 |
| [ADR-046](ADR-046-every-page-has-one-primary-button-in-its-header.md)                    | Every Page Has One Primary Button as Its Main Action, in the Page Header                         | active                                          | 2026-11-30 |
| [ADR-047](ADR-047-form-actions-sit-at-the-bottom-right-primary-last.md)                  | Form Actions Sit at the Bottom Right, Secondary Then Primary                                     | active                                          | 2026-11-30 |
| [ADR-048](ADR-048-breadcrumb-labels-match-sidebar-and-page-titles.md)                    | Breadcrumb Labels Match the Sidebar and the Page Title                                           | active                                          | 2026-11-30 |
| [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md)         | Hospitality Pages Share One Body, State and Overlay Pattern                                      | active                                          | 2026-12-01 |
| [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md)                      | Hospitality Styles Use Tokens for Every Scale                                                    | active                                          | 2026-12-01 |
| [ADR-051](ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md)              | Chat Tools Load by Group and Request Size Is Budgeted                                            | active                                          | 2026-12-08 |
| [ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md)  | MCP Servers Are Narrow, Structured and Scoped by the Caller's Token                              | active                                          | 2026-12-12 |
| [ADR-053](ADR-053-oauth-21-for-mcp-is-deferred-until-a-public-client-exists.md)          | OAuth 2.1 for MCP Is Designed Now, Built When a Public Client Exists                             | provisional                                     | 2026-12-13 |
| [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md)              | Controls in a Row Use One Size Token and Meet a Touch Floor                                      | active                                          | 2026-12-12 |
| [ADR-055](ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md)                 | UI Polish Is Measured at Four Widths and Ratcheted                                               | active                                          | 2026-12-12 |
| [ADR-056](ADR-056-e2e-specs-follow-playwright-best-practices-enforced-by-lint.md)        | E2E Specs Follow Playwright Best Practices, Enforced by Lint                                     | active                                          | 2026-12-13 |
| [ADR-057](ADR-057-loading-success-and-failure-have-one-pattern-each.md)                  | Loading, Success and Failure Have One Pattern Each                                               | active                                          | 2026-12-13 |
| [ADR-058](ADR-058-illustrated-scenes-are-paper-dioramas-cut-from-tokens.md)              | Illustrated Scenes Are Paper Dioramas Cut From Tokens                                            | amended (by ADR-070)                            | 2026-12-13 |
| [ADR-059](ADR-059-chat-conversations-are-author-only-and-kept-30-days.md)                | Chat Conversations Are Author-Only, Kept 30 Days and Never Logged                                | active                                          | 2026-12-13 |
| [ADR-060](ADR-060-react-hooks-and-a11y-lint-rules-are-errors-with-suppressed-debt.md)    | React Hooks and Accessibility Lint Rules Are Errors, With Existing Debt Suppressed               | active                                          | 2026-12-13 |
| [ADR-061](ADR-061-coverage-floors-only-rise.md)                                          | Coverage Floors Only Rise                                                                        | active                                          | 2026-12-13 |
| [ADR-062](ADR-062-services-log-through-the-shared-logger-never-console.md)               | Services Log Through the Shared Logger, Never console                                            | active                                          | 2026-12-13 |
| [ADR-063](ADR-063-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md)                 | Dockerfile Hygiene Is a Ratcheted repo-audit Check                                               | active                                          | 2026-12-14 |
| [ADR-064](ADR-064-workflow-hygiene-is-a-ratcheted-repo-audit-check.md)                   | Workflow Hygiene Is a Ratcheted repo-audit Check                                                 | active                                          | 2026-12-14 |
| [ADR-065](ADR-065-chat-prompt-and-tool-changes-are-always-eval-gated.md)                 | Chat Prompt and Tool Changes Are Always Eval-Gated                                               | active                                          | 2026-12-13 |
| [ADR-066](ADR-066-static-sites-ship-a-baseline-of-security-headers.md)                   | Static Sites Ship a Baseline of Security Headers                                                 | active                                          | 2026-12-14 |
| [ADR-067](ADR-067-type-aware-promise-lint-rules-are-errors-with-suppressed-debt.md)      | Type-Aware Promise Lint Rules Are Errors in the Base Preset, With Existing Debt Suppressed       | active                                          | 2026-12-14 |
| [ADR-068](ADR-068-every-route-declares-schema-auth-and-a-rate-limit.md)                  | Every Route Declares a Schema, Auth and a Rate Limit                                             | active                                          | 2026-12-14 |
| [ADR-069](ADR-069-new-migrations-are-scanned-for-locking-hazards-in-repo-audit.md)       | New Migrations Are Scanned for Locking Hazards in repo-audit                                     | active                                          | 2026-12-14 |
| [ADR-070](ADR-070-the-landing-hero-may-play-its-own-night-with-safeguards.md)            | The Landing Hero May Play Its Own Night, With Safeguards                                         | active                                          | 2026-12-15 |
| [ADR-071](ADR-071-every-concept-wears-its-own-sticker-one-icon-language-in-the-app.md)   | Every Concept Wears Its Own Sticker, One Icon Language in the App                                | active                                          | 2026-12-15 |
| [ADR-072](ADR-072-controls-keep-one-quiet-line-icon-style-concepts-wear-stickers.md)     | Controls Keep One Quiet Line-Icon Style; Concepts Wear Stickers                                  | active                                          | 2026-12-15 |
| [ADR-073](ADR-073-joined-controls-share-a-surface-contract.md)                           | Joined Controls Share a Surface Contract                                                         | active                                          | 2026-12-22 |
| [ADR-074](ADR-074-css-starting-style-and-asymmetric-transition-primitives.md)            | Allow CSS @starting-style Reveals, Add Asymmetric Exit Preset, and Enforce Zero-Blur Motion      | active                                          | 2026-12-22 |
| [ADR-075](ADR-075-progressive-view-transitions-for-route-continuity.md)                  | Use Progressive View Transitions API for Guest, Marketing, and Showcase Route Continuity         | active                                          | 2026-12-22 |
| [ADR-076](ADR-076-visual-regression-tests-follow-deterministic-best-practices.md)        | Visual Regression Tests Follow Deterministic Best Practices, Enforced by repo-audit              | active                                          | 2026-12-22 |
| [ADR-077](ADR-077-turbo-cache-purity-and-task-input-correctness.md)                      | Turborepo Tasks Are Pure, Strictly Scoped by Inputs and Outputs, and Never Hash Auth Credentials | active                                          | 2026-12-24 |
| [ADR-078](ADR-078-turbo-graph-parallelism-and-deferred-hashing.md)                       | Parallelize Typecheck and Lint With Transit Nodes and Use Deferred Hashing for Generated Inputs  | active                                          | 2026-12-24 |
| [ADR-079](ADR-079-turbo-ci-caching-change-detection-and-eviction.md)                     | Turborepo CI Caching, Task-Level Affected Detection, and Bounded Local Cache Eviction            | active                                          | 2026-12-24 |
| [ADR-080](ADR-080-service-dockerfiles-use-turbo-prune-for-isolated-layer-caching.md)     | Service Dockerfiles Use turbo prune --docker for Isolated Layer Caching                          | active                                          | 2026-12-24 |
| [ADR-081](ADR-081-read-only-code-mode-alongside-narrow-mcp-and-cli-first-dev-tooling.md) | Read-Only Code Mode Alongside Narrow MCP, and CLI-First Developer Tooling                        | active                                          | 2026-12-24 |
| [ADR-082](ADR-082-every-ci-fix-names-its-root-cause-and-adds-a-guard.md)                 | Every CI Fix Names Its Root Cause and Adds a Guard                                               | active                                          | 2026-12-24 |
| [ADR-083](ADR-083-merge-workflows-consolidated-into-one-enqueuer.md)                     | Merge Workflows Consolidated into One Enqueuer                                                   | active                                          | 2026-12-25 |
| [ADR-084](ADR-084-apps-load-as-federation-remotes-in-one-shell.md)                       | Apps Load as Module Federation Remotes in One Shell                                              | active                                          | 2026-12-29 |
| [ADR-085](ADR-085-commit-a-test-only-for-a-reason.md)                                    | Commit a Test Only for a Reason                                                                  | active                                          | 2026-12-29 |
| [ADR-086](ADR-086-dashboard-pages-share-one-rhythm-and-three-widths.md)                  | Dashboard Pages Share One Rhythm and Three Widths                                                | active                                          | 2026-12-30 |
| [ADR-087](ADR-087-subheadings-are-smaller-than-the-page-title.md)                        | Subheadings Are Smaller Than the Page Title                                                      | active                                          | 2026-12-30 |
| [ADR-088](ADR-088-a-destination-has-one-name.md)                                         | A Destination Has One Name                                                                       | active                                          | 2026-12-30 |
| [ADR-089](ADR-089-each-figure-and-action-has-one-home.md)                                | Each Figure and Action Has One Home                                                              | active                                          | 2026-12-30 |
| [ADR-090](ADR-090-stylesheets-are-linted-with-stylelint.md)                              | Stylesheets Are Linted With Stylelint                                                            | active                                          | 2026-12-31 |
| [ADR-091](ADR-091-surfaces-share-one-outline-and-docked-chrome-one-row.md)               | Surfaces Share One Outline and Docked Chrome One Row                                             | active                                          | 2026-12-31 |
| [ADR-092](ADR-092-one-status-has-one-tone-everywhere.md)                                 | One Status Has One Tone Everywhere                                                               | active                                          | 2027-01-01 |
| [ADR-093](ADR-093-gold-is-never-text.md)                                                 | Gold Is Never Text                                                                               | active                                          | 2027-01-01 |
| [ADR-094](ADR-094-text-is-at-least-12px.md)                                              | Text Is at Least 12px                                                                            | active                                          | 2027-01-01 |
| [ADR-095](ADR-095-three-text-levels-you-can-tell-apart.md)                               | Three Text Levels You Can Tell Apart                                                             | active                                          | 2027-01-01 |
| [ADR-096](ADR-096-decorative-lines-are-lighter-than-control-edges.md)                    | Decorative Lines Are Lighter Than Control Edges                                                  | active                                          | 2027-01-01 |
| [ADR-097](ADR-097-only-clickable-cards-move.md)                                          | Only Clickable Cards Move                                                                        | active                                          | 2027-01-01 |
| [ADR-098](ADR-098-a-component-token-exists-only-if-it-is-read.md)                        | A Component Token Exists Only If It Is Read                                                      | active                                          | 2027-01-01 |
| [ADR-099](ADR-099-a-destructive-press-offers-undo-or-asks-first.md)                      | A Destructive Press Offers Undo or Asks First                                                    | active                                          | 2027-01-01 |
| [ADR-100](ADR-100-typed-input-is-not-discarded-by-accident.md)                           | Typed Input Is Not Discarded by Accident                                                         | active                                          | 2027-01-01 |

## Format

Each ADR follows this structure:

- **Context** -- What problem are we solving?
- **Decision** -- What did we decide?
- **Consequences** -- What are the trade-offs?
- **Alternatives Considered** -- What else did we evaluate?

## Statuses

| Status        | Meaning                                 |
| ------------- | --------------------------------------- |
| `active`      | Currently in effect                     |
| `superseded`  | Replaced by a newer ADR                 |
| `deprecated`  | No longer relevant                      |
| `proposed`    | Not yet accepted                        |
| `provisional` | In effect, pending validation           |
| `amended`     | Still in effect, changed by a later ADR |

`scripts/check-adr-index.mjs` (in `pnpm repo-audit`) enforces this index: a row per ADR file, a file per row, unique numbers, one of these statuses, and existing `(by ADR-NNN)` targets.

## Adding a New ADR

1. Copy an existing ADR as a template.
2. Use the next sequential number: `ADR-NNN-short-title.md`.
3. Fill in all four sections (Context, Decision, Consequences, Alternatives).
4. Add an entry to the index table above.
