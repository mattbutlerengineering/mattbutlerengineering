---
id: ADR-057
title: Loading, Success and Failure Have One Pattern Each
status: active
date: 2026-12-13
---

# ADR-057: Loading, Success and Failure Have One Pattern Each

Decides #11978. Builds on [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md) (page body state) and [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md). Gaps: #11945, #11946.

## Context

Feedback is built screen by screen, so one job gets different treatment: a skeleton here, a spinner there; a toast or an inline Alert for the same save. Venues feel an unpredictable product, and screen-reader users hear it inconsistently.

Baseline, counted on 2026-12-13 as non-test `apps/hospitality/src/**/*.tsx` files using each pattern: `isLoading` 87, `<Skeleton` 47, `SkeletonGroup` 33, `PaperLoader` 1, `Handshake` 7, `useToast` 13, `ErrorRetryBanner` 42, `variant="error"` 47, `<Banner` 4, `role="alert"` 15, `role="status"` 59, `<EmptyState` 25. Skeleton is the dominant loading pattern, but 15 files hold Skeletons outside any `SkeletonGroup`, so they are silent to screen readers.

## Decision

| State x scope                 | Pattern                                           | Use X when, not Y                                          |
| ----------------------------- | ------------------------------------------------- | ---------------------------------------------------------- |
| Loading, page first load      | `Skeleton` inside `SkeletonGroup`                 | The layout is known. Not a spinner, which hides the shape. |
| Loading, region refresh       | Keep old content; `SkeletonGroup` only if empty   | Content exists. Not a blank flash.                         |
| Loading, action in flight     | `Button isLoading` (`aria-disabled`, focus stays) | The user pressed it. Not a toast.                          |
| Loading, delay                | Show nothing under 200 ms                         | Fast loads. Not a flicker.                                 |
| Success, save or create       | Toast, polite, auto-dismiss                       | The user stays on the page. Not an inline Alert.           |
| Success, page changes         | The page change itself                            | Navigation shows the result. No extra toast.               |
| Failure, field                | Field error text on the control                   | One field is wrong.                                        |
| Failure, form                 | Error `Alert` above the form                      | Several fields or a rejected submit.                       |
| Failure, request              | `ErrorRetryBanner` with Retry                     | A read failed and retry can work.                          |
| Failure, not-found or refusal | Error page or EmptyState with next step           | The route is the problem.                                  |
| Empty                         | `EmptyState`                                      | Nothing exists yet. It is not an error.                    |

Rules:

1. **Every `Skeleton` sits inside a `SkeletonGroup`** (`role="status"`, polite). Enforced by `loading-state-ratchet.test.ts`.
2. **Error is assertive, everything else polite.** Use `role="alert"` only for a failure the user must act on; `role="status"` for loading and success.
3. **Error Alerts are not dismissible** (#11975). They clear when the cause clears.
4. **A pending control stays focused and is `aria-disabled`**, with the click guarded. A pending dialog ignores Escape and backdrop.
5. **Toast:** the default is 4000 ms; no action or undo in a Toast; a Toast that carries information the user needs to keep is an Alert instead. Success Toasts are polite.
6. **Button and Badge announce only when `announce` is set**; `SkeletonGroup` carries the Skeleton announcement. Use `PaperLoader` and `Handshake` only for whole-app waits (auth, first boot), never inside a page.
7. **The 200 ms delay is a target, not yet built**; follow-up #11992.
8. **Copy never shows a server reason or an internal tool name.** Say what happened and what to do; wording follows `packages/rialto/docs/content/`.

## Consequences

- A screen author, or an agent, picks a pattern from the table without guessing.
- Screens that deviate are listed in the ratchet baseline and get follow-up issues, not fixes in this PR.
- The baseline only shrinks; a new bare Skeleton fails the test with the file named.

## Alternatives Considered

- **A lint rule.** Needs type-aware JSX analysis; the file-count ratchet matches `style-scales.test.ts` and is cheap.
- **Fix all deviations here.** Out of scope: this ADR decides, screens follow.

## See Also

- `packages/rialto/docs/decision-tree/index.md`, `packages/rialto/docs/feedback.md`, `apps/hospitality/src/loading-state-ratchet.test.ts`, `packages/rialto/docs/components/{Alert,Banner,Skeleton,Button,ConfirmDialog,EmptyState}.md`, `docs/ui-quality/responsive.md`.
