import { describe, expect, it } from "vitest";
import { APPROVAL_LABEL } from "../issue-author-trust.mjs";
import { checkPr } from "../pr-branch-trust.mjs";

describe("checkPr (#15032)", () => {
  const pr = (over = {}) => ({
    author_association: "NONE",
    user: { login: "stranger", type: "User" },
    base: { repo: { full_name: "acme/repo" } },
    head: { repo: { full_name: "acme/repo" } },
    ...over,
  });
  const read = (value) => checkPr(5, () => JSON.stringify(value));
  const fork = { head: { repo: { full_name: "stranger/repo", owner: { login: "stranger" } } } };

  it("clears a branch of this repository, which only writers can push", () => {
    expect(read(pr()).cleared).toBe(true);
  });

  it.each([
    ["an outsider's fork", pr(fork)],
    ["a past contributor's fork", pr({ ...fork, author_association: "CONTRIBUTOR" })],
    [
      "a branch in someone else's fork, opened by a trusted author",
      pr({ ...fork, author_association: "OWNER", user: { login: "acme", type: "User" } }),
    ],
    ["a deleted fork", pr({ head: { repo: null } })],
    ["an unreadable base", pr({ base: null, head: null })],
    [
      "an outsider's fork the owner approved, since they can still push to it",
      pr({ ...fork, labels: [{ name: APPROVAL_LABEL }] }),
    ],
  ])("holds %s", (_name, value) => {
    expect(read(value).cleared).toBe(false);
  });

  it("clears a fork owned by someone with write access", () => {
    expect(read(pr({ ...fork, author_association: "COLLABORATOR" })).cleared).toBe(true);
  });

  it("fails closed when GitHub cannot be read", () => {
    const gh = () => {
      throw new Error("HTTP 403");
    };
    expect(checkPr(5, gh)).toEqual({ cleared: false, reason: "lookup failed: HTTP 403" });
  });
});
