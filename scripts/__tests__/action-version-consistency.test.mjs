/**
 * One pin per action, everywhere under `.github/` (#13992).
 *
 * The SHA is what runs and the comment is what people read, so both must agree
 * across files: three comments used to claim v3/v4 for SHAs that were already
 * the latest major, and the upgrade table was built from those comments.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const GITHUB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../.github");

const ACTIONS = [
  "actions/checkout",
  "actions/cache",
  "docker/setup-buildx-action",
  "dorny/paths-filter",
  "pnpm/action-setup",
];

const files = readdirSync(GITHUB_DIR, { recursive: true })
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, content: readFileSync(join(GITHUB_DIR, file), "utf8") }));

/** Every `uses:` of an action, including its subpaths (`actions/cache/restore`). */
function pinsOf(action) {
  const pattern = new RegExp(`uses:\\s*${action}(?:/[\\w-]+)?@(\\S+)[ \\t]*(#[^\\n]*)?`, "g");
  return files.flatMap(({ content }) =>
    [...content.matchAll(pattern)].map(([, sha, comment]) => `${sha} ${comment ?? ""}`)
  );
}

describe("action version consistency", () => {
  it.each(ACTIONS)("%s has one SHA and one version comment", (action) => {
    expect([...new Set(pinsOf(action))]).toHaveLength(1);
  });

  // pnpm/action-setup v4+ throws "Multiple versions of pnpm specified" when
  // `version:` differs from package.json's `packageManager`, even `9` vs `9.15.4`.
  it("leaves the pnpm version to packageManager", () => {
    const overriding = files
      .filter(({ content }) =>
        /pnpm\/action-setup@[^\n]*\n\s+with:\n(?:\s+#[^\n]*\n)*\s+version:/.test(content)
      )
      .map(({ file }) => file);

    expect(overriding).toEqual([]);
  });
});
