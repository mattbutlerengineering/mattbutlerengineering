/**
 * Parses one readable design (`src/content/designs/<slug>.md`). Pure: the pages
 * and the build-time head metadata in vite.config.ts both use it.
 * scripts/design-docs.mjs enforces the same shape in CI.
 */

import { SITE_NAME } from "../utils/route-meta-data.js";

export const DESIGN_SECTIONS = ["Problem", "Approach", "Decisions", "Acceptance criteria"] as const;

export interface DesignSection {
  readonly heading: (typeof DESIGN_SECTIONS)[number];
  readonly body: string;
}

export interface DesignDoc {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  /** Repo-relative architecture.md this was written from, or null. */
  readonly source: string | null;
  /** Where a source outside this repo lives, or null. */
  readonly origin: string | null;
  readonly sections: readonly DesignSection[];
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
const FIELD = /^([a-z0-9-]+):\s*(.*)$/;

function parseFields(block: string): ReadonlyMap<string, string> {
  return new Map(
    block.split("\n").flatMap((line) => {
      const match = FIELD.exec(line.trim());
      if (match === null) return [];
      const value = (match[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
      return [[match[1] ?? "", value] as const];
    })
  );
}

function sectionBody(slug: string, body: string, heading: string): string {
  const chunk = body.split(/^## /m).find((part) => part.split("\n")[0]?.trim() === heading);
  const text = chunk?.slice(chunk.indexOf("\n") + 1).trim() ?? "";
  if (text === "") throw new Error(`design ${slug}: missing or empty "## ${heading}" section`);
  return text;
}

/** Head metadata of one design page, shared by the page and the prerender. */
export function designHead({ title, summary }: Pick<DesignDoc, "title" | "summary">) {
  return { title: `${title} — Designs — ${SITE_NAME}`, description: summary };
}

export function parseDesignDoc(slug: string, raw: string): DesignDoc {
  const match = FRONTMATTER.exec(raw.replace(/\r\n?/g, "\n"));
  if (match === null) throw new Error(`design ${slug}: no frontmatter block`);
  const fields = parseFields(match[1] ?? "");
  const body = match[2] ?? "";
  const required = (key: string): string => {
    const value = fields.get(key);
    if (!value) throw new Error(`design ${slug}: frontmatter needs "${key}"`);
    return value;
  };
  const source = fields.get("source") || null;
  const origin = fields.get("origin") || null;
  if (source === null && origin === null) {
    throw new Error(`design ${slug}: frontmatter needs "source" or "origin"`);
  }
  return {
    slug,
    title: required("title"),
    summary: required("summary"),
    source,
    origin,
    sections: DESIGN_SECTIONS.map((heading) => ({
      heading,
      body: sectionBody(slug, body, heading),
    })),
  };
}
