import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["require-submit-pending-guard"];
if (!rule) throw new Error("require-submit-pending-guard rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

const message =
  'A submit Button in a form whose onSubmit chains .then()/.finally() needs a "disabled" prop tied to the pending mutation, or a fast double-click/double-Enter fires the mutation twice.';

ruleTester.run("require-submit-pending-guard", rule, {
  valid: [
    // Guarded with a `saving` flag tied to the mutation — the real pattern.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void save().finally(() => setSaving(false)); }}>
          <Button type="submit" disabled={saving}>Save</Button>
        </form>
      );\n`,
    },
    // Synchronous-only onSubmit (no promise chain) needs no guard.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); setOpen(false); }}>
          <Button type="submit">Save</Button>
        </form>
      );\n`,
    },
    // A non-submit button inside an async form is unaffected by double-clicks.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void save().then(() => setOpen(false)); }}>
          <Button type="button" onClick={cancel}>Cancel</Button>
        </form>
      );\n`,
    },
    // A submit button with no enclosing form is out of scope for this rule.
    {
      code: `const x = () => <Button type="submit">Save</Button>;\n`,
    },
    // A spread could carry `disabled` dynamically — can't prove a violation statically.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void save().then(() => {}); }}>
          <Button {...buttonProps} type="submit">Save</Button>
        </form>
      );\n`,
    },
  ],
  invalid: [
    // The bug this rule exists to catch: a `.then()` chain with no `disabled` guard.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void onRename(name).then((ok) => ok && setRenaming(false)); }}>
          <Button type="submit">Save</Button>
        </form>
      );\n`,
      errors: [{ message }],
    },
    // Same defect via `.finally()` instead of `.then()`.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void save().finally(() => setSaving(false)); }}>
          <Button type="submit">Save</Button>
        </form>
      );\n`,
      errors: [{ message }],
    },
    // A statically-false disabled prop does not guard the submit at all.
    {
      code: `const x = () => (
        <form onSubmit={(e) => { e.preventDefault(); void save().finally(() => setSaving(false)); }}>
          <Button type="submit" disabled={false}>Save</Button>
        </form>
      );\n`,
      errors: [{ message }],
    },
  ],
});
