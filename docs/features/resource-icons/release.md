---
stage: ship
run: feature:resource-icons
date: 2026-11-30
outcome: released
released-at: 2026-11-30
---

# Release: Resource identity (icon and color per resource), PR #10691

## Pre-flight

- [ ] Verification green (no unresolved failures). Not fully: `verification.md` has 1 FAIL (the tables clause, no list surface) and 2 NOT RUN (the 5-tester hide-the-text pass, skipped by the Owner, and a real-browser walk of the full demo). Released on the Owner's explicit instruction (2026-11-29, "you have my permission to merge any changes").
- [x] No secrets in diff; target config present (Gitleaks and Secret Scan passed; no env or config change)
- [x] Migrations/data changes have a tested forward path (none: no migration, no data change)
- [x] Rollback plan concrete (below)

## Rollback plan

Trigger: a signed-in dashboard page is reported broken by the change (clipped or missing labels, a layout shift from the Card edge, unreadable chips), or an accessibility regression is reported.

Door: two-way. A revert removes the registry, tokens, chips and the Card `identity` prop. No data, migration or published package changes.

Blast radius: every signed-in dashboard page in the hospitality app changes appearance and most visual baselines change. Guest-facing surfaces carry no identity styling (guarded by `guest-isolation.test.tsx`).

```
git revert f33c45035          # squash commit of #10691, on a branch, then a PR
# after the revert merges, main republishes the visual baselines on its push
```

## Release log

1. Draft PR #10691 opened, baselines regenerated on the Linux runner and merged by hand (#10692, #10693), 2026-11-30.
2. Two review passes: 6/10 flag (rail label regression, fixed), then 9/10 pass at `bfed47de5`. Verdict comment posted.
3. CI Gate job conclusion `success` at `bfed47de5` (run 46375088296). `gh pr merge 10691 --squash` by the session under the Owner's permission → merged 2026-11-30T07:47:35Z as `f33c45035`.
4. `Deploy Static Sites` run 46376461992: Deploy Hospitality `success`, Deploy Rialto Web `success`, Deploy Marketing `success`, Post-Deploy Verification `success`.

## Post-release checks

- The deployed hospitality bundle contains the new code → `curl https://mattbutlerengineering.com/hospitality/` returned 200; `assets/index-C9usiVU7.js` contains `data-identity`.
- The dev-only hide-the-text sheet is not shipped → the main bundle has 0 matches for `identity-sheet` or `Resource identity sheet`. `/hospitality/dev/identity-sheet` returns the SPA's `index.html` (the fallback), not a route.
- Not checked: signed-in pages in production (needs a login); main's own CI and visual baseline publish for `f33c45035` were still running when this was written; the live `/health` version for the API services.
- Fix runs: not a fix run.

## Outcome

Shipped. Hospitality deployed and serves the new code. Known and carried forward, not hidden: recognisability of the 21 chips is unproven (5-tester pass skipped); tables have no chip; forced colors untested; chip name tooltips are issue #10684. The run stays at Operate (skipped by the brief) until someone has real feedback.
