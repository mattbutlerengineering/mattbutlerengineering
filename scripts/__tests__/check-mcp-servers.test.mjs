import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findMcpServerViolations } from "../check-mcp-servers.mjs";

const roots = [];
function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "mcp-check-"));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

describe("check-mcp-servers", () => {
  it("passes a server with a conformance test and a pinned config", () => {
    const root = repo({
      "svc/mcp.ts": "const s = new McpServer({ name: 'a', version: '1' });",
      "svc/mcp-conformance.test.ts": "",
      ".mcp.json": JSON.stringify({
        mcpServers: { a: { command: "npx", args: ["-y", "@x/mcp@1.2.3"] } },
      }),
    });
    expect(findMcpServerViolations(root)).toEqual([]);
  });

  it("flags a server file with no conformance test beside it", () => {
    const root = repo({ "svc/mcp.ts": "new McpServer({})" });
    expect(findMcpServerViolations(root)).toHaveLength(1);
  });

  it("flags @latest and unversioned npx servers", () => {
    const root = repo({
      ".mcp.json": JSON.stringify({
        mcpServers: {
          a: { command: "npx", args: ["@x/mcp@latest"] },
          b: { command: "npx", args: ["-y", "@y/mcp"] },
        },
      }),
    });
    expect(findMcpServerViolations(root)).toHaveLength(2);
  });

  it("flags a Unicode TAG character in an MCP server source or .mcp.json", () => {
    const tag = String.fromCodePoint(0xe0041);
    const root = repo({
      "svc/mcp.ts": `new McpServer({}); const d = "list${tag}";`,
      "svc/mcp-conformance.test.ts": "",
      ".mcp.json": JSON.stringify({
        mcpServers: { a: { command: "npx", args: [`@x/mcp@1.2.3${tag}`] } },
      }),
    });
    const found = findMcpServerViolations(root).filter((f) => f.includes("TAG"));
    expect(found).toHaveLength(2);
  });
});
