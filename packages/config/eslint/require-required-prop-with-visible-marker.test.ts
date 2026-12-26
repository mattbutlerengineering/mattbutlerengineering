import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["require-required-prop-with-visible-marker"];
if (!rule) throw new Error("require-required-prop-with-visible-marker rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

const message = (name: string, id: string) =>
  `<${name} id="${id}"> is paired with a label showing a required marker (*) but has no "required" prop — assistive tech never learns the field is required.`;

ruleTester.run("require-required-prop-with-visible-marker", rule, {
  valid: [
    // The field is actually required.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" required /></>);\n',
    },
    // The marker in a plain wrapper element, also fine once required is present.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <span>*</span></label><Input id="n" required /></>);\n',
    },
    // No visible marker — an optional field needs no `required` prop.
    {
      code: 'const x = () => (<><label htmlFor="n">Name</label><Input id="n" /></>);\n',
    },
    // Marker present but the control is not a TARGET_COMPONENT.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Button id="n" /></>);\n',
    },
    // No matching control for this id — nothing to flag.
    {
      code: 'const x = () => (<><label htmlFor="missing">Name <Text>*</Text></label><Input id="n" /></>);\n',
    },
    // A bare `*` text marker, control already required.
    {
      code: 'const x = () => (<><label htmlFor="n">Name *</label><Input id="n" required /></>);\n',
    },
    // A string-literal `{"*"}` marker, control already required.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {"*"}</label><Input id="n" required /></>);\n',
    },
    // aria-required="true" already tells assistive tech the field is
    // required, whatever the native `required` attribute says.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" aria-required="true" /></>);\n',
    },
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" aria-required={true} /></>);\n',
    },
    // Explicit `required={true}` satisfies the rule.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" required={true} /></>);\n',
    },
    // Dynamic `required` paired with a conditional marker satisfies the rule.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {showMarker && <Text>*</Text>}</label><Input id="n" required={showMarker} /></>);\n',
    },
    // Conditional non-asterisk element in label needs no `required` prop.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {showHint && <Text>(optional)</Text>}</label><Input id="n" /></>);\n',
    },
    // `required={false}` with `aria-required="true"` is still announced as required.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" required={false} aria-required="true" /></>);\n',
    },
  ],
  invalid: [
    // The exact AddTableDialog.tsx / NewFloorPlanDialog.tsx shape, label before control.
    {
      code: 'const x = () => (<><label htmlFor="table-name">Name <Text>*</Text></label><Input id="table-name" placeholder="x" /></>);\n',
      errors: [{ message: message("Input", "table-name") }],
    },
    // Order-independent: control declared before its label.
    {
      code: 'const x = () => (<><Select id="country" options={o} /><label htmlFor="country">Country <Text>*</Text></label></>);\n',
      errors: [{ message: message("Select", "country") }],
    },
    // The marker nested one level deeper (a wrapper around the asterisk element).
    {
      code: 'const x = () => (<><label htmlFor="bio"><span>Bio <Text>*</Text></span></label><TextArea id="bio" /></>);\n',
      errors: [{ message: message("TextArea", "bio") }],
    },
    // A bare `*` tacked onto the visible text, no wrapper element — the gap
    // a stricter "the whole text node is exactly *" check would miss.
    {
      code: 'const x = () => (<><label htmlFor="n">Name *</label><Input id="n" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // A string-literal `{"*"}` marker — same gap, different JSX shape.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {"*"}</label><Input id="n" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // aria-required="false" does not satisfy the requirement.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" aria-required="false" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // Explicit `required={false}` does not wire up the native attribute.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" required={false} /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // Conditional `&&` JSX marker without `required`.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {showMarker && <Text>*</Text>}</label><Input id="n" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // Conditional ternary JSX marker without `required`.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {showMarker ? <Text>*</Text> : null}</label><Input id="n" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // Conditional `&&` string-literal marker without `required`.
    {
      code: 'const x = () => (<><label htmlFor="n">Name {showMarker && "*"}</label><Input id="n" /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
    // Explicit `required={undefined}` does not wire up the native attribute.
    {
      code: 'const x = () => (<><label htmlFor="n">Name <Text>*</Text></label><Input id="n" required={undefined} /></>);\n',
      errors: [{ message: message("Input", "n") }],
    },
  ],
});
