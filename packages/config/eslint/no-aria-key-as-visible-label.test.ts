import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-aria-key-as-visible-label"];
if (!rule) throw new Error("no-aria-key-as-visible-label rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

ruleTester.run("no-aria-key-as-visible-label", rule, {
  valid: [
    // An "*Aria" key on an aria-* attribute is exactly what it's for.
    { code: 'const x = () => <Toggle aria-label={t("menus.editor.soldOutAria", { name })} />;\n' },
    {
      code: 'const x = () => <Text aria-labelledby={t("section.titleAria", { name })} />;\n',
    },
    // A non-"Aria" key on a visible prop is unrelated to this rule.
    { code: 'const x = () => <Toggle label={t("menus.editor.soldOut")} />;\n' },
    // Not a t() call at all.
    { code: "const x = () => <Toggle label={someVariableAria} />;\n" },
    // Correct shape: visible text plus the "*Aria" key on aria-label.
    {
      code:
        'const x = () => <Toggle label={t("menus.editor.soldOut")} ' +
        'aria-label={t("menus.editor.soldOutAria", { name })} />;\n',
    },
  ],
  invalid: [
    // The exact regression: an "*Aria" key wired into the visible `label` prop.
    {
      code: 'const x = () => <Toggle label={t("menus.editor.soldOutAria", { name })} />;\n',
      errors: 1,
    },
    // Same defect shape on a different visible attribute.
    {
      code: 'const x = () => <Text title={t("menus.editor.dragAria", { name: item.name })} />;\n',
      errors: 1,
    },
    {
      code: 'const x = () => <Input placeholder={t("row.editAria")} />;\n',
      errors: 1,
    },
  ],
});
