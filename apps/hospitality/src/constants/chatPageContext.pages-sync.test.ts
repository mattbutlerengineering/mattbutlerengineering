import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { CHAT_PAGES } from "./chatPageContext.js";

// chatPageContext.ts keeps its own CHAT_PAGES list "in step with" the agent
// service's (services/agent/src/routes/gen-agent-pages.ts) by comment only —
// nothing ties the two together. A page added on one side and missed on the
// other fails silently: chatPageContext() just drops context for it (returns
// {}), so the agent never sees the page the staff member is on. The two
// packages aren't workspace-linked (browser app vs. Node service), so this
// reads the agent service's source as text, the same way PublicMenu.contrast.test.ts
// reads its own CSS as text, rather than importing across the boundary.
const AGENT_PAGES_SOURCE = readFileSync(
  resolve(process.cwd(), "../../services/agent/src/routes/gen-agent-pages.ts"),
  "utf8"
);

function agentChatPages(): string[] {
  const body = AGENT_PAGES_SOURCE.match(/CHAT_PAGES = \{([\s\S]*?)\} as const;/)?.[1] ?? "";
  return [...body.matchAll(/^\s*"?([\w-]+)"?:\s*"/gm)]
    .map((m) => m[1])
    .filter((page): page is string => page !== undefined);
}

describe("CHAT_PAGES stays in step with the agent service", () => {
  it("lists exactly the pages services/agent/src/routes/gen-agent-pages.ts knows", () => {
    const agentPages = agentChatPages();
    expect(agentPages.length).toBeGreaterThan(0);
    expect([...CHAT_PAGES].sort()).toEqual([...new Set(agentPages)].sort());
  });
});
