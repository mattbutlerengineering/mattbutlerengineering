const tailwindPatterns = /\b(flex|grid|mt-|p-|text-|bg-|w-|h-|absolute|relative|z-|rounded)\b/;

/** Shared by the error-Alert rules below: is this `variant` attribute statically `"error"`? */
function isErrorVariant(attr) {
  const value = attr.value;
  if (!value) return false;
  if (value.type === "Literal") return value.value === "error";
  if (value.type === "JSXExpressionContainer" && value.expression.type === "Literal") {
    return value.expression.value === "error";
  }
  return false;
}

/** Shared by the error-Alert rules below: the error-variant `Alert`'s attributes, or `null`. */
function errorAlertAttrs(node) {
  if (node.name.type !== "JSXIdentifier" || node.name.name !== "Alert") return null;
  const attrs = node.attributes.filter((a) => a.type === "JSXAttribute");
  const variant = attrs.find((a) => a.name.name === "variant");
  if (!variant || !isErrorVariant(variant)) return null;
  return attrs;
}

export default {
  rules: {
    "no-uncaught-then-finally": {
      meta: { type: "problem", schema: [] },
      create(context) {
        return {
          "UnaryExpression[operator='void']"(node) {
            const seen = new Set();
            let call = node.argument;
            while (call.type === "CallExpression" && call.callee.type === "MemberExpression") {
              const name = call.callee.property.name;
              // A second argument to `.then` handles the rejection, as `.catch` does.
              if (name === "catch" || (name === "then" && call.arguments.length > 1)) return;
              seen.add(name);
              call = call.callee.object;
            }
            if (!seen.has("then") || !seen.has("finally")) return;
            context.report({
              node,
              message:
                "This voided .then().finally() chain has no .catch(): a rejection goes unhandled and nothing tells the user.",
            });
          },
        };
      },
    },
    "no-case-sensitive-shortcut": {
      meta: { type: "problem", schema: [] },
      create(context) {
        return {
          "BinaryExpression[operator='===']"(node) {
            const sides = [node.left, node.right];
            const readsKey = sides.some(
              (n) => n.type === "MemberExpression" && n.property.name === "key"
            );
            const letter = sides.some((n) => n.type === "Literal" && /^[a-z]$/.test(n.value));
            if (!readsKey || !letter) return;
            let condition = node;
            while (condition.parent.type === "LogicalExpression") condition = condition.parent;
            if (!/\b(metaKey|ctrlKey)\b/.test(context.sourceCode.getText(condition))) return;
            context.report({
              node,
              message:
                "Caps Lock upper-cases event.key, so this shortcut stops working. Compare event.key.toLowerCase().",
            });
          },
        };
      },
    },
    "no-tailwind-classes": {
      meta: {
        type: "problem",
        docs: {
          description: "Prohibit Tailwind CSS utility classes in favor of Rialto CSS Modules",
        },
        schema: [],
      },
      create(context) {
        return {
          JSXAttribute(node) {
            if (node.name.name === "className" && node.value && node.value.type === "Literal") {
              if (tailwindPatterns.test(node.value.value)) {
                context.report({
                  node,
                  message:
                    "Tailwind utility classes are prohibited. Use @mattbutlerengineering/rialto components or CSS Modules. See ADR-001.",
                });
              }
            }
          },
        };
      },
    },
    "require-rfc-7807-errors": {
      meta: {
        type: "problem",
        docs: {
          description: "Require RFC 7807 (Problem Details) structure for API error responses",
        },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            // Check for reply.code(4xx/5xx).send(...) or res.status(...).json(...)
            const isErrorStatus = (statusNode) => {
              if (statusNode.type === "Literal" && typeof statusNode.value === "number") {
                return statusNode.value >= 400;
              }
              return false;
            };

            // Simplified detection for this first iteration
            const callee = node.callee;
            if (
              callee.type === "MemberExpression" &&
              (callee.property.name === "send" || callee.property.name === "json")
            ) {
              const parent = callee.object;
              if (
                parent.type === "CallExpression" &&
                (parent.callee.property?.name === "code" ||
                  parent.callee.property?.name === "status")
              ) {
                if (isErrorStatus(parent.arguments[0])) {
                  const payload = node.arguments[0];
                  if (payload && payload.type === "ObjectExpression") {
                    // A spread (`...base`) can't be statically resolved, so
                    // we can't prove any field is actually missing — skip
                    // the check rather than false-positive on it.
                    const hasSpread = payload.properties.some((p) => p.type === "SpreadElement");
                    if (!hasSpread) {
                      const keys = payload.properties.map((p) => p.key?.name ?? p.key?.value);
                      const required = ["type", "title", "status", "detail"];
                      const missing = required.filter((k) => !keys.includes(k));
                      if (missing.length > 0) {
                        context.report({
                          node: payload,
                          message: `Error response is missing RFC 7807 fields: ${missing.join(", ")}`,
                        });
                      }
                    }
                  }
                }
              }
            }
          },
        };
      },
    },
    "require-accessible-field-label": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require Input, Select, and TextArea usages to provide an accessible name via label, aria-label, or aria-labelledby",
        },
        schema: [],
      },
      create(context) {
        const TARGET_COMPONENTS = new Set(["Input", "Select", "TextArea"]);
        const LABEL_ATTRS = new Set(["label", "aria-label", "aria-labelledby"]);

        // `label=""` or `label={" "}` renders no <label>, so it names nothing.
        const isBlankLiteral = (value) => {
          const literal = value?.type === "JSXExpressionContainer" ? value.expression : value;
          return (
            literal?.type === "Literal" &&
            typeof literal.value === "string" &&
            literal.value.trim() === ""
          );
        };

        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier" || !TARGET_COMPONENTS.has(node.name.name)) {
              return;
            }

            // A spread could carry the label prop dynamically — can't prove
            // a violation statically, so skip rather than false-positive.
            const hasSpread = node.attributes.some(
              (attribute) => attribute.type === "JSXSpreadAttribute"
            );
            if (hasSpread) return;

            const hasAccessibleName = node.attributes.some(
              (attribute) =>
                attribute.type === "JSXAttribute" &&
                LABEL_ATTRS.has(attribute.name.name) &&
                !isBlankLiteral(attribute.value)
            );

            if (!hasAccessibleName) {
              context.report({
                node,
                message: `<${node.name.name}> must have a "label", "aria-label", or "aria-labelledby" prop for an accessible name.`,
              });
            }
          },
        };
      },
    },
    "require-required-prop-with-visible-marker": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a `required` prop on an Input/Select/TextArea whose paired <label> shows a hand-rolled required marker (*) — otherwise the visible asterisk promises something the native control never tells assistive tech (a sighted user sees it before typing; a screen-reader user only learns it from the error after submitting)",
        },
        schema: [],
      },
      create(context) {
        const TARGET_COMPONENTS = new Set(["Input", "Select", "TextArea"]);

        const literalAttrValue = (attribute) => {
          if (!attribute || attribute.type !== "JSXAttribute" || !attribute.value) return null;
          return attribute.value.type === "Literal" ? attribute.value.value : null;
        };

        const findAttr = (element, name) =>
          element.attributes.find(
            (attribute) => attribute.type === "JSXAttribute" && attribute.name.name === name
          );

        // A trailing "*" (optionally trailing whitespace) — the hand-rolled
        // marker this rule exists to catch, whether it is the label's whole
        // text ("*"), tacked onto the visible name ("Name *"), or a string
        // literal in a JSX expression ({"*"}).
        const ASTERISK_TAIL = /\*\s*$/;
        const isAsteriskMarkerText = (value) =>
          typeof value === "string" && ASTERISK_TAIL.test(value);

        // An expression inside `{...}` that can render a visible asterisk:
        // a string literal (`{"*"}`), a JSX element or fragment (`{<Text>*</Text>}`),
        // or a conditional/logical branch producing one (`{show && <Text>*</Text>}`,
        // `{isReq ? "*" : null}`, `{override || <Text>*</Text>}`).
        const hasAsteriskInExpression = (node) => {
          if (!node) return false;
          if (node.type === "Literal") return isAsteriskMarkerText(node.value);
          if (node.type === "JSXElement" || node.type === "JSXFragment") {
            return hasVisibleAsteriskMarker(node.children);
          }
          if (node.type === "ConditionalExpression") {
            return (
              hasAsteriskInExpression(node.consequent) || hasAsteriskInExpression(node.alternate)
            );
          }
          if (node.type === "LogicalExpression") {
            // For `cond && <Text>*</Text>`, `left` is the guard; for `||`/`??`,
            // either side may render.
            return (
              hasAsteriskInExpression(node.right) ||
              (node.operator !== "&&" && hasAsteriskInExpression(node.left))
            );
          }
          return false;
        };

        // A descendant carrying that marker text, at any depth: a JSXText
        // node, a JSXExpressionContainer (`{"*"}`, `{show && <Text>*</Text>}`,
        // `{req ? <Text>*</Text> : null}`), or nested inside a wrapper element
        // or fragment (`<Text>*</Text>`).
        const hasVisibleAsteriskMarker = (children) =>
          children.some((child) => {
            if (child.type === "JSXText") return isAsteriskMarkerText(child.value);
            if (child.type === "JSXElement" || child.type === "JSXFragment") {
              return hasVisibleAsteriskMarker(child.children);
            }
            if (child.type === "JSXExpressionContainer") {
              return hasAsteriskInExpression(child.expression);
            }
            return false;
          });

        // Every TARGET_COMPONENTS opening element, keyed by its literal `id`.
        // A <label htmlFor> can appear before or after its control in
        // document order, so matching happens once at Program:exit instead of
        // as each node is visited.
        const controlsById = new Map();
        const markedLabelForIds = [];

        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier" || !TARGET_COMPONENTS.has(node.name.name)) {
              return;
            }
            const id = literalAttrValue(findAttr(node, "id"));
            if (typeof id === "string") controlsById.set(id, node);
          },
          JSXElement(node) {
            const opening = node.openingElement;
            if (opening.name.type !== "JSXIdentifier" || opening.name.name !== "label") return;
            const forId = literalAttrValue(findAttr(opening, "htmlFor"));
            if (typeof forId !== "string") return;
            if (hasVisibleAsteriskMarker(node.children)) markedLabelForIds.push(forId);
          },
          "Program:exit"() {
            for (const forId of markedLabelForIds) {
              const control = controlsById.get(forId);
              if (!control) continue;
              const isSatisfied = control.attributes.some((attribute) => {
                if (attribute.type !== "JSXAttribute") return false;
                // Boolean shorthand (`required`), `required={true}`, or a
                // dynamic expression (`required={isRequired}`) wires up the
                // native attribute; statically falsy values (`required={false}`,
                // `required={null}`, `required={undefined}`) do not.
                if (attribute.name.name === "required") {
                  if (!attribute.value) return true;
                  if (attribute.value.type === "JSXExpressionContainer") {
                    const expr = attribute.value.expression;
                    if (expr.type === "Literal") return Boolean(expr.value);
                    if (expr.type === "Identifier" && expr.name === "undefined") return false;
                    return true;
                  }
                  return true;
                }
                // `aria-required="true"` / `aria-required={true}` already
                // tells assistive tech the field is required, whatever the
                // native `required` attribute says — nothing left to flag.
                if (attribute.name.name === "aria-required") {
                  if (!attribute.value) return true;
                  const value =
                    attribute.value.type === "Literal"
                      ? attribute.value.value
                      : attribute.value.type === "JSXExpressionContainer" &&
                          attribute.value.expression.type === "Literal"
                        ? attribute.value.expression.value
                        : undefined;
                  return value === true || value === "true";
                }
                return false;
              });
              if (isSatisfied) continue;
              context.report({
                node: control,
                message: `<${control.name.name} id="${forId}"> is paired with a label showing a required marker (*) but has no "required" prop — assistive tech never learns the field is required.`,
              });
            }
          },
        };
      },
    },
    "no-literal-ui-strings": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow hardcoded user-visible text in JSX (text, string children, and UI attributes) in localized packages — render it through the locale's messages instead",
        },
        schema: [],
        messages: {
          jsxText:
            "Hardcoded UI text. Render it through the locale's messages (t() in apps, useRialtoLocale() in rialto).",
          attribute:
            'Hardcoded "{{name}}" text. Render it through the locale\'s messages (t() in apps, useRialtoLocale() in rialto).',
        },
      },
      create(context) {
        // Attributes whose value a person reads or hears. Everything else
        // (className, variant, data-*, id, type…) may hold literals.
        const UI_ATTRS = new Set([
          "aria-label",
          "aria-description",
          "aria-placeholder",
          "aria-roledescription",
          "aria-valuetext",
          "title",
          "placeholder",
          "alt",
          "label",
          "description",
          "heading",
          "message",
          "loadingText",
          "emptyText",
          "confirmLabel",
          "cancelLabel",
        ]);
        // Any letter in any script — punctuation, digits and whitespace carry no language.
        const HAS_LETTER = /\p{L}/u;
        // A phone number has no letters but is still user-visible content, not
        // formatting (#11754, #11832 each hardcoded one of these past this rule).
        const HAS_PHONE_SHAPE = /\(\d{3}\)[\s-]?\d{3}[\s.-]?\d{4}|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/;
        const isUserVisible = (value) => HAS_LETTER.test(value) || HAS_PHONE_SHAPE.test(value);

        const isTextual = (node) => {
          if (!node) return false;
          if (node.type === "Literal")
            return typeof node.value === "string" && isUserVisible(node.value);
          if (node.type === "TemplateLiteral") {
            return node.quasis.some((q) => isUserVisible(q.value.cooked ?? q.value.raw));
          }
          // A literal that reaches the output through a branch is still a
          // literal: `a ? "Open" : "Closed"`, `a && "Saved"`, `b ?? "Untitled"`.
          // The left operand of a logical expression is the condition (or a
          // value that is not a literal in practice), so only the right one is
          // inspected. Syntactic only: a literal held in a variable, object
          // property or return value is out of this rule's sight.
          if (node.type === "ConditionalExpression") {
            return isTextual(node.consequent) || isTextual(node.alternate);
          }
          if (node.type === "LogicalExpression") return isTextual(node.right);
          return false;
        };

        return {
          JSXText(node) {
            if (HAS_LETTER.test(node.value)) context.report({ node, messageId: "jsxText" });
          },
          JSXExpressionContainer(node) {
            if (node.parent.type === "JSXAttribute") return;
            if (isTextual(node.expression)) context.report({ node, messageId: "jsxText" });
          },
          JSXAttribute(node) {
            if (node.name.type !== "JSXIdentifier" || !UI_ATTRS.has(node.name.name)) return;
            const value =
              node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value;
            if (isTextual(value)) {
              context.report({ node, messageId: "attribute", data: { name: node.name.name } });
            }
          },
        };
      },
    },
    "prefer-rialto-components": {
      meta: {
        type: "suggestion",
        docs: {
          description:
            "Encourage use of @mattbutlerengineering/rialto components over native HTML elements",
        },
        fixable: "code",
        schema: [],
      },
      create(context) {
        // Skip Rialto package itself to avoid circularity
        if (context.filename.includes("packages/rialto")) {
          return {};
        }

        const MAPPING = {
          button: "Button",
          input: "Input",
          textarea: "TextArea",
          table: "Table",
          select: "Select",
          h1: "Heading",
          h2: "Heading",
          h3: "Heading",
          h4: "Heading",
          h5: "Heading",
          h6: "Heading",
          span: "Text",
          p: "Text",
        };

        // A native element is only safely auto-fixable when its Rialto
        // replacement is ALREADY imported from @mattbutlerengineering/rialto in
        // this file. Renaming JSX without the import corrupts the file
        // (TS2304 + runtime ReferenceError). lint-staged runs `eslint --fix` in
        // pre-commit, so an unsound fix silently breaks committed code.
        const rialtoImportedNames = new Set();
        for (const statement of context.sourceCode.ast.body) {
          if (
            statement.type === "ImportDeclaration" &&
            statement.source.value === "@mattbutlerengineering/rialto"
          ) {
            for (const specifier of statement.specifiers) {
              if (specifier.local && specifier.local.type === "Identifier") {
                rialtoImportedNames.add(specifier.local.name);
              }
            }
          }
        }

        // Same guard for BOTH the opening and closing tag so tags never diverge
        // into a mismatched `<button>...</Button>` parse error.
        const canAutoFix = (node, rialtoName) =>
          node.name.type === "JSXIdentifier" && rialtoImportedNames.has(rialtoName);

        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier") return;
            const name = node.name.name;
            const rialtoName = MAPPING[name];

            if (rialtoName) {
              context.report({
                node,
                message: `<${name}> is prohibited. Use <${rialtoName}> from @mattbutlerengineering/rialto instead.`,
                ...(canAutoFix(node, rialtoName)
                  ? {
                      fix(fixer) {
                        // Closing tag fix is handled by the JSXClosingElement visitor.
                        return fixer.replaceText(node.name, rialtoName);
                      },
                    }
                  : {}),
              });
            }
          },
          JSXClosingElement(node) {
            if (node.name.type !== "JSXIdentifier") return;
            const name = node.name.name;
            const rialtoName = MAPPING[name];

            if (rialtoName) {
              context.report({
                node,
                message: `</${name}> is prohibited. Use </${rialtoName}> from @mattbutlerengineering/rialto instead.`,
                ...(canAutoFix(node, rialtoName)
                  ? {
                      fix(fixer) {
                        return fixer.replaceText(node.name, rialtoName);
                      },
                    }
                  : {}),
              });
            }
          },
        };
      },
    },
    "require-error-alert-title": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a title on an error-variant rialto Alert (the Alert guidance: a title states the situation in six words or fewer)",
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            const attrs = errorAlertAttrs(node);
            if (!attrs) return;
            const hasTitle = attrs.some((a) => a.name.name === "title");
            if (!hasTitle) {
              context.report({
                node,
                message:
                  "An error Alert needs a title (states the situation in six words or fewer); the body text alone is thin. See packages/rialto/docs/components/Alert.md.",
              });
            }
          },
        };
      },
    },
    "no-unvalidated-request-input": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Flag a request.body / request.query value that never reaches a schema parse call and is not covered by an inline Fastify route schema (ADR-068 addendum)",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode;
        // `request.body` needs a `body` Fastify schema key; `request.query`
        // needs `querystring` (Fastify's own schema property name for it).
        const SCHEMA_KEY_FOR_PROPERTY = { body: "body", query: "querystring" };
        const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
        const PARSE_METHODS = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync"]);
        // `.parse` on these receivers is not a schema parse: it decodes, it
        // does not validate. A schema's own name is unknowable statically, so
        // the receivers known NOT to be schemas are listed instead.
        const NON_SCHEMA_RECEIVERS = new Set([
          "JSON",
          "Date",
          "Number",
          "URL",
          "path",
          "url",
          "qs",
          "querystring",
          "yaml",
          "YAML",
          "Papa",
        ]);
        const WRAPPER_TYPES = new Set([
          "TSAsExpression",
          "TSSatisfiesExpression",
          "TSNonNullExpression",
          "ParenthesizedExpression",
        ]);
        const FUNCTION_TYPES = new Set([
          "FunctionDeclaration",
          "FunctionExpression",
          "ArrowFunctionExpression",
        ]);

        const isRequestName = (name) => name === "request" || name === "req";

        const enclosingFunction = (node) => {
          for (let n = node.parent; n; n = n.parent) {
            if (FUNCTION_TYPES.has(n.type)) return n;
          }
          return null;
        };

        // An object/string property key's name, written either as an
        // identifier (`schema`) or a quoted string (`"schema"`).
        const keyName = (key) => {
          if (key.type === "Identifier") return key.name;
          if (key.type === "Literal" && typeof key.value === "string") return key.value;
          return null;
        };

        // The outermost cast/non-null/paren wrapper around `node`, so
        // `request as any`, `request.body as Foo`, `request.body!` and
        // `(request.body)` all behave like the bare expression.
        const outerWrapped = (node) => {
          let current = node;
          while (
            current.parent &&
            WRAPPER_TYPES.has(current.parent.type) &&
            current.parent.expression === current
          ) {
            current = current.parent;
          }
          return current;
        };

        // Scope resolution: the variable `name` refers to at `fromNode`.
        const findVariable = (name, fromNode) => {
          for (let scope = sourceCode.getScope(fromNode); scope; scope = scope.upper) {
            const variable = scope.set.get(name);
            if (variable) return variable;
          }
          return null;
        };

        const isSchemaParseCall = (node) =>
          node.type === "CallExpression" &&
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.type === "Identifier" &&
          PARSE_METHODS.has(node.callee.property.name) &&
          !(
            node.callee.object.type === "Identifier" &&
            NON_SCHEMA_RECEIVERS.has(node.callee.object.name)
          );

        // Does the value produced by `expr` flow into the first argument of a
        // schema parse call: directly (through casts), inside an object/array
        // literal via spread, or through a `const x = <expr>` alias whose
        // variable is itself read by such a parse?
        const reachesParse = (expr, seen) => {
          const node = outerWrapped(expr);
          const parent = node.parent;
          if (!parent) return false;
          if (parent.type === "CallExpression") {
            return parent.arguments[0] === node && isSchemaParseCall(parent);
          }
          // The value passes through unchanged: `await x`, `a?.b` chains,
          // `x ?? y` / `x || y` / `x && y` operands, and ternary branches
          // (never the test).
          if (
            parent.type === "AwaitExpression" ||
            parent.type === "ChainExpression" ||
            parent.type === "LogicalExpression" ||
            (parent.type === "ConditionalExpression" && parent.test !== node)
          ) {
            return reachesParse(parent, seen);
          }
          if (parent.type === "SpreadElement") {
            const container = parent.parent;
            const isLiteral =
              container &&
              (container.type === "ObjectExpression" || container.type === "ArrayExpression");
            return isLiteral ? reachesParse(container, seen) : false;
          }
          if (
            parent.type === "VariableDeclarator" &&
            parent.init === node &&
            parent.id.type === "Identifier"
          ) {
            return bindingReachesParse(parent.id, seen);
          }
          return false;
        };

        // Does any read of the variable bound at `bindingId` reach a parse?
        function bindingReachesParse(bindingId, seen) {
          const variable = findVariable(bindingId.name, bindingId);
          if (!variable || seen.has(variable)) return false;
          seen.add(variable);
          return variable.references.some(
            (ref) => !ref.isWrite() && reachesParse(ref.identifier, seen)
          );
        }

        // The `request.<property>` reads one reference to `request` produces:
        // `request.body` / `(request as any).body` (a member read), and
        // `const { body } = request` (a destructure, bound to a local).
        const readsAt = (identifier) => {
          const outer = outerWrapped(identifier);
          const parent = outer.parent;
          if (!parent) return [];
          if (
            parent.type === "MemberExpression" &&
            parent.object === outer &&
            !parent.computed &&
            parent.property.type === "Identifier"
          ) {
            return [{ property: parent.property.name, reportNode: parent, expr: parent }];
          }
          if (
            parent.type === "VariableDeclarator" &&
            parent.init === outer &&
            parent.id.type === "ObjectPattern"
          ) {
            return parent.id.properties.flatMap((prop) => {
              if (prop.type !== "Property" || prop.computed) return [];
              const property = keyName(prop.key);
              if (!property) return [];
              const target = prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
              const binding = target.type === "Identifier" ? target : null;
              return [{ property, reportNode: prop, binding }];
            });
          }
          return [];
        };

        const readReachesParse = (read) =>
          read.binding
            ? bindingReachesParse(read.binding, new Set())
            : read.expr
              ? reachesParse(read.expr, new Set())
              : false;

        // The function that owns the `request` variable: the registered
        // handler, or a helper taking `request` as a parameter.
        const owningFunction = (variable, identifier) => {
          const def = variable?.defs[0];
          if (def?.type === "Parameter" && FUNCTION_TYPES.has(def.node.type)) return def.node;
          return enclosingFunction(identifier);
        };

        const isRouteRegistrationCall = (call) =>
          call.type === "CallExpression" &&
          call.callee.type === "MemberExpression" &&
          !call.callee.computed &&
          ROUTE_METHODS.has(call.callee.property.name);

        // The variable a named handler is bound to, by scope (not by name
        // lookup across the file), so a same-named import or a handler of the
        // same name in another scope is a different variable.
        const handlerVariable = (fn) => {
          if (fn.type === "FunctionDeclaration" && fn.id) {
            return sourceCode.getDeclaredVariables(fn).find((v) => v.defs[0]?.node === fn) ?? null;
          }
          const decl = fn.parent;
          if (
            decl?.type === "VariableDeclarator" &&
            decl.init === fn &&
            decl.id.type === "Identifier"
          ) {
            return (
              sourceCode.getDeclaredVariables(decl).find((v) => v.name === decl.id.name) ?? null
            );
          }
          return null;
        };

        // EVERY route-registration call registering `fn` as its handler: a
        // literal argument (exactly one call), or the handler variable passed
        // by reference in one or more calls. Every registration matters, so a
        // sibling registration with no schema is never hidden.
        const findHandlerRouteCalls = (fn) => {
          if (fn.parent && isRouteRegistrationCall(fn.parent) && fn.parent.arguments.includes(fn)) {
            return [fn.parent];
          }
          const variable = handlerVariable(fn);
          if (!variable) return [];
          return variable.references
            .map((ref) => ref.identifier)
            .filter(
              (id) =>
                id.parent && isRouteRegistrationCall(id.parent) && id.parent.arguments.includes(id)
            )
            .map((id) => id.parent);
        };

        // Does one route-registration `call` carry a Fastify schema object
        // literal as a sibling argument to the handler (ADR-068's
        // `routeOptions.schema`), with `schemaKey` present?
        const callHasSchemaKey = (call, schemaKey) =>
          call.arguments.some((arg) => {
            if (arg.type !== "ObjectExpression") return false;
            const schemaProp = arg.properties.find(
              (p) => p.type === "Property" && !p.computed && keyName(p.key) === "schema"
            );
            if (!schemaProp || schemaProp.value.type !== "ObjectExpression") return false;
            return schemaProp.value.properties.some(
              (p) => p.type === "Property" && !p.computed && keyName(p.key) === schemaKey
            );
          });

        // Covered by an inline schema only when EVERY registration of `fn` has
        // `schemaKey`.
        const hasInlineSchemaKey = (fn, schemaKey) => {
          if (!fn) return false;
          const calls = findHandlerRouteCalls(fn);
          return calls.length > 0 && calls.every((call) => callHasSchemaKey(call, schemaKey));
        };

        // True when some read of the same property off the same `request`
        // variable reaches a schema parse. Reads in nested closures share the
        // variable, so they are covered; a different `request` (another route
        // in the same plugin) is a different variable and is not.
        const propertyIsParsed = (variable, read) => {
          if (!variable) return readReachesParse(read);
          return variable.references.some((ref) =>
            readsAt(ref.identifier).some((r) => r.property === read.property && readReachesParse(r))
          );
        };

        return {
          Identifier(node) {
            if (!isRequestName(node.name)) return;
            const variable = findVariable(node.name, node);
            if (variable && !variable.references.some((ref) => ref.identifier === node)) return;
            const fn = owningFunction(variable, node);
            if (!fn) return;

            for (const read of readsAt(node)) {
              const schemaKey = SCHEMA_KEY_FOR_PROPERTY[read.property];
              if (!schemaKey) continue;
              if (hasInlineSchemaKey(fn, schemaKey) || propertyIsParsed(variable, read)) continue;
              context.report({
                node: read.reportNode,
                message: `request.${read.property} is read with no Fastify schema or Zod parse step in this handler. Validate it before use (ADR-068).`,
              });
            }
          },
        };
      },
    },
    "scroll-to-anchor-moves-focus": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a .focus() call alongside scrollIntoView() on an element looked up by id, so a keyboard or screen-reader user landing on a named section tabs on from there instead of from wherever focus already was (#12313, #12327)",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode();
        // Matches document.getElementById(...) and querySelector[All](...) calls
        // whose argument selects by id (`#x` or `[id=...]`), with or without a
        // generic type argument (querySelector<HTMLElement>(...)). Scoped to
        // id-lookup specifically: a widget scrolling an already-tracked active
        // item into view (a ref, a Map lookup, an array index) is a different,
        // already-focus-managed pattern this rule does not describe.
        const ANCHOR_LOOKUP = /querySelector(All)?(<[^>]*>)?\(\s*[`'"](#|\[id=)|getElementById\(/;

        const enclosingFunction = (node) => {
          let current = node.parent;
          while (current) {
            if (
              current.type === "FunctionDeclaration" ||
              current.type === "FunctionExpression" ||
              current.type === "ArrowFunctionExpression"
            ) {
              return current;
            }
            current = current.parent;
          }
          return null;
        };

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (callee.type !== "MemberExpression" || callee.property.name !== "scrollIntoView") {
              return;
            }
            if (!ANCHOR_LOOKUP.test(sourceCode.getText(callee.object))) return;

            const fn = enclosingFunction(node);
            if (!fn) return;
            if (/\.focus\(/.test(sourceCode.getText(fn))) return;

            context.report({
              node,
              message:
                "scrollIntoView() on an element selected by id moves the viewport but not focus. Call .focus({ preventScroll: true }) on the same target so keyboard and screen-reader users land there too.",
            });
          },
        };
      },
    },
    "no-bare-error-alert": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Forbid a bare error-variant rialto Alert; use ErrorRetryBanner so a failed read offers Retry (ADR-057: one pattern per surface state)",
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (!errorAlertAttrs(node)) return;
            context.report({
              node,
              message:
                "Use ErrorRetryBanner, not a bare error Alert, so a failed read offers Retry (ADR-057).",
            });
          },
        };
      },
    },
    "require-unicode-normalize-before-ascii-strip": {
      meta: {
        type: "problem",
        docs: {
          description:
            "A .replace() against an ASCII-only negated character class (e.g. [^a-z0-9]) must be preceded by .normalize() in the same chain, or accented letters vanish instead of transliterating",
        },
        schema: [],
      },
      create(context) {
        function chainHasNormalize(node) {
          let current = node;
          while (current) {
            if (
              current.type === "CallExpression" &&
              current.callee.type === "MemberExpression" &&
              current.callee.property.type === "Identifier" &&
              current.callee.property.name === "normalize"
            ) {
              return true;
            }
            if (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
              current = current.callee.object;
            } else if (current.type === "MemberExpression") {
              current = current.object;
            } else {
              current = null;
            }
          }
          return false;
        }

        return {
          CallExpression(node) {
            if (
              node.callee.type !== "MemberExpression" ||
              node.callee.property.type !== "Identifier" ||
              node.callee.property.name !== "replace" ||
              node.arguments[0]?.type !== "Literal" ||
              !node.arguments[0].regex
            ) {
              return;
            }
            const pattern = node.arguments[0].regex.pattern;
            if (!pattern.startsWith("[^") || !/a-z.{0,3}0-9/i.test(pattern)) return;
            if (chainHasNormalize(node.callee.object)) return;
            context.report({
              node,
              message:
                'This strips everything outside an ASCII character class, which silently deletes accented letters. Call .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "") earlier in the chain so they transliterate instead.',
            });
          },
        };
      },
    },
    "no-static-aria-selected": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow a literal true/false on aria-selected — it must track which option is actually selected",
        },
        schema: [],
      },
      create(context) {
        // A static "false" is the established way to mark a non-choosable
        // placeholder row (a loading/empty/"more" <li role="option">,
        // see GuestLookup.tsx, rialto's Autocomplete/Combobox/Listbox): that
        // row is also aria-disabled, so it is exempt. Anything else statically
        // declaring aria-selected can never reflect which option a user picked.
        const isStaticBoolean = (value) => {
          // A bare `aria-selected` (no value) is JSX shorthand for `aria-selected={true}`.
          if (!value) return true;
          if (value.type === "Literal") return typeof value.value === "boolean";
          if (value.type === "JSXExpressionContainer") {
            return (
              value.expression.type === "Literal" && typeof value.expression.value === "boolean"
            );
          }
          return false;
        };

        return {
          JSXAttribute(node) {
            if (node.name.name !== "aria-selected" || !isStaticBoolean(node.value)) return;
            const element = node.parent;
            const hasAriaDisabled = element.attributes.some(
              (attribute) =>
                attribute.type === "JSXAttribute" && attribute.name.name === "aria-disabled"
            );
            if (hasAriaDisabled) return;
            context.report({
              node,
              message:
                "aria-selected is a literal true/false, so it can never reflect which option is selected. Derive it from the selected item's state, or add aria-disabled if this option can never be chosen.",
            });
          },
        };
      },
    },
    "no-early-return-before-open-prop": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow a component that takes an `open` prop from returning null based on a " +
            "different, nullable prop instead. A parent commonly nulls its data prop the " +
            "same instant it flips `open` to false (RecoveryCaseDrawer.tsx): that early " +
            "return unmounts the whole subtree — any rialto Drawer/Dialog inside it included " +
            "— in the same commit, before its AnimatePresence exit transition ever runs. Keep " +
            "rendering the last non-null value instead (see RecoveryCaseDrawer.tsx) and let " +
            "`open` alone control visibility, the way useReturnFocus.ts's own docs describe.",
        },
        schema: [],
      },
      create(context) {
        const propNames = (pattern) => {
          if (pattern.type !== "ObjectPattern") return null;
          const names = [];
          for (const prop of pattern.properties) {
            if (prop.type !== "Property" || prop.computed || prop.key.type !== "Identifier") {
              continue;
            }
            names.push(prop.key.name);
          }
          return names;
        };

        const isReturnNull = (stmt) =>
          stmt?.type === "ReturnStatement" &&
          stmt.argument?.type === "Literal" &&
          stmt.argument.value === null;

        const checkComponent = (fn) => {
          if (fn.params.length !== 1) return;
          const names = propNames(fn.params[0]);
          if (!names || !names.includes("open")) return;
          if (fn.body.type !== "BlockStatement") return;

          for (const stmt of fn.body.body) {
            if (stmt.type !== "IfStatement") continue;
            const test = stmt.test;
            if (test.type !== "UnaryExpression" || test.operator !== "!") continue;
            if (test.argument.type !== "Identifier") continue;
            const guarded = test.argument.name;
            if (guarded === "open" || !names.includes(guarded)) continue;

            const consequent =
              stmt.consequent.type === "BlockStatement" ? stmt.consequent.body[0] : stmt.consequent;
            if (!isReturnNull(consequent)) continue;

            context.report({
              node: stmt,
              message:
                `This component takes an "open" prop but returns null based on "${guarded}" ` +
                `instead. If a parent nulls "${guarded}" in the same update that sets open to ` +
                "false, this subtree (any Drawer/Dialog inside it included) unmounts before " +
                "its exit animation can run. Keep rendering the last non-null value while it " +
                "closes instead.",
            });
          }
        };

        return {
          FunctionDeclaration: checkComponent,
          FunctionExpression: checkComponent,
          ArrowFunctionExpression: checkComponent,
        };
      },
    },
    "no-nameless-role-filter": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow getByRole(<role>, { name }) for an ARIA role whose accessible name is " +
            "prohibited (WAI-ARIA 1.2 §5.2.8.6) — the name filter can never match real " +
            "content, so the locator silently finds nothing (#12725/#12774)",
        },
        schema: [],
      },
      create(context) {
        // The exact "Name prohibited" role list from WAI-ARIA 1.2 §5.2.8.6 (author-
        // and content-based naming are both disallowed for these, so a `name`
        // option on getByRole never matches, whatever the element's text content
        // is), plus "none" as "presentation"'s documented legacy synonym (§5.3.3).
        // "time" and "definition" are deliberately NOT here: §5.2.8.4 lists both
        // as author-nameable, so a `name` filter on them is legitimate.
        const NAMELESS_ROLES = new Set([
          "caption",
          "code",
          "deletion",
          "emphasis",
          "generic",
          "insertion",
          "none",
          "paragraph",
          "presentation",
          "strong",
          "subscript",
          "superscript",
        ]);

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== "MemberExpression" ||
              callee.computed ||
              callee.property.name !== "getByRole"
            ) {
              return;
            }
            const [roleArg, optionsArg] = node.arguments;
            if (roleArg?.type !== "Literal" || !NAMELESS_ROLES.has(roleArg.value)) return;
            if (optionsArg?.type !== "ObjectExpression") return;
            const hasNameOption = optionsArg.properties.some(
              (p) => p.type === "Property" && !p.computed && p.key.name === "name"
            );
            if (!hasNameOption) return;
            context.report({
              node,
              message: `getByRole("${roleArg.value}", { name }) can never match: the "${roleArg.value}" role's accessible name is prohibited by WAI-ARIA 1.2, so this filters on a name that is always empty. Use .filter({ hasText }) instead.`,
            });
          },
        };
      },
    },
    "no-raw-calendar-date": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow printing a `.date` field (`YYYY-MM-DD` on API records) straight into " +
            "JSX: it skips the venue's date formatting (the guest drawer's recent reservations).",
        },
        schema: [],
      },
      create(context) {
        return {
          "JSXExpressionContainer > MemberExpression[property.name='date']"(node) {
            const parent = node.parent.parent;
            // As a prop value (`date={r.date}`) the receiver formats it.
            if (parent.type !== "JSXElement" && parent.type !== "JSXFragment") return;
            context.report({
              node,
              message: "Format a calendar date with useVenueFormat().formatCalendarDate().",
            });
          },
        };
      },
    },
    "no-member-list-owner-derivation": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow deriving owner permission from a venue team member list via " +
            ".some/.find(m => m.isViewer && m.isOwner) — a platform admin has no " +
            "membership row at the venue, so this always reads false for them even " +
            "though the API's `viewerCanChangeOwners` field already covers owner-or-admin " +
            "(the TonightNoteCard bug). Read `viewerCanChangeOwners` off the team response instead.",
        },
        schema: [],
      },
      create(context) {
        function isMemberFieldAccess(expr, paramName, fieldName) {
          return (
            expr?.type === "MemberExpression" &&
            !expr.computed &&
            expr.property.type === "Identifier" &&
            expr.property.name === fieldName &&
            expr.object.type === "Identifier" &&
            expr.object.name === paramName
          );
        }

        function checksIsViewerAndIsOwner(predicate, paramName) {
          if (predicate?.type !== "LogicalExpression" || predicate.operator !== "&&") {
            return false;
          }
          const sides = [predicate.left, predicate.right];
          return (
            sides.some((s) => isMemberFieldAccess(s, paramName, "isViewer")) &&
            sides.some((s) => isMemberFieldAccess(s, paramName, "isOwner"))
          );
        }

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== "MemberExpression" ||
              callee.computed ||
              (callee.property.name !== "some" && callee.property.name !== "find")
            ) {
              return;
            }
            const [fn] = node.arguments;
            if (
              !fn ||
              (fn.type !== "ArrowFunctionExpression" && fn.type !== "FunctionExpression") ||
              fn.params.length !== 1 ||
              fn.params[0].type !== "Identifier"
            ) {
              return;
            }
            const paramName = fn.params[0].name;
            const predicate =
              fn.body.type === "BlockStatement"
                ? fn.body.body.find((s) => s.type === "ReturnStatement")?.argument
                : fn.body;
            if (!checksIsViewerAndIsOwner(predicate, paramName)) return;
            context.report({
              node,
              message: `.${callee.property.name}(${paramName} => ${paramName}.isViewer && ${paramName}.isOwner) reads false for a platform admin, who has no membership row at this venue. Use the team response's \`viewerCanChangeOwners\` field instead.`,
            });
          },
        };
      },
    },
    "require-exit-code-in-main-catch": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a top-level main().catch(handler) to call process.exit() or set " +
            "process.exitCode somewhere in the handler, so a thrown error still exits " +
            "non-zero instead of defaulting to 0 (#14020)",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode();

        // A named reference (`main().catch(onFail)`) is resolved to its
        // declaration and that function's body is checked instead of the bare
        // identifier text. An unresolvable reference is skipped rather than
        // false-positived.
        const handlesExitCode = (node) => {
          if (node.type === "Identifier") {
            for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
              const variable = scope.set.get(node.name);
              if (!variable) continue;
              const def = variable.defs[0];
              return def ? /process\.exit(Code)?\b/.test(sourceCode.getText(def.node)) : true;
            }
            return true;
          }
          return /process\.exit(Code)?\b/.test(sourceCode.getText(node));
        };

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== "MemberExpression" ||
              callee.computed ||
              callee.property.type !== "Identifier" ||
              callee.property.name !== "catch"
            ) {
              return;
            }
            const target = callee.object;
            if (
              target.type !== "CallExpression" ||
              target.callee.type !== "Identifier" ||
              target.callee.name !== "main"
            ) {
              return;
            }
            const handler = node.arguments[0];
            if (!handler || handlesExitCode(handler)) return;
            context.report({
              node,
              message:
                "main().catch(handler) must call process.exit() or set process.exitCode " +
                "in the handler — a thrown error otherwise still exits 0 (#14020).",
            });
          },
        };
      },
    },
    "require-submit-pending-guard": {
      meta: {
        type: "problem",
        docs: {
          description:
            "A form whose onSubmit chains .then()/.finally() (an async mutation) must disable its submit Button while that mutation is pending, or a fast double-click/double-Enter fires it twice before the first response lands",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode();

        function enclosingForm(node) {
          let current = node.parent;
          while (current) {
            if (
              current.type === "JSXElement" &&
              current.openingElement.name.type === "JSXIdentifier" &&
              current.openingElement.name.name === "form"
            ) {
              return current;
            }
            current = current.parent;
          }
          return null;
        }

        function literalTypeValue(attr) {
          const value = attr.value;
          if (value?.type === "Literal") return value.value;
          if (value?.type === "JSXExpressionContainer" && value.expression.type === "Literal") {
            return value.expression.value;
          }
          return null;
        }

        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier") return;
            if (node.name.name !== "Button" && node.name.name !== "button") return;

            const attrs = node.attributes.filter((a) => a.type === "JSXAttribute");
            // A spread could carry `type`/`disabled` dynamically — can't prove a
            // violation statically, so skip rather than false-positive.
            if (node.attributes.some((a) => a.type === "JSXSpreadAttribute")) return;

            const typeAttr = attrs.find((a) => a.name.name === "type");
            if (!typeAttr || literalTypeValue(typeAttr) !== "submit") return;
            const disabledAttr = attrs.find((a) => a.name.name === "disabled");
            if (disabledAttr && literalTypeValue(disabledAttr) !== false) return;

            const form = enclosingForm(node);
            if (!form) return;
            const onSubmitAttr = form.openingElement.attributes.find(
              (a) => a.type === "JSXAttribute" && a.name.name === "onSubmit"
            );
            if (!onSubmitAttr || onSubmitAttr.value?.type !== "JSXExpressionContainer") return;
            const submitHandler = onSubmitAttr.value.expression;
            if (
              submitHandler.type !== "ArrowFunctionExpression" &&
              submitHandler.type !== "FunctionExpression"
            ) {
              return;
            }
            // Simplified detection, matching the rest of this file: a handler that
            // chains .then()/.finally() is driving an async mutation, which is the
            // shape every reentrancy guard in this codebase (a `*Ref` + disabled
            // submit button) exists to protect.
            if (!/\.(then|finally)\(/.test(sourceCode.getText(submitHandler))) return;

            context.report({
              node,
              message:
                'A submit Button in a form whose onSubmit chains .then()/.finally() needs a "disabled" prop tied to the pending mutation, or a fast double-click/double-Enter fires the mutation twice.',
            });
          },
        };
      },
    },
    "no-fixed-sleep-in-integration-test": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow a setTimeout()/sleep()/delay()/wait() call with a literal delay of 100ms or more in an *.integration.test.ts file",
        },
        schema: [],
        messages: {
          fixedSleep:
            "Blind {{ms}}ms sleep in an integration test. These tests wait on a real async operation of unknown duration (a lock queue, a worker, a webhook), so a fixed sleep either wastes the gap or flakes under load. Poll for the condition instead, e.g. untilBlocked() in venue-share-lock.integration.test.ts (#14121).",
        },
      },
      create(context) {
        if (!context.filename.endsWith(".integration.test.ts")) return {};
        // `setTimeout(callback, ms)` carries the delay second; a local
        // `sleep(ms)`/`delay(ms)`/`wait(ms)` test helper — the shape the
        // original #14121 defect used, wrapping `setTimeout` to hide the
        // literal one call away — carries it first and only.
        const DELAY_ARG_INDEX = { setTimeout: 1, sleep: 0, delay: 0, wait: 0 };
        return {
          CallExpression(node) {
            if (node.callee.type !== "Identifier") return;
            const argIndex = DELAY_ARG_INDEX[node.callee.name];
            if (argIndex === undefined) return;
            const delayArg = node.arguments[argIndex];
            if (!delayArg || delayArg.type !== "Literal" || typeof delayArg.value !== "number") {
              return;
            }
            if (delayArg.value < 100) return;
            context.report({ node, messageId: "fixedSleep", data: { ms: String(delayArg.value) } });
          },
        };
      },
    },
    "require-selection-aware-paste-splice": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a clipboard paste handler that preventDefaults and splits the pasted text into a list to also read the input's current selection, so pasting over a selection or at a mid-draft caret splices at that point instead of silently appending to the end (TagsInput, #14532).",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode();

        const enclosingFunction = (node) => {
          let current = node.parent;
          while (current) {
            if (
              current.type === "FunctionDeclaration" ||
              current.type === "FunctionExpression" ||
              current.type === "ArrowFunctionExpression"
            ) {
              return current;
            }
            current = current.parent;
          }
          return null;
        };

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (callee.type !== "MemberExpression" || callee.property.name !== "preventDefault") {
              return;
            }
            const fn = enclosingFunction(node);
            if (!fn) return;
            const text = sourceCode.getText(fn);
            // Scope to a clipboard paste handler that builds a new value by splitting the
            // pasted text into a list (the TagsInput shape). A handler with no .split( at
            // all (PinInput: fills fixed per-character slots by index) is a different data
            // model with no caret/selection to preserve, so it is not in scope.
            if (!/\.clipboardData\b/.test(text)) return;
            if (!/\.split\(/.test(text)) return;
            if (/selectionStart|selectionEnd|setSelectionRange/.test(text)) return;

            context.report({
              node,
              message:
                "This paste handler reads clipboardData and splits it into a list, but never reads selectionStart/selectionEnd. Pasting over a selection, or at a caret mid-draft, will append to the end instead of splicing at the caret — read e.currentTarget.selectionStart/selectionEnd before building the new value (TagsInput.tsx).",
            });
          },
        };
      },
    },
    "no-aria-key-as-visible-label": {
      meta: {
        type: "problem",
        docs: {
          description:
            'Disallow passing a translation key whose name ends in "Aria" — this codebase\'s ' +
            "convention for a per-item accessible-name string (dragAria, showAria, moveUpAria, " +
            "deleteItemAria, ...) — to any JSX attribute other than aria-label/aria-labelledby/" +
            "aria-description/aria-placeholder/aria-roledescription/aria-valuetext. Passed to a " +
            'visible-text prop like "label" instead, it renders a full sentence ("Grilled Salmon ' +
            'sold out") as on-screen UI copy next to content that already says the same thing ' +
            "(MenuItemRow.tsx's sold-out Toggle).",
        },
        schema: [],
      },
      create(context) {
        const ARIA_ATTRS = new Set([
          "aria-label",
          "aria-labelledby",
          "aria-description",
          "aria-placeholder",
          "aria-roledescription",
          "aria-valuetext",
        ]);

        const ariaKeyCallKey = (node) => {
          if (node?.type !== "CallExpression") return null;
          if (node.callee.type !== "Identifier" || node.callee.name !== "t") return null;
          const keyArg = node.arguments[0];
          if (keyArg?.type !== "Literal" || typeof keyArg.value !== "string") return null;
          return keyArg.value.endsWith("Aria") ? keyArg.value : null;
        };

        return {
          JSXAttribute(node) {
            if (node.name.type !== "JSXIdentifier" || ARIA_ATTRS.has(node.name.name)) return;
            const value =
              node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;
            const key = ariaKeyCallKey(value);
            if (!key) return;
            context.report({
              node,
              message:
                `"${node.name.name}" is set to t("${key}"), a translation key ending in ` +
                '"Aria" — this codebase\'s convention for a per-item accessible name. That ' +
                `belongs on "aria-label" (or aria-labelledby/aria-description/...), not the ` +
                `visible "${node.name.name}" prop. Pass the short visible string to ` +
                `"${node.name.name}" and move this key to aria-label.`,
            });
          },
        };
      },
    },
    "no-unguarded-use-query": {
      meta: {
        type: "problem",
        docs: {
          description:
            "A file that calls TanStack's useQuery directly must also use readError (create-query-hook.ts): offline, TanStack pauses the read instead of failing it (no error, no data), and code that trusts bare isLoading/data alone draws that as an empty result instead of an offline notice (#14688)",
        },
        schema: [],
      },
      // readError's own defining file (create-query-hook.ts) satisfies this by
      // declaration, not import, so it must be excluded by the consumer's `ignores`
      // (this rule reports on it otherwise).
      create(context) {
        let useQueryImport = null;
        let hasReadError = false;

        return {
          ImportDeclaration(node) {
            if (node.source.value !== "@tanstack/react-query") return;
            const spec = node.specifiers.find(
              (s) => s.type === "ImportSpecifier" && s.imported.name === "useQuery"
            );
            if (spec) useQueryImport = spec;
          },
          ImportSpecifier(node) {
            if (node.imported.name === "readError") hasReadError = true;
          },
          "Program:exit"() {
            if (!useQueryImport || hasReadError) return;
            context.report({
              node: useQueryImport,
              message:
                "useQuery is called here with no readError (create-query-hook.ts) in this file. Offline, TanStack pauses the read instead of failing it (no error, no data) — a bare isLoading/data check draws that as empty instead of offline. Use createQueryHook, or wrap this query's result in readError.",
            });
          },
        };
      },
    },
    "no-unguarded-cancelled-filter": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Picking the CANCELLED reservations out of a list that still holds the tables a " +
            "released Big Table hold left behind (EVENT_HOLD_RELEASE_REASONS) treats rows nobody " +
            "ever booked as guest cancellations, inflating every cancellation figure a venue " +
            "reads (#15647 on the dashboard, the same bug on the Reservations page KPI row and " +
            "status menu). Drop the released holds from the list first, or read the booked list " +
            "`useReservationDisplay` already returns.",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode();
        // Methods that only narrow or reorder a list, so a guard at the chain's root still holds.
        const PASS_THROUGH = new Set([
          "filter",
          "slice",
          "sort",
          "toSorted",
          "reverse",
          "toReversed",
        ]);

        /** Does this expression, or the value it was declared from, already drop released holds? */
        function dropsReleasedHolds(node, seen = new Set()) {
          if (!node) return false;
          const text = sourceCode.getText(node);
          if (text.includes("RELEASED_HOLDS") || text.includes("EVENT_HOLD_RELEASE_REASONS")) {
            return true;
          }
          if (
            node.type === "CallExpression" &&
            node.callee.type === "MemberExpression" &&
            !node.callee.computed &&
            node.callee.property.type === "Identifier" &&
            PASS_THROUGH.has(node.callee.property.name)
          ) {
            return dropsReleasedHolds(node.callee.object, seen);
          }
          if (node.type !== "Identifier" || seen.has(node.name)) return false;
          seen.add(node.name);
          for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
            const variable = scope.variables.find((v) => v.name === node.name);
            if (!variable) continue;
            // The nearest declaration of the name wins: a parameter shadows an outer guarded
            // list, so walking past it would clear a list nobody guarded.
            const declarator = variable.defs[0]?.node;
            if (declarator?.type !== "VariableDeclarator") return false;
            // `const { reservations } = useReservationDisplay(…)` is the booked list: the hook
            // dropped the released holds before it returned (useReservationDisplay.ts).
            if (
              declarator.id.type === "ObjectPattern" &&
              declarator.init?.type === "CallExpression" &&
              declarator.init.callee.type === "Identifier" &&
              declarator.init.callee.name === "useReservationDisplay" &&
              declarator.id.properties.some(
                (prop) =>
                  prop.type === "Property" &&
                  !prop.computed &&
                  prop.key.type === "Identifier" &&
                  prop.key.name === "reservations" &&
                  // This binding, not a sibling: `{ data, reservations }` must still report `data`.
                  prop.value.type === "Identifier" &&
                  prop.value.name === node.name
              )
            ) {
              return true;
            }
            return dropsReleasedHolds(declarator.init, seen);
          }
          return false;
        }

        /** `(r) => r.status === "CANCELLED"`, block body or not. */
        function isCancelledPredicate(fn) {
          if (fn?.type !== "ArrowFunctionExpression" && fn?.type !== "FunctionExpression") {
            return false;
          }
          if (fn.params.length !== 1 || fn.params[0].type !== "Identifier") return false;
          const param = fn.params[0].name;
          const body =
            fn.body.type === "BlockStatement"
              ? fn.body.body.find((s) => s.type === "ReturnStatement")?.argument
              : fn.body;
          if (body?.type !== "BinaryExpression" || body.operator !== "===") return false;
          const { left, right } = body;
          return (
            left.type === "MemberExpression" &&
            !left.computed &&
            left.property.type === "Identifier" &&
            left.property.name === "status" &&
            left.object.type === "Identifier" &&
            left.object.name === param &&
            right.type === "Literal" &&
            right.value === "CANCELLED"
          );
        }

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== "MemberExpression" ||
              callee.computed ||
              callee.property.type !== "Identifier" ||
              callee.property.name !== "filter"
            ) {
              return;
            }
            if (!isCancelledPredicate(node.arguments[0])) return;
            if (dropsReleasedHolds(callee.object)) return;
            context.report({
              node,
              message:
                'This list still holds the tables a released Big Table hold left behind, so .filter((r) => r.status === "CANCELLED") picks up rows no guest cancelled. Drop EVENT_HOLD_RELEASE_REASONS from the list first.',
            });
          },
        };
      },
    },
    "require-empty-state-anatomy": {
      meta: {
        type: "problem",
        docs: {
          description:
            "EmptyState needs an illustration, a heading, and an action or description (ADR-109)",
        },
        schema: [],
      },
      create(context) {
        function attrName(attr) {
          return attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier"
            ? attr.name.name
            : null;
        }
        function hasAttr(node, name) {
          return node.attributes.some((attr) => attrName(attr) === name);
        }
        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier" || node.name.name !== "EmptyState") return;
            if (!hasAttr(node, "illustration")) {
              context.report({
                node,
                message:
                  'EmptyState needs illustration="…" so the page has its own drawing (ADR-109).',
              });
            }
            if (!hasAttr(node, "heading")) {
              context.report({
                node,
                message: "EmptyState needs heading so the empty region has a title (ADR-109).",
              });
            }
            if (!hasAttr(node, "action") && !hasAttr(node, "description")) {
              context.report({
                node,
                message:
                  "EmptyState needs action or description so the empty region has a next step or a reason (ADR-109).",
              });
            }
          },
        };
      },
    },
  },
};
