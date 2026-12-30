import { describe, it, expect, vi } from "vitest";
import {
  extractBuildId,
  isBuildConfirmed,
  isShaVerifiableTrigger,
  liveBuildIncludes,
  pollForDeploy,
  resolveExpectedSha,
  isMarketingDeployed,
} from "../check-deploy-sha.mjs";

describe("extractBuildId", () => {
  it("extracts the build-id from a meta tag", () => {
    const html = '<html><head><meta name="build-id" content="4364b7b"></head></html>';
    expect(extractBuildId(html)).toBe("4364b7b");
  });

  it("returns null when the meta tag is absent", () => {
    expect(extractBuildId("<html><head></head></html>")).toBeNull();
  });
});

describe("isBuildConfirmed", () => {
  it("matches on the first 7 characters of both ids", () => {
    expect(isBuildConfirmed({ expectedShortSha: "4364b7b", liveBuildId: "4364b7b" })).toBe(true);
    expect(isBuildConfirmed({ expectedShortSha: "4364b7bce1a2", liveBuildId: "4364b7b" })).toBe(
      true
    );
  });

  it("does not match a different build id", () => {
    expect(isBuildConfirmed({ expectedShortSha: "4364b7b", liveBuildId: "9ac05df" })).toBe(false);
  });

  it("does not match when liveBuildId is null (unreachable or no meta tag)", () => {
    expect(isBuildConfirmed({ expectedShortSha: "4364b7b", liveBuildId: null })).toBe(false);
  });

  it("does not match when expectedShortSha is falsy", () => {
    expect(isBuildConfirmed({ expectedShortSha: null, liveBuildId: "4364b7b" })).toBe(false);
  });
});

describe("pollForDeploy", () => {
  it("returns 'skipped' immediately, without calling fetch, when there is no expected SHA", async () => {
    const fetchFn = vi.fn();
    const sleepFn = vi.fn();
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: null,
      fetchFn,
      sleepFn,
    });
    expect(result).toEqual({ confirmed: "skipped", liveBuildId: null, attempts: 0 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("returns 'confirmed' on the first attempt when the build id already matches", async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      text: () =>
        Promise.resolve('<html><head><meta name="build-id" content="4364b7b"></head></html>'),
    });
    const sleepFn = vi.fn();
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "4364b7b",
      maxAttempts: 5,
      sleepSecs: 15,
      fetchFn,
      sleepFn,
    });
    expect(result).toEqual({ confirmed: "confirmed", liveBuildId: "4364b7b", attempts: 1 });
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it("retries on a stale build id, then confirms once it flips -- and sleeps between attempts, not after the last one", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({
        text: () =>
          Promise.resolve('<html><head><meta name="build-id" content="stale01"></head></html>'),
      })
      .mockResolvedValueOnce({
        text: () =>
          Promise.resolve('<html><head><meta name="build-id" content="4364b7b"></head></html>'),
      });
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "4364b7b",
      maxAttempts: 5,
      sleepSecs: 15,
      fetchFn,
      sleepFn,
    });
    expect(result).toEqual({ confirmed: "confirmed", liveBuildId: "4364b7b", attempts: 2 });
    expect(sleepFn).toHaveBeenCalledTimes(1);
    expect(sleepFn).toHaveBeenCalledWith(15000);
  });

  it("returns 'timeout' -- not 'confirmed' -- once the attempt budget is exhausted (#5006)", async () => {
    // This is the exact regression the issue describes: the deploy never
    // propagates, and the old workflow warned then fell through as if
    // healthy. pollForDeploy must report a distinct terminal state so a
    // caller can gate on it.
    const fetchFn = vi.fn().mockResolvedValue({
      text: () =>
        Promise.resolve('<html><head><meta name="build-id" content="stale01"></head></html>'),
    });
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "4364b7b",
      maxAttempts: 3,
      sleepSecs: 15,
      fetchFn,
      sleepFn,
    });
    expect(result).toEqual({ confirmed: "timeout", liveBuildId: "stale01", attempts: 3 });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    // 3 attempts sleep only between them, never after the last.
    expect(sleepFn).toHaveBeenCalledTimes(2);
  });

  it("returns 'superseded' when a newer deploy that contains the commit is already live (#15122)", async () => {
    const serving = (id) => ({
      text: () => Promise.resolve(`<meta name="build-id" content="${id}">`),
    });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(serving("older01"))
      .mockResolvedValueOnce(serving("older01"))
      .mockResolvedValueOnce(serving("newer01"));
    const includesFn = vi.fn(async (_expected, live) => live === "newer01");

    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "9e98e2b",
      maxAttempts: 5,
      fetchFn,
      sleepFn: async () => {},
      includesFn,
    });

    expect(result).toEqual({ confirmed: "superseded", liveBuildId: "newer01", attempts: 3 });
  });

  it("defaults to a budget of at least 12 minutes -- widened from the 6-minute default (24 attempts x 15s) that still timed out five times in ~24h (#5098, #5123, #5124, #5133, #5134)", async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      text: () =>
        Promise.resolve('<html><head><meta name="build-id" content="stale01"></head></html>'),
    });
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "4364b7b",
      // maxAttempts/sleepSecs deliberately omitted -- this pins the function's
      // own defaults, which post-deploy-check.yml's "Poll for deploy to land"
      // step also relies on implicitly matching (it passes the same numbers
      // explicitly via MAX_ATTEMPTS/SLEEP_SECS, but the two must stay in sync).
      fetchFn,
      sleepFn,
    });
    expect(result.confirmed).toBe("timeout");
    expect(sleepFn).toHaveBeenCalledWith(15000);
    const totalBudgetSecs = result.attempts * 15;
    expect(totalBudgetSecs).toBeGreaterThanOrEqual(720);
  });

  it("treats a fetch rejection (DNS failure, connection refused) as a null build id and keeps polling", async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNREFUSED"))
      .mockResolvedValueOnce({
        text: () =>
          Promise.resolve('<html><head><meta name="build-id" content="4364b7b"></head></html>'),
      });
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const result = await pollForDeploy({
      url: "https://mattbutlerengineering.com/",
      expectedShortSha: "4364b7b",
      maxAttempts: 5,
      sleepSecs: 15,
      fetchFn,
      sleepFn,
    });
    expect(result).toEqual({ confirmed: "confirmed", liveBuildId: "4364b7b", attempts: 2 });
  });
});

