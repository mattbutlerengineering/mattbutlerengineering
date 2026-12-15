/**
 * Guard for #12090: wrangler configs keep a fresh `compatibility_date`, canary
 * files mirror their production sibling's compatibility settings, and no
 * `[vars]` entry holds a literal secret. Existing gaps are tolerated only via
 * the ratchet allowlist (ADR-063).
 */

import { describe, it, expect } from "vitest";
import {
  parseWranglerConfig,
  checkWranglerConfigs,
  applyAllowlist,
  findWranglerConfigGaps,
} from "../check-wrangler-config.mjs";

const NOW = new Date("2026-12-14T00:00:00Z");
// Built at runtime so no secret-shaped literal sits in the repo.
const FAKE_AWS_KEY = `AKIA${"A".repeat(16)}`;

const toml = (lines) => lines.join("\n");
const clean = toml(['name = "x"', 'compatibility_date = "2026-03-25"', "", "[vars]", 'A = "b"']);

describe("parseWranglerConfig", () => {
  it("reads the date, sorted flags and [vars] entries, ignoring comments", () => {
    const parsed = parseWranglerConfig(
      toml([
        'compatibility_date = "2026-03-25" # trailing',
        '# compatibility_date = "2020-01-01"',
        'compatibility_flags = ["b", "a"]',
        "[vars]",
        'API = "https://example.test"',
        "[[services]]",
        'binding = "NOT_A_VAR"',
      ])
    );
    expect(parsed.compatibilityDate).toBe("2026-03-25");
    expect(parsed.compatibilityFlags).toEqual(["a", "b"]);
    expect(parsed.vars).toEqual([{ key: "API", value: "https://example.test" }]);
  });

  it("reads multi-line flag arrays", () => {
    const parsed = parseWranglerConfig(
      toml(["compatibility_flags = [", '  "nodejs_compat",', '  "x",', "]"])
    );
    expect(parsed.compatibilityFlags).toEqual(["nodejs_compat", "x"]);
  });
});

describe("checkWranglerConfigs", () => {
  it("passes a clean config and a matching canary pair", () => {
    const files = [
      { file: "apps/a/wrangler.toml", content: clean },
      { file: "apps/a/wrangler.canary.toml", content: clean },
    ];
    expect(checkWranglerConfigs(files, NOW)).toEqual([]);
  });

  it("flags a compatibility_date older than 12 months, naming file and key", () => {
    const old = toml(['compatibility_date = "2025-12-13"']);
    const findings = checkWranglerConfigs([{ file: "apps/a/wrangler.toml", content: old }], NOW);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "compat-date-stale",
      file: "apps/a/wrangler.toml",
      identifier: "compatibility_date",
    });
  });

  it("passes a date exactly 12 months old", () => {
    const edge = toml(['compatibility_date = "2025-12-14"']);
    expect(checkWranglerConfigs([{ file: "apps/a/wrangler.toml", content: edge }], NOW)).toEqual(
      []
    );
  });

  it("flags a missing compatibility_date", () => {
    const findings = checkWranglerConfigs(
      [{ file: "apps/a/wrangler.toml", content: 'name = "x"' }],
      NOW
    );
    expect(findings.map((f) => f.rule)).toEqual(["compat-date-stale"]);
  });

  it("flags a canary whose compatibility_date differs from production", () => {
    const canary = toml(['compatibility_date = "2026-04-01"']);
    const findings = checkWranglerConfigs(
      [
        { file: "apps/a/wrangler.toml", content: clean },
        { file: "apps/a/wrangler.canary.toml", content: canary },
      ],
      NOW
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "canary-parity",
      file: "apps/a/wrangler.canary.toml",
      identifier: "compatibility_date",
    });
  });

  it("flags a canary whose compatibility_flags differ from production", () => {
    const prod = toml(['compatibility_date = "2026-03-25"', 'compatibility_flags = ["a"]']);
    const canary = toml(['compatibility_date = "2026-03-25"', 'compatibility_flags = ["a", "b"]']);
    const findings = checkWranglerConfigs(
      [
        { file: "apps/a/wrangler.toml", content: prod },
        { file: "apps/a/wrangler.canary.toml", content: canary },
      ],
      NOW
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "canary-parity",
      file: "apps/a/wrangler.canary.toml",
      identifier: "compatibility_flags",
    });
  });

  it("flags a canary with no production sibling", () => {
    const findings = checkWranglerConfigs(
      [{ file: "apps/a/wrangler.canary.toml", content: clean }],
      NOW
    );
    expect(findings.map((f) => f.rule)).toEqual(["canary-parity"]);
  });

  it("flags a literal secret in [vars], naming the key but not the value", () => {
    const bad = toml(['compatibility_date = "2026-03-25"', "[vars]", `TOKEN = "${FAKE_AWS_KEY}"`]);
    const findings = checkWranglerConfigs([{ file: "apps/a/wrangler.toml", content: bad }], NOW);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "literal-secret",
      file: "apps/a/wrangler.toml",
      identifier: "TOKEN",
    });
    expect(findings[0].message).not.toContain(FAKE_AWS_KEY);
  });

  it("ignores secret-shaped text outside [vars]", () => {
    const ok = toml(['compatibility_date = "2026-03-25"', `# ${FAKE_AWS_KEY}`]);
    expect(checkWranglerConfigs([{ file: "apps/a/wrangler.toml", content: ok }], NOW)).toEqual([]);
  });
});

