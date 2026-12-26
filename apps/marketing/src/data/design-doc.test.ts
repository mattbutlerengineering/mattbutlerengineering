import { describe, it, expect } from "vitest";
import { parseDesignDoc } from "./design-doc.js";

const BODY = `## Problem

Guests wait.

## Approach

Text them.

## Decisions

- **SMS.** Rejected email: too slow.

## Acceptance criteria

- A guest gets a text.
`;

const doc = (frontmatter: string, body = BODY) => `---\n${frontmatter}\n---\n\n${body}`;
const FRONT = `title: "Waitlist texts"\nsummary: Text guests when a table opens.\norigin: skills repo`;

describe("parseDesignDoc", () => {
  it("reads the frontmatter and the four sections", () => {
    const design = parseDesignDoc("waitlist-texts", doc(FRONT));
    expect(design).toEqual({
      slug: "waitlist-texts",
      title: "Waitlist texts",
      summary: "Text guests when a table opens.",
      source: null,
      origin: "skills repo",
      sections: [
        { heading: "Problem", body: "Guests wait." },
        { heading: "Approach", body: "Text them." },
        { heading: "Decisions", body: "- **SMS.** Rejected email: too slow." },
        { heading: "Acceptance criteria", body: "- A guest gets a text." },
      ],
    });
  });

  it("reads an in-repo source and accepts CRLF line endings", () => {
    const raw = doc(`title: T\nsummary: S\nsource: docs/features/x/architecture.md`);
    const design = parseDesignDoc("x", raw.replace(/\n/g, "\r\n"));
    expect(design.source).toBe("docs/features/x/architecture.md");
    expect(design.origin).toBeNull();
  });

  it.each([
    ["no frontmatter", BODY, /frontmatter/],
    ["no title", doc("summary: S\norigin: o"), /title/],
    ["no summary", doc("title: T\norigin: o"), /summary/],
    ["neither source nor origin", doc("title: T\nsummary: S"), /source.*origin/],
    ["a missing section", doc(FRONT, "## Problem\n\nx\n"), /Approach/],
    ["an empty section", doc(FRONT, BODY.replace("Text them.", "")), /Approach/],
  ])("rejects a file with %s", (_name, raw, message) => {
    expect(() => parseDesignDoc("bad", raw)).toThrow(message);
  });
});