describe("liveBuildIncludes", () => {
  const answering = (response) =>
    liveBuildIncludes({ repo: "o/r", expectedSha: "aaa", liveBuildId: "bbbbbbb", ...response });

  it.each([
    ["ahead", true],
    ["identical", true],
    ["behind", false],
    ["diverged", false],
  ])("reads a live build that is %s of the commit as %s", async (state, expected) => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: state }) });
    expect(await answering({ fetchFn })).toBe(expected);
    expect(fetchFn.mock.calls[0][0]).toBe("https://api.github.com/repos/o/r/compare/aaa...bbbbbbb");
  });

  it("does not look up a build id that is not a commit, such as a branch name", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ status: "ahead" }) });
    expect(await answering({ liveBuildId: "main", fetchFn })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not confirm when GitHub cannot answer", async () => {
    expect(await answering({ fetchFn: vi.fn().mockResolvedValue({ ok: false }) })).toBe(false);
    expect(await answering({ fetchFn: vi.fn().mockRejectedValue(new Error("down")) })).toBe(false);
  });
});

describe("isShaVerifiableTrigger", () => {
  // Root cause behind the recurring "could not confirm deploy" flake
  // (#5098, #5123, #5124, #5133, #5134, #5153): the marketing homepage's
  // build-id is only ever set by "Deploy Static Sites" (VITE_BUILD_ID:
  // github.sha in deploy-static.yml). "Deploy Services" and "Pulumi Deploy"
  // ship backend/infra changes that never touch that build, so polling the
  // homepage for *their* head_sha can never succeed no matter how long the
  // budget is -- all six filed issues were triggered by one of those two,
  // none by "Deploy Static Sites".
  it("is true only for the one workflow that actually updates the polled build-id", () => {
    expect(isShaVerifiableTrigger("Deploy Static Sites")).toBe(true);
    expect(isShaVerifiableTrigger("Deploy Services")).toBe(false);
    expect(isShaVerifiableTrigger("Pulumi Deploy")).toBe(false);
  });

  it("is false for an absent trigger name (manual workflow_dispatch)", () => {
    expect(isShaVerifiableTrigger(null)).toBe(false);
    expect(isShaVerifiableTrigger("")).toBe(false);
  });
});

describe("resolveExpectedSha", () => {
  it("passes the head SHA through for a Deploy Static Sites trigger", () => {
    expect(
      resolveExpectedSha({ triggerName: "Deploy Static Sites", headSha: "4364b7bce1a2" })
    ).toBe("4364b7bce1a2");
  });

  it("discards the head SHA for triggers that never update the polled build-id", () => {
    // Confirming against the wrong site is not a timing problem -- no budget
    // widening fixes it, so the only correct move is to not attempt
    // confirmation at all (pollForDeploy already treats a falsy expected SHA
    // as "skipped", matching manual workflow_dispatch's existing behavior).
    expect(resolveExpectedSha({ triggerName: "Deploy Services", headSha: "4364b7bce1a2" })).toBe(
      null
    );
    expect(resolveExpectedSha({ triggerName: "Pulumi Deploy", headSha: "4364b7bce1a2" })).toBe(
      null
    );
  });

  it("passes an empty/absent head SHA through unchanged (workflow_dispatch has nothing to confirm)", () => {
    expect(resolveExpectedSha({ triggerName: null, headSha: "" })).toBe(null);
    expect(resolveExpectedSha({ triggerName: "", headSha: null })).toBe(null);
  });

  it("skips confirmation when the marketing site was not redeployed (#8720)", () => {
    // deploy-static.yml skips the marketing job on a hospitality-only commit,
    // so the marketing build-id never becomes that SHA.
    expect(
      resolveExpectedSha({
        triggerName: "Deploy Static Sites",
        headSha: "501f6af0000",
        marketingDeployed: false,
      })
    ).toBe(null);
  });

  it("still confirms when the marketing site was redeployed", () => {
    expect(
      resolveExpectedSha({
        triggerName: "Deploy Static Sites",
        headSha: "501f6af0000",
        marketingDeployed: true,
      })
    ).toBe("501f6af0000");
  });
});

describe("isMarketingDeployed", () => {
  it("is true only when the Deploy Marketing job succeeded", () => {
    expect(
      isMarketingDeployed([
        { name: "Deploy Marketing", conclusion: "success" },
        { name: "Deploy Hospitality", conclusion: "success" },
      ])
    ).toBe(true);
  });

  it("is false when the Deploy Marketing job was skipped", () => {
    expect(
      isMarketingDeployed([
        { name: "Deploy Marketing", conclusion: "skipped" },
        { name: "Deploy Hospitality", conclusion: "success" },
      ])
    ).toBe(false);
  });

  it("is false when no job redeployed anything", () => {
    expect(isMarketingDeployed([])).toBe(false);
  });
});
