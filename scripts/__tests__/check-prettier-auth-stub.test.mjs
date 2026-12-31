/**
 * #15507: a local Playwright run writes a session stub under `apps/<app>/e2e/.auth/`. Only that
 * app's `.gitignore` named it, which `pnpm check:prettier` does not read, so the stub failed the
 * check and blocked the next push.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getFileInfo } from "prettier";
import { describe, it, expect } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ignorePath = [".gitignore", ".prettierignore"].map((file) => path.join(ROOT, file));

describe("check:prettier and Playwright session stubs", () => {
  it.each(["hospitality", "marketing"])("ignores %s's e2e/.auth", async (app) => {
    const stub = path.join(ROOT, "apps", app, "e2e/.auth/responsive.json");
    expect(await getFileInfo(stub, { ignorePath })).toMatchObject({ ignored: true });
  });
});
