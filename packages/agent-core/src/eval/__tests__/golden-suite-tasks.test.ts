import { describe, it, expect } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSuite } from "../golden-task-set.js";

const SUITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../eval-suite");

const taskById = async (id: string) => (await loadSuite(SUITE_DIR)).find((t) => t.id === id);

describe("eval-bugfix-pagination-limit", () => {
  it("replaces the party-size task, whose bug #10545 already fixed", async () => {
    expect(await taskById("eval-bugfix-party-size")).toBeUndefined();
    expect((await taskById("eval-bugfix-pagination-limit"))?.precondition).toEqual({
      file: "packages/database/src/list-utils.test.ts",
      absent: 'limit: "1e2"',
    });
  });
});

describe("eval-new-route-user-preferences", () => {
  it("asks for the auth hook the repo uses", async () => {
    const task = await taskById("eval-new-route-user-preferences");
    const text = [task?.prompt, ...(task?.rubric.judgeCriteria ?? [])].join("\n");

    expect(text).toContain("preValidation: requireAuth");
    expect(text).not.toContain("preHandler");
  });
});
