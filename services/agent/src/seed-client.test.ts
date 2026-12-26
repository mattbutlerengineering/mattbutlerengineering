import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SERVICE_DIR = fileURLToPath(new URL("..", import.meta.url));
// Nothing listens on port 1, so the script can never touch a real database.
const UNREACHABLE_DATABASE_URL = "postgresql://seed:seed@127.0.0.1:1/seed";

describe("prisma/seed.ts (#14004)", () => {
  it("gets as far as connecting and exits non-zero when that fails (#14020)", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
      cwd: SERVICE_DIR,
      env: { ...process.env, DATABASE_URL: UNREACHABLE_DATABASE_URL },
      encoding: "utf8",
      timeout: 60_000,
    });

    expect(run.stderr).toContain("Can't reach database server");
    expect(run.status).toBe(1);
  }, 60_000);
});
