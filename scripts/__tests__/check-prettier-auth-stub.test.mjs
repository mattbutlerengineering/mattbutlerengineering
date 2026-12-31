/**
 * #15507: a local Playwright run writes a session stub under `apps/<app>/e2e/.auth/`. Only that
 * app's `.gitignore` named it, which `pnpm check:prettier` does not read, so the stub failed the
 * check and blocked the next push.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** The root binary, as `check-prettier.mjs` runs it: `scripts` does not depend on prettier. */
const PRETTIER = path.join(ROOT, "node_modules/.bin/prettier");

const fileInfo = (file) =>
  JSON.parse(
    execFileSync(
      PRETTIER,
      ["--file-info", file, "--ignore-path", ".gitignore", "--ignore-path", ".prettierignore"],
      { cwd: ROOT, encoding: "utf8" }
    )
  );

describe("check:prettier and Playwright session stubs", () => {
  it.each(["hospitality", "marketing"])("ignores %s's e2e/.auth", (app) => {
    expect(fileInfo(`apps/${app}/e2e/.auth/responsive.json`)).toMatchObject({ ignored: true });
  });
});
