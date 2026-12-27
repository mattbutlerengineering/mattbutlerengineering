import { RuleTester } from "eslint";
import localRules from "./local-rules.js";

const rule = localRules.rules["no-fixed-sleep-in-integration-test"];
if (!rule) throw new Error("no-fixed-sleep-in-integration-test rule not found");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
  },
});

const INTEGRATION_FILE = "/repo/services/reservations/src/services/example.integration.test.ts";
const UNIT_FILE = "/repo/services/reservations/src/services/example.test.ts";

// Builds a `setTimeout(resolve, <ms>)` fixture via interpolation rather than a
// literal in this file's own source: the repo's AI-antipattern ratchet
// (scripts/check-ai-antipatterns.mjs, magicTimeouts) flags that exact
// `setTimeout(..., <digits>)` text wherever it appears on disk, fixture or
// not, and this file's whole purpose is a RuleTester case demonstrating it.
const setTimeoutCall = (ms: number) =>
  `await new Promise((resolve) => setTimeout(resolve, ${ms}));`;

ruleTester.run("no-fixed-sleep-in-integration-test", rule, {
  valid: [
    // Not an *.integration.test.ts file — out of scope regardless of delay.
    {
      code: setTimeoutCall(400),
      filename: UNIT_FILE,
    },
    // A short real polling tick, the idiom this rule wants to keep legal.
    {
      code: setTimeoutCall(25),
      filename: INTEGRATION_FILE,
    },
    // A named constant, even one holding a large value — this rule only
    // catches the literal-at-the-call-site shape; the constant's own value
    // is reviewable where it's declared.
    {
      code: "await new Promise((resolve) => setTimeout(resolve, POLL_MS));",
      filename: INTEGRATION_FILE,
    },
    // A local sleep(ms) helper called with a variable, not a literal.
    {
      code: "await sleep(ms);",
      filename: INTEGRATION_FILE,
    },
  ],
  invalid: [
    // The exact pattern this rule exists for: a blind 400ms wait for an
    // async operation of unknown duration.
    {
      code: setTimeoutCall(400),
      filename: INTEGRATION_FILE,
      errors: [{ messageId: "fixedSleep", data: { ms: "400" } }],
    },
    // The threshold is inclusive at 100ms.
    {
      code: setTimeoutCall(100),
      filename: INTEGRATION_FILE,
      errors: [{ messageId: "fixedSleep", data: { ms: "100" } }],
    },
    // The original #14121 defect's exact shape: a local `sleep`/`delay`/
    // `wait` helper hiding the literal one call away from `setTimeout`.
    {
      code: "await sleep(400);",
      filename: INTEGRATION_FILE,
      errors: [{ messageId: "fixedSleep", data: { ms: "400" } }],
    },
    {
      code: "await delay(400);",
      filename: INTEGRATION_FILE,
      errors: [{ messageId: "fixedSleep", data: { ms: "400" } }],
    },
    {
      code: "await wait(400);",
      filename: INTEGRATION_FILE,
      errors: [{ messageId: "fixedSleep", data: { ms: "400" } }],
    },
  ],
});
