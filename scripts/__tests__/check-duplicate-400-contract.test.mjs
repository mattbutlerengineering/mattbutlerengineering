import { describe, it, expect } from "vitest";

import {
  findRoutesMissingUniqueConstraintCatch,
  formatFinding,
} from "../check-duplicate-400-contract.mjs";

describe("findRoutesMissingUniqueConstraintCatch", () => {
  it("flags a route that documents 400-on-duplicate but never catches it", () => {
    const routeFiles = [
      {
        file: "services/x/src/routes/widgets.ts",
        source: [
          "response: {",
          '  400: { description: "Invalid request body or slug already exists" },',
          "}",
          "async (request, reply) => {",
          "  const widget = await widgetService.create(request.body);",
          "  return reply.code(201).send({ data: widget });",
          "}",
        ].join("\n"),
      },
    ];
    expect(findRoutesMissingUniqueConstraintCatch(routeFiles)).toEqual([
      "services/x/src/routes/widgets.ts",
    ]);
  });

  it("passes a route that catches the unique-constraint error", () => {
    const routeFiles = [
      {
        file: "services/x/src/routes/widgets.ts",
        source: [
          "response: {",
          '  400: { description: "Invalid request body or slug already exists" },',
          "}",
          "try {",
          "  ...",
          "} catch (error) {",
          '  if (error.message.includes("Unique constraint")) return reply.code(400).send(...);',
          "}",
        ].join("\n"),
      },
    ];
    expect(findRoutesMissingUniqueConstraintCatch(routeFiles)).toEqual([]);
  });

  it("ignores a route with no duplicate-on-400 contract", () => {
    const routeFiles = [{ file: "services/x/src/routes/other.ts", source: "export const x = 1;" }];
    expect(findRoutesMissingUniqueConstraintCatch(routeFiles)).toEqual([]);
  });
});

describe("formatFinding", () => {
  it("names the unguarded file", () => {
    expect(formatFinding("services/x/src/routes/widgets.ts")).toContain(
      "services/x/src/routes/widgets.ts"
    );
  });
});

describe("this repository", () => {
  it("has no route documenting a 400-on-duplicate contract without the matching catch", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { root } = await import("../dep-graph-discovery.mjs");
    const { listSourceFiles } = await import("../check-date-validation-coverage.mjs");

    const routeFiles = readdirSync(join(root, "services"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((service) => {
        const routesDir = join(root, "services", service.name, "src", "routes");
        try {
          return listSourceFiles(routesDir);
        } catch {
          return [];
        }
      })
      .map((file) => ({ file, source: readFileSync(file, "utf-8") }));

    expect(findRoutesMissingUniqueConstraintCatch(routeFiles)).toEqual([]);
  });
});
