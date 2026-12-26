import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { readDesignRoutes } from "./design-routes.js";

const FIXTURE = `---
title: Fixture design
summary: A fixture summary.
origin: fixture
---

## Problem

p

## Approach

a

## Decisions

d

## Acceptance criteria

c
`;

describe("readDesignRoutes", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("gives each published design its own head metadata and skips the README", () => {
    dir = mkdtempSync(join(tmpdir(), "designs-"));
    writeFileSync(join(dir, "README.md"), "# Designs");
    writeFileSync(join(dir, "fixture-design.md"), FIXTURE);
    expect(readDesignRoutes(dir)).toEqual([
      {
        pattern: "/designs/fixture-design",
        title: "Fixture design — Designs — Matt Butler Engineering",
        description: "A fixture summary.",
      },
    ]);
  });
});
