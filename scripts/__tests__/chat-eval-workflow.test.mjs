/**
 * Pins `.github/workflows/chat-eval.yml` to the chat eval's trigger list (#11914).
 *
 * The workflow only helps while its `paths:` filter covers every file that can move a chat answer
 * (system prompt, tool definitions, model id) and the job still runs the offline eval check.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/chat-eval.yml"), "utf8");
const TRIGGERS = JSON.parse(
  readFileSync(resolve(ROOT, "services/agent/evals/chat/trigger-paths.json"), "utf8")
).paths;

/** The `paths:` entries of a workflow's trigger; comment and blank lines inside the block are skipped. */
function parsePaths(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === "paths:");
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const m = line.match(/^\s+-\s+"(.+)"\s*$/);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

const workflowPaths = () => parsePaths(WORKFLOW);

describe("parsePaths", () => {
  it("skips comment and blank lines inside the block and stops at the next key", () => {
    const text = 'paths:\n  - "a"\n  # note\n\n  - "b"\nworkflow_dispatch:\n  - "c"\n';
    expect(parsePaths(text)).toEqual(["a", "b"]);
  });
});

describe("chat-eval.yml wiring", () => {
  it("its paths equal trigger-paths.json", () => {
    expect(workflowPaths()).toEqual(TRIGGERS);
  });

  it("every trigger path names something that exists", () => {
    const routes = readdirSync(resolve(ROOT, "services/agent/src/routes"));
    for (const p of TRIGGERS) {
      if (p.endsWith("/**")) {
        expect(existsSync(resolve(ROOT, p.slice(0, -3))), p).toBe(true);
      } else if (p.includes("*")) {
        const re = new RegExp(
          `^${p.replace("services/agent/src/routes/", "").replace(/\./g, "\\.").replace("*", "[^/]+")}$`
        );
        expect(
          routes.some((f) => re.test(f) && !f.includes(".test.")),
          p
        ).toBe(true);
      } else {
        expect(existsSync(resolve(ROOT, p)), p).toBe(true);
      }
    }
  });

  it("covers the prompt, the tool set, the model id and the eval itself", () => {
    const paths = workflowPaths();
    for (const must of [
      "services/agent/src/routes/gen-agent-prompt.ts",
      "services/agent/src/routes/gen-agent-tools.ts",
      "services/agent/src/routes/gen-agent-tool-groups.ts",
      "services/agent/src/routes/gen-stream.ts",
      "services/agent/src/lib/gen-config.ts",
      "services/agent/evals/chat/**",
    ]) {
      expect(paths).toContain(must);
    }
  });

  it("every chat tool file is matched by a trigger path", () => {
    const routes = readdirSync(resolve(ROOT, "services/agent/src/routes"));
    const toolFiles = routes.filter((f) => /^gen-agent-.*-tools\.ts$/.test(f));
    expect(toolFiles.length).toBeGreaterThan(5);
    expect(TRIGGERS).toContain("services/agent/src/routes/gen-agent-*-tools.ts");
  });

  it("builds the agent's workspace dependencies before the eval check (#14095)", () => {
    const { name } = JSON.parse(readFileSync(resolve(ROOT, "services/agent/package.json"), "utf8"));
    const steps = WORKFLOW.split(/\n\s+- (?=name:|uses:)/);
    const build = steps.findIndex((s) => s.includes(`turbo run build --filter='${name}^...'`));
    const check = steps.findIndex((s) => s.includes("eval:chat:check"));
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(check);
    expect(steps[build]).toContain("if: github.event.action != 'edited'");
  });

  it("runs the offline eval check and requires the live run in the PR body", () => {
    expect(WORKFLOW).toMatch(/run: pnpm --dir services\/agent eval:chat:check/);
    expect(WORKFLOW).toMatch(/chat-eval: \(pass\|n\/a/);
  });
});
