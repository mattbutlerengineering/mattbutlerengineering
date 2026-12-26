# Published designs

Each `*.md` file here (except this one) is published at `/designs/<file name>` and listed at
`/designs`. **Adding a file is the opt-in.** This repo is public, so a committed file is public
even before it deploys: leave out secrets, private repo detail and anything sensitive.

A readable design is derived from an `architecture.md`, which stays the source of truth. Write it
in plain language; do not edit it by hand once the source changes, regenerate it.

## Format

File name: lowercase words joined by hyphens, such as `waitlist-alerts.md`.

```markdown
---
title: Waitlist alerts
summary: One sentence a reader can judge the design by.
source: docs/features/waitlist-alerts/architecture.md
source-sha256: <output of the hash command below>
---

## Problem

## Approach

## Decisions

- **What was chosen.** What was rejected, and why.

## Acceptance criteria

- What a user can do when it is done.
```

- All four `##` sections are required, in that order, with no other `##` headings.
- Indent the continuation lines of a wrapped list item.
- Supported Markdown: paragraphs, `-` lists, `**bold**`, `*italic*`, `` `code` ``, `http(s)` and
  same-site links, `#123` issue references. Headings below `##`, numbered lists, tables, code
  fences, images and diagrams are not rendered. Raw HTML is shown as text.
- `source` is the repo-relative path of an `architecture.md` in this repo. For a source outside
  this repo, drop `source` and `source-sha256` and set `origin:` to where it lives. An outside
  source is not checked for freshness.

## Publishing

```bash
node scripts/design-docs.mjs hash docs/features/waitlist-alerts/architecture.md
pnpm regen            # sitemap and the edge router's list of published names
node scripts/design-docs.mjs check
```

CI runs the last command. It fails when a `source` changed and the readable file did not.
