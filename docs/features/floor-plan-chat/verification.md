---
stage: verify
run: feature:floor-plan-chat
date: 2026-12-08
---

# Verification: floor plan edits by chat (Milestones 1 to 3)

Image import (Milestone 4) is out of scope for this resume, so its criteria are not judged here.

| PRD success criterion                                                                       | Result | Evidence                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Demo, chat half: "make the patio tables 2-tops", approve the preview                        | Partly | `e2e/floor-plan-chat-proposal.spec.ts` with a mocked agent stream. No real model call was made.                                            |
| Chat edits preview first; nothing saves before approval; reject leaves the plan unchanged   | Met    | Same spec (no proposal write before Apply, none after Discard); `floor-plan-proposal.integration.test.ts` dry-run cases.                   |
| Booked tables block remove, move and seat cuts; the whole proposal is refused with guidance | Met    | `floor-plan-proposal-check.test.ts`, the integration test against local Postgres, `FloorPlanProposalPanel.test.tsx`, the blocked E2E case. |
| Rialto rules: keyboard, labels, 44px targets                                                | Partly | Panel tests cover keyboard and Escape. Screenshots at 1280px and 375px were read by eye. No axe run on the open panel.                     |

Added during review: a table with an unexpired checkout hold also blocks (`being_booked`).

## What ran

- `turbo run lint typecheck`, knip, `check-adr`, `check-deps`, i18n catalog check, hospitality size budgets: pass.
- Unit tests for types, service-bootstrap, api-client, agent and hospitality: pass. Reservations: one failure,
  `availability-preview.speed.test.ts`, a time budget that this branch does not touch, at machine load above 60.
- Proposal and floor plan tests rerun after the review fixes: pass, including the integration test.
- E2E: 3 of 3, run locally with a made-up signed-in session. CI runs it with the real Auth0 login.