describe("secret detection survives TOML shapes a line regex would skip (#12306 review)", () => {
  const DATE = 'compatibility_date = "2026-03-25"';
  const run = (content) =>
    checkWranglerConfigs([{ file: "apps/a/wrangler.toml", content }], NOW).filter(
      (f) => f.rule !== "compat-date-stale"
    );
  const expectSecretOn = (findings, key) => {
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: "literal-secret", identifier: key });
    expect(findings[0].message).not.toContain(FAKE_AWS_KEY);
  };

  it("reads a top-level inline-table vars", () => {
    expectSecretOn(
      run(toml([DATE, `vars = { API_KEY = "${FAKE_AWS_KEY}", B = "ok" }`])),
      "API_KEY"
    );
  });

  it("reads an inline-table vars under [env.production]", () => {
    const content = toml([DATE, "[env.production]", `vars = { API_KEY = "${FAKE_AWS_KEY}" }`]);
    expectSecretOn(run(content), "API_KEY");
  });

  it("reads dotted vars.KEY keys", () => {
    expectSecretOn(run(toml([DATE, `vars.TOKEN = "${FAKE_AWS_KEY}"`])), "TOKEN");
  });

  it("reports a vars assignment it cannot parse instead of skipping it", () => {
    const findings = run(toml([DATE, "vars = something_else"]));
    expect(findings.map((f) => f.rule)).toEqual(["unparsable-vars"]);
  });

  it("reads a multi-line string value in [vars]", () => {
    const q = '"""';
    const content = toml([DATE, "[vars]", `K = ${q}`, FAKE_AWS_KEY, q, 'B = "ok"']);
    expectSecretOn(run(content), "K");
  });

  it("reports an unterminated multi-line string instead of skipping it", () => {
    const content = toml([DATE, "[vars]", 'K = """', FAKE_AWS_KEY]);
    expect(run(content).map((f) => f.rule)).toEqual(["unparsable-vars"]);
  });

  it("scans a secret inside an array value of an inline table (top level)", () => {
    expectSecretOn(run(toml([DATE, `vars = { A = ["x", "${FAKE_AWS_KEY}"] }`])), "A");
  });

  it("scans a secret inside an array value of an inline table under [env.*]", () => {
    const content = toml([DATE, "[env.staging]", `vars = { A = ["${FAKE_AWS_KEY}", "x"] }`]);
    expectSecretOn(run(content), "A");
  });

  it("scans a secret in the last element after numbers and booleans", () => {
    expectSecretOn(run(toml([DATE, `vars = { A = [1, true, "${FAKE_AWS_KEY}"] }`])), "A");
  });

  it("scans a secret inside a nested table", () => {
    expectSecretOn(run(toml([DATE, `vars = { A = { B = "${FAKE_AWS_KEY}" } }`])), "A");
  });

  it("scans a secret after a numeric and a boolean entry", () => {
    const content = toml([DATE, `vars = { N = 5, T = true, S = "${FAKE_AWS_KEY}" }`]);
    expectSecretOn(run(content), "S");
  });

  it("accepts number, boolean and string-array values without findings", () => {
    expect(run(toml([DATE, 'vars = { N = 5, T = false, L = ["a", 2, true] }']))).toEqual([]);
  });

  it("reports an inline-table entry with an unrecognised value", () => {
    const findings = run(toml([DATE, "vars = { A = not_a_value }"]));
    expect(findings.map((f) => f.rule)).toEqual(["unparsable-vars"]);
  });

  it("reports an array element it cannot classify", () => {
    const findings = run(toml([DATE, `vars = { A = ["x", oops, "${FAKE_AWS_KEY}"] }`]));
    expect(findings.map((f) => f.rule)).toContain("unparsable-vars");
  });

  it("reads CRLF line endings", () => {
    const content = `${DATE}\r\n[vars]\r\nK = "${FAKE_AWS_KEY}"\r\n`;
    expectSecretOn(run(content), "K");
  });

  it("still parses the date and flags under CRLF", () => {
    const parsed = parseWranglerConfig(`${DATE}\r\ncompatibility_flags = ["b", "a"]\r\n`);
    expect(parsed.compatibilityDate).toBe("2026-03-25");
    expect(parsed.compatibilityFlags).toEqual(["a", "b"]);
  });
});

describe("applyAllowlist", () => {
  const finding = { rule: "compat-date-stale", file: "f.toml", identifier: "compatibility_date" };

  it("tolerates an allowlisted finding", () => {
    const allowlist = { "compat-date-stale": { "f.toml": ["compatibility_date"] } };
    expect(applyAllowlist([finding], allowlist)).toEqual({ newViolations: [], staleEntries: [] });
  });

  it("fails a stale allowlist entry", () => {
    const allowlist = { "compat-date-stale": { "f.toml": ["compatibility_date"] } };
    const result = applyAllowlist([], allowlist);
    expect(result.staleEntries).toEqual([
      { rule: "compat-date-stale", file: "f.toml", identifier: "compatibility_date" },
    ]);
  });
});

describe("real tree", () => {
  it("passes today with no new violations or stale entries", () => {
    const { newViolations, staleEntries } = findWranglerConfigGaps();
    expect(newViolations).toEqual([]);
    expect(staleEntries).toEqual([]);
  });
});
