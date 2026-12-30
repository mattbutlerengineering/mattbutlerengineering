import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(root, path), "utf8");

// Control frames carry no session event, so a client that does not name one
// reads it as an event and crashes (#15244).
describe("agent session stream control frames", () => {
  const server = read("services/agent/src/routes/session-events.ts");
  const cli = read("tools/cli/src/commands/agent/session-api.ts");
  const frames = [...new Set([...server.matchAll(/sendEvent\("([^"]+)"/g)].map((m) => m[1]))];

  it("finds the frames the server sends by name", () => {
    expect(frames).toContain("events:truncated");
  });

  it.each(frames)("`mbe agent logs` handles %s", (frame) => {
    expect(cli).toContain(`currentEvent === "${frame}"`);
  });
});
