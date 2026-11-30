import { describe, it, expect, vi } from "vitest";
import { spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { waitForPropagation } from "../wait-for-deploy-propagation.mjs";

const CLI = fileURLToPath(new URL("../wait-for-deploy-propagation.mjs", import.meta.url));

/** Run the CLI and resolve with its exit code, combined output and elapsed ms. */
function runCli(args) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("close", (code) => resolve({ code, output, elapsedMs: Date.now() - startedAt }));
  });
}

/**
 * A fake clock plus a probe that answers from a per-round script, so one
 * entry of `statusesByRound` covers every url in that round.
 */
function harness(statusesByRound) {
  let round = -1;
  let seenInRound = 0;
  let urlsPerRound = 1;
  let clock = 0;
  const sleepFn = vi.fn(async (ms) => {
    clock += ms;
  });
  return {
    sleepFn,
    nowFn: () => clock,
    setUrlsPerRound: (n) => {
      urlsPerRound = n;
    },
    checkFn: vi.fn(async () => {
      if (seenInRound % urlsPerRound === 0) round += 1;
      seenInRound += 1;
      return { status: statusesByRound[Math.min(round, statusesByRound.length - 1)] };
    }),
  };
}

describe("waitForPropagation", () => {
  it("returns ready on the first probe without sleeping when every url is healthy", async () => {
    const h = harness(["healthy"]);
    h.setUrlsPerRound(2);
    const result = await waitForPropagation(["https://a.test/", "https://b.test/"], {
      maxWaitMs: 30000,
      intervalMs: 3000,
      checkFn: h.checkFn,
      sleepFn: h.sleepFn,
      nowFn: h.nowFn,
    });

    expect(result.ready).toBe(true);
    expect(result.attempts).toBe(1);
    expect(result.waitedMs).toBe(0);
    expect(h.checkFn).toHaveBeenCalledTimes(2);
    expect(h.sleepFn).not.toHaveBeenCalled();
  });

  it("keeps probing while a url is unhealthy and returns ready as soon as it recovers", async () => {
    const h = harness(["error", "unreachable", "healthy"]);
    const result = await waitForPropagation(["https://a.test/"], {
      maxWaitMs: 30000,
      intervalMs: 3000,
      checkFn: h.checkFn,
      sleepFn: h.sleepFn,
      nowFn: h.nowFn,
    });

    expect(result.ready).toBe(true);
    expect(result.attempts).toBe(3);
    expect(h.sleepFn).toHaveBeenCalledTimes(2);
  });

  it("spends the full budget, and no more, when a url never recovers", async () => {
    const h = harness(["error"]);
    const result = await waitForPropagation(["https://a.test/"], {
      maxWaitMs: 30000,
      intervalMs: 7000,
      checkFn: h.checkFn,
      sleepFn: h.sleepFn,
      nowFn: h.nowFn,
    });

    expect(result.ready).toBe(false);
    // The cushion must be no shorter than today's blind `sleep 30`, and must
    // not overrun it either: the last interval is clamped to what is left.
    expect(result.waitedMs).toBe(30000);
    expect(h.sleepFn.mock.calls.map(([ms]) => ms)).toEqual([7000, 7000, 7000, 7000, 2000]);
  });

  it("treats a degraded or 4xx answer as not ready, so the cushion is still paid", async () => {
    const h = harness(["degraded", "client-error", "healthy"]);
    const result = await waitForPropagation(["https://a.test/"], {
      maxWaitMs: 30000,
      intervalMs: 3000,
      checkFn: h.checkFn,
      sleepFn: h.sleepFn,
      nowFn: h.nowFn,
    });

    expect(result.attempts).toBe(3);
    expect(result.ready).toBe(true);
  });

  it("names the urls that were still not ready when the budget ran out", async () => {
    let clock = 0;
    const result = await waitForPropagation(["https://ok.test/", "https://bad.test/"], {
      maxWaitMs: 1000,
      intervalMs: 1000,
      checkFn: async (url) => ({ status: url.includes("bad") ? "error" : "healthy" }),
      sleepFn: async (ms) => {
        clock += ms;
      },
      nowFn: () => clock,
    });

    expect(result.ready).toBe(false);
    expect(result.unready).toEqual(["https://bad.test/"]);
  });
});

describe("wait-for-deploy-propagation CLI", () => {
  it("exits 0 when the budget runs out, so a wait can never turn a passing job red", async () => {
    // 127.0.0.1:1 refuses instantly: no egress, no DNS, no flake (#2920).
    const { code, output } = await runCli([
      "--url",
      "http://127.0.0.1:1/",
      "--max-wait-secs",
      "1",
      "--interval-secs",
      "1",
    ]);

    expect(code).toBe(0);
    expect(output).toMatch(/not ready/i);
  });

  it("exits 0 and returns in well under the budget once the url answers", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>ok</html>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    try {
      const { code, output, elapsedMs } = await runCli([
        "--url",
        `http://127.0.0.1:${port}/`,
        "--max-wait-secs",
        "30",
        "--interval-secs",
        "3",
      ]);

      expect(code).toBe(0);
      expect(output).toMatch(/ready after 1 probe/i);
      // The whole point of the change: the happy path does not pay 30s.
      expect(elapsedMs).toBeLessThan(10000);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
