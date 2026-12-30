---
paths:
  - "**/*.test.{ts,tsx,mjs}"
  - "**/e2e/**"
---

# Which tests to commit

Decision: [ADR-085](../../docs/adr/ADR-085-commit-a-test-only-for-a-reason.md).

Write any test you like while you work. Test-first stays mandatory. **Before the PR, commit a test only if it has one of these reasons:**

| Reason     | Means                                                                    |
| ---------- | ------------------------------------------------------------------------ |
| Contract   | A guest, venue, operator or another program relies on the behavior       |
| Invariant  | Money, auth, tenant isolation, migration or accessibility. Always commit |
| Regression | It failed before this fix                                                |
| Journey    | A critical flow end to end (book, pay, cancel, seat)                     |

Do not commit a test that only:

- repeats what types, lint, a schema or a named existing test already catch
- pins the wording of docs, prompts or comments (`check-test-hygiene.mjs` rule `prose-only`)
- covers a one-off benchmark or evaluation script
- asserts that a mock was called when the call is not the behavior

## How to write the ones you keep

- **Expected values come from the requirement**, never from reading what the code prints today.
- **Test at a public boundary**: a route, a rendered component, an exported function. Name the behavior in the title.
- **Extend before adding**: an existing file or `it.each` table first.
- **Replace, don't repair**: if a refactor breaks a test of internals and behavior did not change, delete it, and name the boundary test that covers the behavior in the PR.

## Removing tests

Delete when the subject is gone, one-off or unused, when the test only pins prose, or when it duplicates a named test. Coverage may nominate a test. It never justifies a deletion. Never delete an invariant test.
