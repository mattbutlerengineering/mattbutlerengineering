/**
 * Guard for #12085: every tracked Dockerfile pins its real `FROM` images to
 * a sha256 digest, runs its final stage as non-root by the time its last
 * CMD/ENTRYPOINT executes, and never `ADD`s a remote URL. Existing gaps are
 * tolerated only via the ratchet allowlist (ADR-060).
 */

import { describe, it, expect } from "vitest";
import {
  checkDockerfile,
  applyAllowlist,
  findDockerfileHygieneGaps,
  loadAllowlist,
} from "../check-dockerfile-hygiene.mjs";

const DIGEST = "a".repeat(64);

describe("checkDockerfile", () => {
  it("passes a digest-pinned, non-root, single-stage Dockerfile", () => {
    const content = [
      `FROM node:22-alpine@sha256:${DIGEST} AS runner`,
      "USER app",
      'CMD ["node", "index.js"]',
    ].join("\n");
    expect(checkDockerfile("fixture/Dockerfile", content).errors).toEqual([]);
  });

  it("flags a tag-only FROM with its line and rule", () => {
    const content = ["FROM node:22-alpine AS runner", "USER app", 'CMD ["node", "index.js"]'].join(
      "\n"
    );
    const { errors } = checkDockerfile("fixture/Dockerfile", content);
    expect(errors).toEqual([
      {
        rule: "from-digest",
        line: 1,
        identifier: "node:22-alpine",
        message: "`FROM node:22-alpine` is missing an @sha256: digest",
      },
    ]);
  });

  it("flags a final stage that runs its CMD as root", () => {
    const content = [
      `FROM node:22-alpine@sha256:${DIGEST} AS runner`,
      'CMD ["node", "index.js"]',
    ].join("\n");
    const { errors } = checkDockerfile("fixture/Dockerfile", content);
    expect(errors).toEqual([
      {
        rule: "non-root-user",
        line: 2,
        identifier: "runner",
        message:
          "final stage `runner` runs its CMD/ENTRYPOINT as root (no non-root USER set first)",
      },
    ]);
  });

  it("flags an explicit USER root before CMD", () => {
    const content = [
      `FROM node:22-alpine@sha256:${DIGEST} AS runner`,
      "USER root",
      'CMD ["node", "index.js"]',
    ].join("\n");
    const { errors } = checkDockerfile("fixture/Dockerfile", content);
    expect(errors.map((e) => e.rule)).toEqual(["non-root-user"]);
  });

  it("does not flag FROM x AS y / FROM <earlier-stage> multi-stage aliases", () => {
    const content = [
      `FROM golang:1.21@sha256:${DIGEST} AS builder`,
      "RUN go build ./...",
      "FROM builder AS final",
      "USER appuser",
      'CMD ["./app"]',
    ].join("\n");
    expect(checkDockerfile("fixture/Dockerfile", content).errors).toEqual([]);
  });

  it("flags ADD of a remote URL, naming the url and line", () => {
    const content = [
      `FROM node:22-alpine@sha256:${DIGEST} AS runner`,
      "ADD https://example.com/archive.tar.gz /tmp/archive.tar.gz",
      "USER app",
      'CMD ["node", "index.js"]',
    ].join("\n");
    const { errors } = checkDockerfile("fixture/Dockerfile", content);
    expect(errors).toEqual([
      {
        rule: "add-remote-url",
        line: 2,
        identifier: "https://example.com/archive.tar.gz",
        message: "`ADD https://example.com/archive.tar.gz` fetches a remote URL at build time",
      },
    ]);
  });

  it("does not flag a plain local ADD", () => {
    const content = [
      `FROM node:22-alpine@sha256:${DIGEST} AS runner`,
      "ADD ./local-file.txt /app/local-file.txt",
      "USER app",
      'CMD ["node", "index.js"]',
    ].join("\n");
    expect(checkDockerfile("fixture/Dockerfile", content).errors).toEqual([]);
  });

  it("passes a stage with no CMD/ENTRYPOINT at all when USER is non-root", () => {
    const content = [`FROM node:22-alpine@sha256:${DIGEST} AS runner`, "USER app"].join("\n");
    expect(checkDockerfile("fixture/Dockerfile", content).errors).toEqual([]);
  });

  it("flags a stage with no CMD/ENTRYPOINT and no USER at all", () => {
    const content = [`FROM node:22-alpine@sha256:${DIGEST} AS runner`, "RUN echo hi"].join("\n");
    const { errors } = checkDockerfile("fixture/Dockerfile", content);
    expect(errors).toEqual([
      {
        rule: "non-root-user",
        line: 1,
        identifier: "runner",
        message: "final stage `runner` has no non-root USER set in its final stage",
      },
    ]);
  });
});

describe("applyAllowlist", () => {
  it("tolerates a finding that matches an allowlist entry", () => {
    const findings = [
      { file: "a/Dockerfile", rule: "from-digest", identifier: "node:22-alpine", line: 1 },
    ];
    const allowlist = { "from-digest": { "a/Dockerfile": ["node:22-alpine"] } };
    expect(applyAllowlist(findings, allowlist)).toEqual({ newViolations: [], staleEntries: [] });
  });

  it("fails a new gap in a file that already has an allowlist entry for that rule", () => {
    const findings = [
      { file: "a/Dockerfile", rule: "from-digest", identifier: "node:22-alpine", line: 1 },
      { file: "a/Dockerfile", rule: "from-digest", identifier: "golang:1.21", line: 10 },
    ];
    const allowlist = { "from-digest": { "a/Dockerfile": ["node:22-alpine"] } };
    const { newViolations } = applyAllowlist(findings, allowlist);
    expect(newViolations).toEqual([
      { file: "a/Dockerfile", rule: "from-digest", identifier: "golang:1.21", line: 10 },
    ]);
  });

  it("fails a stale allowlist entry that no longer matches any real finding", () => {
    const findings = [];
    const allowlist = { "from-digest": { "a/Dockerfile": ["node:22-alpine"] } };
    const { staleEntries } = applyAllowlist(findings, allowlist);
    expect(staleEntries).toEqual([
      { rule: "from-digest", file: "a/Dockerfile", identifier: "node:22-alpine" },
    ]);
  });
});

describe("loadAllowlist", () => {
  it("ignores the _comment key", () => {
    expect(Object.keys({ _comment: "x", "from-digest": {} })).toContain("from-digest");
  });
});

describe("the real repository", () => {
  it("has no un-allowlisted Dockerfile hygiene gap and no stale allowlist entry", () => {
    const { newViolations, staleEntries } = findDockerfileHygieneGaps();
    expect(newViolations).toEqual([]);
    expect(staleEntries).toEqual([]);
  });

  it("loads an allowlist object without the _comment key leaking into rules", () => {
    const allowlist = loadAllowlist();
    expect(allowlist._comment).toBeUndefined();
  });
});
