import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { enUS } from "../src/i18n/messages";

const root = join(import.meta.dirname, "..");
const repo = join(root, "..", "..");
const contentDir = join(root, "docs", "content");

interface Term {
  term: string;
  meaning: string;
  banned: string[];
}
interface Vocabulary {
  terms: Term[];
  statusWords: Record<string, string>;
  riskWords: Record<string, string>;
}

const vocabulary = JSON.parse(
  readFileSync(join(contentDir, "vocabulary.json"), "utf8")
) as Vocabulary;

const PAGES = [
  "index",
  "voice-and-tone",
  "style-rules",
  "vocabulary",
  "component-text",
  "message-templates",
  "accessibility",
  "localization",
];

/** Quoted string literals in a source file, so banned terms in comments and identifiers never match. */
function stringLiterals(source: string): string[] {
  return [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map(
    (match) => match[1] ?? match[2] ?? ""
  );
}

describe("content design guide (#11927)", () => {
  it.each(PAGES)("has the %s page", (page) => {
    expect(existsSync(join(contentDir, `${page}.md`))).toBe(true);
  });

  it("gives every vocabulary term a meaning and a banned list", () => {
    for (const entry of vocabulary.terms) {
      expect(entry.meaning.length, entry.term).toBeGreaterThan(0);
      expect(Array.isArray(entry.banned), entry.term).toBe(true);
    }
  });

  it("reuses the status and risk words shipped in the locale dictionary", () => {
    expect(vocabulary.statusWords).toEqual(enUS.reservationStatus);
    expect(vocabulary.riskWords).toEqual(enUS.guestRisk);
  });

  it("lists every vocabulary term on the vocabulary page", () => {
    const page = readFileSync(join(contentDir, "vocabulary.md"), "utf8").toLowerCase();
    for (const entry of vocabulary.terms) {
      expect(page, entry.term).toContain(entry.term.toLowerCase());
    }
  });

  it("keeps banned terms out of the en-US dictionary string literals", () => {
    const source = readFileSync(join(root, "src", "i18n", "messages.ts"), "utf8");
    // Only the en-US values; the interfaces above it hold doc comments with dotted key paths.
    const literals = stringLiterals(source.slice(source.indexOf("export const enUS")));
    const hits: string[] = [];
    for (const entry of vocabulary.terms) {
      for (const banned of entry.banned) {
        const word = new RegExp(`(?<![\\p{L}-])${banned}(?![\\p{L}-])`, "iu");
        for (const text of literals) if (word.test(text)) hits.push(`${banned}: ${text}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("links the guide from rialto CLAUDE.md, ui-quality.md and the PR template", () => {
    const claude = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const quality = readFileSync(join(repo, ".claude", "rules", "ui-quality.md"), "utf8");
    const template = readFileSync(join(repo, ".github", "pull_request_template.md"), "utf8");
    expect(claude).toContain("docs/content/index.md");
    expect(quality).toContain("docs/content/index.md");
    expect(template).toContain("content/index.md");
  });
});
