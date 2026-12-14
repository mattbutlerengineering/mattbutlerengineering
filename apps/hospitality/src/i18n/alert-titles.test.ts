import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    const isSource =
      path.endsWith(".tsx") && !path.endsWith(".test.tsx") && !path.endsWith(".stories.tsx");
    return isSource ? [path] : [];
  });
}

function untitledAlerts(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isAlert =
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === "Alert";
    if (isAlert) {
      const titled = node.attributes.properties.some(
        (prop) => ts.isJsxAttribute(prop) && prop.name.getText() === "title"
      );
      if (!titled) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${path.slice(SRC.length + 1)}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("Alert titles", () => {
  it("every Alert in the app carries a title (rialto usage guidance)", () => {
    expect(sourceFiles(SRC).flatMap(untitledAlerts)).toEqual([]);
  });
});
