/**
 * JSDoc tags and literal unions for component-metadata.ts.
 *
 *  - `@default <value>` on a prop
 *  - `@keyboard <press> - <action>` on a component or its Props type, one binding
 *    per tag; the reserved word `focus` says where focus goes instead
 *  - `@invalid <sentence>`, one prop combination that does not work per tag
 */

import * as ts from "typescript";

export type LiteralValue = string | number;

export interface KeyBinding {
  /** The keys, as written in the tag. Named so secret scanners do not read it as a credential. */
  press: string;
  action: string;
}

export interface KeyboardDocs {
  keyboard?: KeyBinding[];
  focus?: string;
}

const SEPARATOR = " - ";
const FOCUS_PRESS = "focus";

/** The trimmed text of every `@name` tag on a symbol. */
export function tagTexts(symbol: ts.Symbol, checker: ts.TypeChecker, name: string): string[] {
  return symbol
    .getJsDocTags(checker)
    .filter((tag) => tag.name === name)
    .map((tag) => ts.displayPartsToString(tag.text).trim())
    .filter((text) => text.length > 0);
}

/** Throws on a tag that is not `press - action`, so a typo cannot drop a binding. */
export function parseKeyboardTags(component: string, tags: string[]): KeyboardDocs {
  const bindings = tags.map((tag) => {
    const text = tag.replace(/\s+/g, " ");
    const at = text.indexOf(SEPARATOR);
    if (at === -1) {
      throw new Error(`${component}: "@keyboard ${text}" is not "<press> - <action>".`);
    }
    return { press: text.slice(0, at), action: text.slice(at + SEPARATOR.length) };
  });

  const keyboard = bindings.filter((binding) => binding.press !== FOCUS_PRESS);
  const focus = bindings.find((binding) => binding.press === FOCUS_PRESS)?.action;
  return {
    ...(keyboard.length > 0 ? { keyboard } : {}),
    ...(focus !== undefined ? { focus } : {}),
  };
}

/**
 * The allowed values of a prop whose type, aliases expanded, is only string or
 * number literals (`undefined` aside). Anything open-ended returns undefined.
 */
export function literalValues(type: ts.Type): LiteralValue[] | undefined {
  const members = (type.isUnion() ? type.types : [type]).filter(
    (member) => !(member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null))
  );
  const values = members.flatMap((member) =>
    member.isStringLiteral() || member.isNumberLiteral() ? [member.value] : []
  );
  if (values.length === 0 || values.length !== members.length) return undefined;
  // Byte order, as everywhere in the generator: locale sorts drift between OSes.
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
