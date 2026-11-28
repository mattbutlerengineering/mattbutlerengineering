import { describe, expect, it } from "vitest";
import {
  GUEST_PATH_LABEL,
  classifyFailure,
  decideGuestPathIssueActions,
  keyMarker,
} from "../guest-path-issue.mjs";

const NOW = new Date("2026-11-28T08:00:00Z");
const failed = (...failures) => ({ ok: false, failures });
const open = (number, key) => ({ number, title: `t${number}`, body: `x\n${keyMarker(key)}\ny` });

describe("classifyFailure", () => {
  it("keys on route plus failure shape", () => {
    expect(classifyFailure("dates: HTTP 401").key).toBe("dates:http-401");
    expect(classifyFailure("slots: HTTP 404").key).toBe("slots:http-404");
    expect(classifyFailure("slots: timed out after 10000ms").key).toBe("slots:timeout");
    expect(classifyFailure("dates: empty body").key).toBe("dates:empty-body");
    expect(classifyFailure("dates: body is not JSON").key).toBe("dates:not-json");
    expect(classifyFailure("dates: body has no data array").key).toBe("dates:no-data-array");
    expect(classifyFailure("dates: no open date in the next 14 days").key).toBe(
      "dates:no-open-date"
    );
    expect(classifyFailure("dates: fetch failed").key).toBe("dates:network-error");
  });

  it("falls back to an unknown key for an unparseable failure", () => {
    expect(classifyFailure("???").key).toBe("check:unknown");
  });
});

describe("decideGuestPathIssueActions", () => {
  it("first failure creates one issue quoting route, status and reason", () => {
    const actions = decideGuestPathIssueActions({
      result: failed("dates: HTTP 401"),
      openIssues: [],
      now: NOW,
    });
    expect(actions).toHaveLength(1);
    const [a] = actions;
    expect(a.type).toBe("create");
    expect(a.key).toBe("dates:http-401");
    expect(a.body).toContain(keyMarker("dates:http-401"));
    expect(a.body).toContain("dates: HTTP 401");
    expect(a.body).toContain('"ok":false');
    expect(a.title).toContain("dates");
    expect(a.title).toContain("HTTP 401");
  });

  it("repeat failure with the same key comments on the open issue only", () => {
    const actions = decideGuestPathIssueActions({
      result: failed("dates: HTTP 401"),
      openIssues: [open(7, "dates:http-401")],
      now: NOW,
    });
    expect(actions).toEqual([
      expect.objectContaining({ type: "comment", number: 7, key: "dates:http-401" }),
    ]);
  });

  it("a different failure shape opens a separate issue", () => {
    const actions = decideGuestPathIssueActions({
      result: failed("dates: HTTP 404"),
      openIssues: [open(7, "dates:http-401")],
      now: NOW,
    });
    expect(actions.map((a) => a.type)).toEqual(["create"]);
  });

  it("never keys on run id or sha: the same failure on another run matches", () => {
    const a = decideGuestPathIssueActions({
      result: failed("slots: HTTP 400"),
      openIssues: [],
      now: NOW,
      runUrl: "https://example/runs/1",
    })[0];
    const b = decideGuestPathIssueActions({
      result: failed("slots: HTTP 400"),
      openIssues: [{ number: 3, title: a.title, body: a.body }],
      now: new Date("2026-11-29T08:00:00Z"),
      runUrl: "https://example/runs/2",
    });
    expect(b[0]).toEqual(expect.objectContaining({ type: "comment", number: 3 }));
  });

  it("recovery closes every open issue", () => {
    const actions = decideGuestPathIssueActions({
      result: { ok: true, failures: [], date: "2026-11-29", slotCount: 4 },
      openIssues: [open(7, "dates:http-401"), open(8, "slots:timeout")],
      now: NOW,
    });
    expect(actions.map((a) => [a.type, a.number])).toEqual([
      ["close", 7],
      ["close", 8],
    ]);
  });

  it("a pass with nothing open is a noop", () => {
    expect(
      decideGuestPathIssueActions({ result: { ok: true, failures: [] }, openIssues: [], now: NOW })
    ).toEqual([]);
  });

  it("a missing result (script crashed) files a check:unknown issue instead of closing", () => {
    const actions = decideGuestPathIssueActions({
      result: null,
      openIssues: [open(7, "dates:http-401")],
      now: NOW,
    });
    expect(actions.map((a) => [a.type, a.key])).toEqual([["create", "check:unknown"]]);
  });

  it("dedupes repeated keys within one result", () => {
    const actions = decideGuestPathIssueActions({
      result: failed("dates: HTTP 401", "dates: HTTP 401"),
      openIssues: [],
      now: NOW,
    });
    expect(actions).toHaveLength(1);
  });

  it("exports the label used to find open issues", () => {
    expect(GUEST_PATH_LABEL).toBe("auto-guest-path");
  });
});
