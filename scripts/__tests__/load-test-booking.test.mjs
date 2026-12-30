import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { isLocalUrl } from "../load-test-booking-shared.mjs";

const SEED = fileURLToPath(new URL("../load-test-booking-seed.mjs", import.meta.url));
const REMOTE_DB = "postgresql://u:secret@db.example.com:5432/reservations";

/** Runs the seed script with exactly this DATABASE_URL; returns its exit code and output. */
function seed(args, databaseUrl) {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  try {
    const stdout = execFileSync(process.execPath, [SEED, ...args], {
      env,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { code: 0, output: stdout };
  } catch (error) {
    return { code: error.status, output: `${error.stdout}${error.stderr}` };
  }
}

describe("isLocalUrl", () => {
  it.each([
    "http://localhost:3004",
    "http://127.0.0.1:3004/path",
    "http://[::1]:3004",
    "https://localhost",
    "postgresql://test:test@localhost:5432/test",
    "postgres://localhost/test",
  ])("accepts %s", (url) => {
    expect(isLocalUrl(url)).toBe(true);
  });

  it.each([
    undefined,
    "",
    "localhost:3004",
    "https://api.mattbutlerengineering.com",
    "http://localhost.example.com",
    "http://127.0.0.1.example.com",
    "http://localhost@example.com",
    "http://example.com#@localhost",
    "http://example.com?@localhost",
    "http://example.com\\@localhost",
    "postgresql://localhost/test?host=db.example.com",
    "postgresql://localhost/test?hostaddr=10.0.0.1",
    REMOTE_DB,
  ])("refuses %s", (url) => {
    expect(isLocalUrl(url)).toBe(false);
  });
});

describe("load-test-booking-seed", () => {
  it("plans two venues without a database on --dry-run", () => {
    const { code, output } = seed(["--dry-run", "--date", "2027-03-01"]);

    expect(code).toBe(0);
    const plan = JSON.parse(output);
    expect(plan.date).toBe("2027-03-01");
    expect(plan.venues.map((v) => [v.slug, v.tables])).toEqual([
      ["load-surge", 5],
      ["load-control", 20],
    ]);
  });

  it.each([[[]], [["--dry-run"]], [["--verify"]]])(
    "refuses a DATABASE_URL off this machine (%j)",
    (args) => {
      const { code, output } = seed(args, REMOTE_DB);

      expect(code).toBe(1);
      expect(output).toContain("localhost");
      expect(output).not.toContain("secret");
    }
  );

  it("refuses to seed with no DATABASE_URL", () => {
    expect(seed([]).code).toBe(1);
  });

  it("refuses a date that is not YYYY-MM-DD", () => {
    expect(seed(["--dry-run", "--date", "tomorrow"]).code).toBe(1);
  });
});
