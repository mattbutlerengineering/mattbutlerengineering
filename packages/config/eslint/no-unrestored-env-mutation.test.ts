import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-unrestored-env-mutation"];
if (!rule) throw new Error("no-unrestored-env-mutation rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

const TEST_FILE = "/repo/services/users/src/routes/example.test.ts";
const NON_TEST_FILE = "/repo/services/users/src/routes/example.ts";
const OTHER_PACKAGE_TEST_FILE = "/repo/services/agent/src/routes/example.test.ts";

ruleTester.run("no-unrestored-env-mutation", rule, {
  valid: [
    // Not a *.test.ts file — out of scope.
    {
      code: `
        beforeAll(() => {
          process.env.AUTH_AUTHORITY = "https://test.auth0.com";
        });
      `,
      filename: NON_TEST_FILE,
    },
    // vi.stubEnv + vi.unstubAllEnvs() — the preferred, self-cleaning idiom.
    {
      code: `
        beforeAll(() => {
          vi.stubEnv("AUTH_AUTHORITY", "https://test.auth0.com");
        });
        afterAll(() => {
          vi.unstubAllEnvs();
        });
      `,
      filename: TEST_FILE,
    },
    // Per-variable delete in the matching cleanup hook.
    {
      code: `
        beforeEach(() => {
          process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
        });
        afterEach(() => {
          delete process.env.STRIPE_WEBHOOK_SECRET;
        });
      `,
      filename: TEST_FILE,
    },
    // A wholesale process.env reset in afterEach restores everything a
    // beforeAll/beforeEach could have mutated by direct member assignment.
    {
      code: `
        const originalEnv = process.env;
        beforeAll(() => {
          process.env.AUTH_AUTHORITY = "https://test.auth0.com";
        });
        afterEach(() => {
          process.env = originalEnv;
        });
      `,
      filename: TEST_FILE,
    },
    // A per-test wholesale process.env override inside it() itself (not a
    // hook) is a different, self-contained idiom this rule does not track.
    {
      code: `
        const originalEnv = process.env;
        it("does a thing", () => {
          process.env = { ...originalEnv, AUTH_AUTHORITY: "https://test.auth0.com" };
          expect(process.env.AUTH_AUTHORITY).toBe("https://test.auth0.com");
        });
      `,
      filename: TEST_FILE,
    },
    // `files` here is a broad "**/*.test.ts" (packages/config/eslint/node.js):
    // a package outside services/users is out of scope regardless of whether
    // it restores, since the scoping check is on context.filename, not on
    // whether a cleanup exists.
    {
      code: `
        beforeAll(() => {
          process.env.AUTH_AUTHORITY = "https://test.auth0.com";
        });
      `,
      filename: OTHER_PACKAGE_TEST_FILE,
    },
  ],
  invalid: [
    // The exact defect: set in beforeAll, never restored anywhere.
    {
      code: `
        beforeAll(() => {
          process.env.AUTH_AUTHORITY = "https://test.auth0.com";
          process.env.AUTH_AUDIENCE = "https://api.test.com";
        });
        afterAll(() => {
          vi.clearAllMocks();
        });
      `,
      filename: TEST_FILE,
      errors: [
        { messageId: "unrestored", data: { name: "AUTH_AUTHORITY", hook: "beforeAll" } },
        { messageId: "unrestored", data: { name: "AUTH_AUDIENCE", hook: "beforeAll" } },
      ],
    },
    // Set in beforeEach; the afterEach cleans up a different variable only.
    {
      code: `
        beforeEach(() => {
          process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;
          process.env.GITHUB_TOKEN = "test-token";
        });
        afterEach(() => {
          delete process.env.GITHUB_WEBHOOK_SECRET;
        });
      `,
      filename: TEST_FILE,
      errors: [{ messageId: "unrestored", data: { name: "GITHUB_TOKEN", hook: "beforeEach" } }],
    },
    // vi.unstubAllEnvs() called outside any afterAll/afterEach (here, inside
    // an unrelated it()) must not count as cleanup — it restores nothing at
    // suite teardown.
    {
      code: `
        beforeAll(() => {
          process.env.AUTH_AUTHORITY = "https://test.auth0.com";
        });
        it("resets some unrelated stub", () => {
          vi.unstubAllEnvs();
          expect(process.env.SOME_UNRELATED_STUB).toBeUndefined();
        });
      `,
      filename: TEST_FILE,
      errors: [{ messageId: "unrestored", data: { name: "AUTH_AUTHORITY", hook: "beforeAll" } }],
    },
  ],
});
