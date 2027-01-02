import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["prefer-rialto-components"];
if (!rule) throw new Error("prefer-rialto-components rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

const RIALTO = "@mattbutlerengineering/rialto";

ruleTester.run("prefer-rialto-components", rule, {
  valid: [
    // No mapped native elements — nothing to report.
    {
      code: "const x = () => <Button>Click</Button>;\n",
    },
    // The Rialto package itself is exempt (circularity guard).
    {
      code: "const x = () => <button>Click</button>;\n",
      filename: "/repo/packages/rialto/src/Button.tsx",
    },
  ],
  invalid: [
    // NO import present: still warns on both tags, but MUST NOT autofix —
    // renaming without the import would produce TS2304 / ReferenceError.
    // `output: null` asserts no autofix is suggested (code left unchanged).
    {
      code: "const x = () => <button>Click</button>;\n",
      errors: 2,
      output: null,
    },
    // span -> Text, no import: warns, no autofix.
    {
      code: "const x = () => <span>hi</span>;\n",
      errors: 2,
      output: null,
    },
    // A DIFFERENT Rialto component is imported, but not the mapped one:
    // Button is not in scope, so no autofix.
    {
      code: `import { Input } from "${RIALTO}";\nconst x = () => <button>Click</button>;\n`,
      errors: 2,
      output: null,
    },
    // Button IS imported: fixer renames BOTH the opening and closing tag.
    {
      code: `import { Button } from "${RIALTO}";\nconst x = () => <button>Click</button>;\n`,
      errors: 2,
      output: `import { Button } from "${RIALTO}";\nconst x = () => <Button>Click</Button>;\n`,
    },
    // Text IS imported (span/p map to Text): both tags renamed consistently.
    {
      code: `import { Text } from "${RIALTO}";\nconst x = () => <span>hi</span>;\n`,
      errors: 2,
      output: `import { Text } from "${RIALTO}";\nconst x = () => <Text>hi</Text>;\n`,
    },
    // select -> Select, no import: warns, no autofix.
    {
      code: `const x = () => <select><option value="a">A</option></select>;\n`,
      errors: 2,
      output: null,
    },
    // Select IS imported: fixer renames both tags.
    {
      code: `import { Select } from "${RIALTO}";\nconst x = () => <select><option value="a">A</option></select>;\n`,
      errors: 2,
      output: `import { Select } from "${RIALTO}";\nconst x = () => <Select><option value="a">A</option></Select>;\n`,
    },
  ],
});

const requireErrorAlertTitle = localRules.rules["require-error-alert-title"];
if (!requireErrorAlertTitle) throw new Error("require-error-alert-title rule not found");

ruleTester.run("require-error-alert-title", requireErrorAlertTitle, {
  valid: [
    // Error Alert with a title — the case this rule exists to require.
    { code: '<Alert variant="error" title="Couldn\'t save">{msg}</Alert>;\n' },
    // Non-error variants need no title.
    { code: '<Alert variant="warning">{msg}</Alert>;\n' },
    { code: '<Alert variant="success">{msg}</Alert>;\n' },
    { code: "<Alert>{msg}</Alert>;\n" },
    // A dynamic (non-literal) variant can't be checked statically — skip it.
    { code: "<Alert variant={variant}>{msg}</Alert>;\n" },
    // Some other component named Alert-ish but not exactly `Alert` is out of scope.
    { code: '<MyAlert variant="error">{msg}</MyAlert>;\n' },
  ],
  invalid: [
    {
      code: '<Alert variant="error">{msg}</Alert>;\n',
      errors: 1,
    },
    {
      code: '<Alert variant={"error"}>{msg}</Alert>;\n',
      errors: 1,
    },
  ],
});

const noBareErrorAlert = localRules.rules["no-bare-error-alert"];
if (!noBareErrorAlert) throw new Error("no-bare-error-alert rule not found");

ruleTester.run("no-bare-error-alert", noBareErrorAlert, {
  valid: [
    // Non-error variants are unaffected — only "error" must route through ErrorRetryBanner.
    { code: '<Alert variant="warning">{msg}</Alert>;\n' },
    { code: "<Alert>{msg}</Alert>;\n" },
    // A dynamic (non-literal) variant can't be checked statically — skip it, as in the title rule.
    { code: "<Alert variant={variant}>{msg}</Alert>;\n" },
  ],
  invalid: [
    {
      code: '<Alert variant="error" title="Couldn\'t load">{msg}</Alert>;\n',
      errors: 1,
    },
    {
      code: '<Alert variant={"error"}>{msg}</Alert>;\n',
      errors: 1,
    },
  ],
});

const scrollToAnchorMovesFocus = localRules.rules["scroll-to-anchor-moves-focus"];
if (!scrollToAnchorMovesFocus) throw new Error("scroll-to-anchor-moves-focus rule not found");

ruleTester.run("scroll-to-anchor-moves-focus", scrollToAnchorMovesFocus, {
  valid: [
    // A .focus() call in the same function satisfies the rule, whichever order the calls run in
    // and even chained straight off the same lookup, with no intermediate variable.
    {
      code: 'function go() { document.getElementById("x")?.focus({ preventScroll: true }); document.getElementById("x")?.scrollIntoView(); }',
    },
    {
      code: 'const go = () => { document.getElementById("x")?.scrollIntoView(); document.getElementById("x")?.focus(); };',
    },
    // The fixed NightShowcase.tsx shape (#12327): the lookup is held in a variable before
    // scrollIntoView() is called on it. The rule only follows the direct-chain shape below
    // (checking the object expression text), so it does not re-check a variable's origin —
    // deliberately: tracing arbitrary assignments back to their source risks false positives
    // this rule isn't built to rule out. A real case like this still needs its own focus()
    // call to read as correct to a reviewer, which it has here.
    {
      code: 'function go() { const el = ref.current?.querySelector<HTMLElement>(`[id="${id}"]`); el?.scrollIntoView(); el?.focus(); }',
    },
    // Scrolling an already-tracked active item (ref/Map/array index, not an id lookup) is a
    // different, already-focus-managed pattern this rule does not describe.
    {
      code: 'function go() { activeItemRef.current?.scrollIntoView({ block: "nearest" }); }',
    },
    {
      code: "function go() { itemRefs.current.get(id)?.scrollIntoView(); }",
    },
  ],
  invalid: [
    // The exact shape fixed in OverviewPage.tsx (#12313): no focus() anywhere in the handler.
    {
      code: 'const go = () => { document.getElementById("get-started")?.scrollIntoView({ behavior: "smooth" }); };',
      errors: 1,
    },
    // The exact shape fixed in NightShowcase.tsx (#12327) before that fix: querySelector by id,
    // chained straight into scrollIntoView, no focus() call anywhere in the effect.
    {
      code: 'function go() { containerRef.current?.querySelector(`[id="${id}"]`)?.scrollIntoView({ block: "start" }); }',
      errors: 1,
    },
  ],
});

const requireUnicodeNormalizeBeforeAsciiStrip =
  localRules.rules["require-unicode-normalize-before-ascii-strip"];
if (!requireUnicodeNormalizeBeforeAsciiStrip) {
  throw new Error("require-unicode-normalize-before-ascii-strip rule not found");
}

ruleTester.run(
  "require-unicode-normalize-before-ascii-strip",
  requireUnicodeNormalizeBeforeAsciiStrip,
  {
    valid: [
      // A .normalize() call earlier in the chain lets accented letters transliterate first.
      {
        code: 'name.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\\s-]/g, "");',
      },
      // A char class that isn't an ASCII alnum strip is unaffected.
      { code: 'name.replace(/[^\\w-]/g, "");' },
      // Not a .replace() call at all.
      { code: "name.toLowerCase();" },
    ],
    invalid: [
      // The exact shape fixed in generate-slug.ts: strips non-ASCII without normalizing first.
      {
        code: 'name.toLowerCase().replace(/[^a-z0-9\\s-]/g, "");',
        errors: 1,
      },
      {
        code: 'name.replace(/[^a-zA-Z0-9-]/g, "-");',
        errors: 1,
      },
    ],
  }
);

const noNamelessRoleFilter = localRules.rules["no-nameless-role-filter"];
if (!noNamelessRoleFilter) throw new Error("no-nameless-role-filter rule not found");

// #12725/#12774: cancelledMessage() used getByRole("paragraph", { name }) to
// match a <p> by its text. The "paragraph" role has "Accessible Name:
// prohibited" in WAI-ARIA 1.2, so the `name` filter can never match real
// content and the locator silently finds nothing — exactly the regression
// #12774 had to re-fix after #12725 shipped it. This rule catches any
// getByRole(<nameless role>, { name }) call before it ships again.
ruleTester.run("no-nameless-role-filter", noNamelessRoleFilter, {
  valid: [
    // A role that DOES support an accessible name: fine.
    { code: 'page.getByRole("button", { name: "Save" });' },
    { code: 'page.getByRole("paragraph")' },
    // Filtering by text instead of the (nonexistent) accessible name: the #12774 fix shape.
    { code: 'page.getByRole("paragraph").filter({ hasText: "x" });' },
    // A `name` option on a nameless role, but not a locator-name filter (different `name` key use).
    { code: 'something.getByRole("paragraph", { exact: true });' },
    // "time" and "definition" are author-nameable per WAI-ARIA 1.2 §5.2.8.4 — a
    // `name` filter on them is legitimate and must not be flagged.
    { code: 'page.getByRole("time", { name: "Posted today" });' },
    { code: 'page.getByRole("definition", { name: "Opening hours" });' },
  ],
  invalid: [
    {
      code: 'page.getByRole("paragraph", { name: "This reservation has been cancelled." });',
      errors: 1,
    },
    { code: 'page.getByRole("generic", { name: "x" });', errors: 1 },
    { code: 'page.getByRole("presentation", { name: "x" });', errors: 1 },
    { code: 'page.getByRole("none", { name: "x" });', errors: 1 },
    { code: 'page.getByRole("strong", { name: "x" });', errors: 1 },
  ],
});

const noStaticAriaSelected = localRules.rules["no-static-aria-selected"];
if (!noStaticAriaSelected) throw new Error("no-static-aria-selected rule not found");

ruleTester.run("no-static-aria-selected", noStaticAriaSelected, {
  valid: [
    // Tracks a selected item's state — exactly what aria-selected must do.
    { code: 'const x = () => <li role="option" aria-selected={selectedId === id} />;' },
    // A non-choosable placeholder row (loading/empty/"more") is legitimately
    // never selected, as long as aria-disabled says so too.
    {
      code: 'const x = () => <li role="option" aria-selected={false} aria-disabled="true" />;',
    },
    { code: 'const x = () => <li role="option" aria-selected aria-disabled="true" />;' },
  ],
  invalid: [
    // The TableChoiceStep.tsx bug: a real, choosable option whose aria-selected
    // can never become true.
    {
      code: 'const x = () => <li role="option" aria-selected={false} />;',
      errors: 1,
    },
    {
      code: 'const x = () => <li role="option" aria-selected={true} />;',
      errors: 1,
    },
    {
      code: 'const x = () => <li role="option" aria-selected />;',
      errors: 1,
    },
  ],
});

const noEarlyReturnBeforeOpenProp = localRules.rules["no-early-return-before-open-prop"];
if (!noEarlyReturnBeforeOpenProp)
  throw new Error("no-early-return-before-open-prop rule not found");

ruleTester.run("no-early-return-before-open-prop", noEarlyReturnBeforeOpenProp, {
  valid: [
    // Guards on `open` itself — that's the prop this rule exists to protect, not a problem.
    {
      code: "function D({ data, open, onClose }) { if (!open) return null; return <Drawer open={open} onClose={onClose}>{data}</Drawer>; }",
    },
    // No `open` prop at all — not an overlay-visibility component this rule describes.
    {
      code: "function D({ data, onClose }) { if (!data) return null; return <Drawer onClose={onClose}>{data}</Drawer>; }",
    },
    // Guards on a different prop but doesn't return null (e.g. bare `return`) — nothing unmounts.
    {
      code: "function D({ data, open, onClose }) { if (!data) return; return <Drawer open={open} onClose={onClose}>{data}</Drawer>; }",
    },
    // The fix: guards on a local value (derived, e.g. via useState) that holds the last
    // non-null prop while closing, never on the raw prop itself.
    {
      code: "function D({ data, open, onClose }) { const [last, setLast] = useState(data); const shown = data ?? last; if (!shown) return null; return <Drawer open={open} onClose={onClose}>{shown}</Drawer>; }",
    },
  ],
  invalid: [
    // The RecoveryCaseDrawer bug (#13903): nulling `recoveryCase` the instant `onClose`
    // fires unmounts the Drawer before its exit animation runs.
    {
      code: "function RecoveryCaseDrawer({ recoveryCase, open, onClose }) { if (!recoveryCase) return null; return <CaseDrawerBody recoveryCase={recoveryCase} open={open} onClose={onClose} />; }",
      errors: 1,
    },
    // Same shape, block-bodied `if`.
    {
      code: "function GuestDrawer({ guest, open, onClose }) { if (!guest) { return null; } return <Drawer open={open} onClose={onClose}>{guest.name}</Drawer>; }",
      errors: 1,
    },
  ],
});

const noMemberListOwnerDerivation = localRules.rules["no-member-list-owner-derivation"];
if (!noMemberListOwnerDerivation) {
  throw new Error("no-member-list-owner-derivation rule not found");
}

// The TonightNoteCard bug: `team.data?.members.some((m) => m.isViewer && m.isOwner)`
// reads false for a platform admin, who has no membership row at the venue, even
// though the team API's `viewerCanChangeOwners` already covers owner-or-admin.
ruleTester.run("no-member-list-owner-derivation", noMemberListOwnerDerivation, {
  valid: [
    // The fix shape: read the precomputed field directly.
    { code: "const isOwner = team.data?.viewerCanChangeOwners === true;" },
    // .some on an unrelated predicate.
    { code: 'const hasManager = members.some((m) => m.role === "manager");' },
    // Checks isOwner alone — not the buggy isViewer-gated combination.
    { code: "const anyOwner = members.some((m) => m.isOwner);" },
    // Two different params compared across two different member rows — not this shape.
    { code: "const x = members.some((m) => m.isViewer) && other.some((n) => n.isOwner);" },
  ],
  invalid: [
    {
      code: "const isOwner = team.data?.members.some((m) => m.isViewer && m.isOwner) ?? false;",
      errors: 1,
    },
    // Operand order swapped.
    {
      code: "const isOwner = members.some((m) => m.isOwner && m.isViewer);",
      errors: 1,
    },
    // `.find` instead of `.some`.
    {
      code: "const viewerRow = members.find((m) => m.isViewer && m.isOwner);",
      errors: 1,
    },
    // Block-bodied callback with an explicit `return`.
    {
      code: "const isOwner = members.some((m) => { return m.isViewer && m.isOwner; });",
      errors: 1,
    },
  ],
});

const requireExitCodeInMainCatch = localRules.rules["require-exit-code-in-main-catch"];
if (!requireExitCodeInMainCatch) {
  throw new Error("require-exit-code-in-main-catch rule not found");
}

// #14020/#14025: `main().catch(console.error)` logs the error but exits 0, so a
// failed script script (seed, migration) reads as a success to its caller.
ruleTester.run("require-exit-code-in-main-catch", requireExitCodeInMainCatch, {
  valid: [
    // The fix shape: the handler sets process.exitCode.
    {
      code: "main().catch((error) => { console.error(error); process.exitCode = 1; });",
    },
    // process.exit() also counts.
    { code: "main().catch((error) => { console.error(error); process.exit(1); });" },
    // .finally() chained after a compliant .catch() — still covered.
    {
      code: "main().catch((e) => { process.exitCode = 1; }).finally(() => db.close());",
    },
    // A named handler whose own body sets process.exitCode.
    {
      code: "function onFail(e) { console.error(e); process.exitCode = 1; }\nmain().catch(onFail);",
    },
    // Not a call to the literal `main` function — out of scope.
    { code: "run().catch(console.error);" },
    // .catch() on something other than a call expression.
    { code: "promise.catch(console.error);" },
  ],
  invalid: [
    // The exact bug: logs but never sets an exit signal.
    {
      code: "main().catch(console.error);",
      errors: 1,
    },
    // Same bug, chained with .finally().
    {
      code: "main().catch(console.error).finally(() => db.close());",
      errors: 1,
    },
    // Inline handler that logs but never exits non-zero.
    {
      code: "main().catch((error) => { console.error(error); });",
      errors: 1,
    },
  ],
});

const requireSelectionAwarePasteSplice = localRules.rules["require-selection-aware-paste-splice"];
if (!requireSelectionAwarePasteSplice) {
  throw new Error("require-selection-aware-paste-splice rule not found");
}

// The TagsInput bug (#14532): pasting a comma list always appended to the end of the
// draft, dropping any selection or caret position.
ruleTester.run("require-selection-aware-paste-splice", requireSelectionAwarePasteSplice, {
  valid: [
    // The fix shape: reads selectionStart/selectionEnd before splicing.
    {
      code: "const onPaste = (e) => { const text = e.clipboardData.getData('text'); e.preventDefault(); const { selectionStart, selectionEnd } = e.currentTarget; const start = selectionStart ?? draft.length; const end = selectionEnd ?? start; commit(`${draft.slice(0, start)}${text}${draft.slice(end)}`.split(/[,\\n]/)); };",
    },
    // PinInput shape: a clipboard paste handler, but fills fixed per-character slots by
    // index — no .split(, so there is no list-from-text build to splice at a caret.
    {
      code: "const handlePaste = (index) => (e) => { e.preventDefault(); const pasted = e.clipboardData.getData('text/plain').trim(); const next = [...chars]; let cursor = index; for (const ch of pasted) { next[cursor] = ch; cursor++; } updateValue(next); };",
    },
    // preventDefault with no clipboardData at all — not a paste handler.
    {
      code: "const onSubmit = (e) => { e.preventDefault(); commit(value.split(',')); };",
    },
    // Reads clipboardData and preventDefaults, but never splits into a list.
    {
      code: "const onPaste = (e) => { const text = e.clipboardData.getData('text'); e.preventDefault(); setValue(text); };",
    },
  ],
  invalid: [
    // The exact bug: appends pasted text to the draft, then splits — selection is lost.
    {
      code: "const onPaste = (e) => { const text = e.clipboardData.getData('text'); if (!/[,\\n]/.test(text)) return; e.preventDefault(); commit(`${draft}${text}`.split(/[,\\n]/)); };",
      errors: 1,
    },
    // Same shape via string concatenation instead of a template literal.
    {
      code: "const onPaste = (e) => { const text = e.clipboardData.getData('text'); e.preventDefault(); commit((draft + text).split(',')); };",
      errors: 1,
    },
  ],
});

const requireEmptyStateAnatomy = localRules.rules["require-empty-state-anatomy"];
if (!requireEmptyStateAnatomy) throw new Error("require-empty-state-anatomy rule not found");

ruleTester.run("require-empty-state-anatomy", requireEmptyStateAnatomy, {
  valid: [
    {
      code: '<EmptyState illustration="reservations" heading="No reservations yet" description="New bookings will appear here." />',
    },
    {
      code: '<EmptyState illustration="search" heading="No results" action={<Button>Clear filters</Button>} />',
    },
  ],
  invalid: [
    {
      code: '<EmptyState heading="No reservations yet" description="New bookings will appear here." />',
      errors: 1,
    },
    {
      code: '<EmptyState illustration="reservations" description="New bookings will appear here." />',
      errors: 1,
    },
    {
      code: '<EmptyState illustration="reservations" heading="No reservations yet" />',
      errors: 1,
    },
  ],
});

const noUnguardedUseQuery = localRules.rules["no-unguarded-use-query"];
if (!noUnguardedUseQuery) throw new Error("no-unguarded-use-query rule not found");

// #14688: offline, TanStack pauses a read instead of failing it (no error, no data).
// create-query-hook.ts's readError turns that pause into a real error; a file that
// calls useQuery directly and skips readError reads the pause as an empty result.
ruleTester.run("no-unguarded-use-query", noUnguardedUseQuery, {
  valid: [
    // No useQuery import at all — nothing to guard.
    { code: 'import { useMutation } from "@tanstack/react-query";\nconst x = useMutation({});' },
    // The established manual pattern: useQuery alongside an imported readError.
    {
      code: 'import { useQuery } from "@tanstack/react-query";\nimport { readError } from "./create-query-hook.js";\nconst q = useQuery({});\nconst error = readError(q);',
    },
  ],
  invalid: [
    // The exact pre-fix shape (useGroupTonight.ts, useDashboardStatsQuery.ts before #14711):
    // useQuery called with no readError anywhere in the file.
    {
      code: 'import { useQuery } from "@tanstack/react-query";\nconst q = useQuery({});\nconst isLoading = q.isLoading;',
      errors: 1,
    },
  ],
});
