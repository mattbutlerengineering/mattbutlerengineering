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
                attribute.type === "JSXAttribute" && LABEL_ATTRS.has(attribute.name.name)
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

        const isTextual = (node) => {
          if (!node) return false;
          if (node.type === "Literal")
            return typeof node.value === "string" && HAS_LETTER.test(node.value);
          if (node.type === "TemplateLiteral") {
            return node.quasis.some((q) => HAS_LETTER.test(q.value.cooked ?? q.value.raw));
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
  },
};
