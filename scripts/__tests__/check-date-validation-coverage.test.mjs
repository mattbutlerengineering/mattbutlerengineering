import { describe, it, expect } from "vitest";

import {
  findBareDateRegexSchemaNames,
  findUnguardedRouteFiles,
  formatFinding,
} from "../check-date-validation-coverage.mjs";

describe("findBareDateRegexSchemaNames", () => {
  it("flags a schema whose field is checked only by the bare YYYY-MM-DD regex", () => {
    const source = [
      "export const OtherSchema = z.object({",
      "  name: z.string(),",
      "});",
      "",
      "export const ListThingsQuerySchema = z.object({",
      "  serviceDate: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),",
      "});",
    ].join("\n");

    expect(findBareDateRegexSchemaNames([{ file: "f.ts", source }])).toEqual(
      new Set(["ListThingsQuerySchema"])
    );
  });

  it("does not flag a schema with no date-shaped field", () => {
    const source = "export const NameSchema = z.object({ name: z.string() });";
    expect(findBareDateRegexSchemaNames([{ file: "f.ts", source }])).toEqual(new Set());
  });
});

describe("findUnguardedRouteFiles", () => {
  const schemaNames = new Set(["ListThingsQuerySchema"]);

  it("flags a route that uses the schema and never calls validateDateString", () => {
    const routeFiles = [
      {
        file: "services/x/src/routes/things.ts",
        source:
          'import { ListThingsQuerySchema } from "@mbe/types";\nListThingsQuerySchema.safeParse(q);',
      },
    ];
    expect(findUnguardedRouteFiles(routeFiles, schemaNames)).toEqual([
      "services/x/src/routes/things.ts",
    ]);
  });

  it("passes a route that validates with validateDateString", () => {
    const routeFiles = [
      {
        file: "services/x/src/routes/things.ts",
        source:
          'import { validateDateString } from "@mbe/database";\nimport { ListThingsQuerySchema } from "@mbe/types";\nvalidateDateString(parsed.data.serviceDate);',
      },
    ];
    expect(findUnguardedRouteFiles(routeFiles, schemaNames)).toEqual([]);
  });

  it("ignores a route that never references the flagged schema", () => {
    const routeFiles = [
      { file: "services/x/src/routes/unrelated.ts", source: "export const x = 1;" },
    ];
    expect(findUnguardedRouteFiles(routeFiles, schemaNames)).toEqual([]);
  });
});

describe("formatFinding", () => {
  it("names the unguarded file", () => {
    expect(formatFinding("services/x/src/routes/things.ts")).toContain(
      "services/x/src/routes/things.ts"
    );
  });
});

describe("this repository", () => {
  it("has no route using a bare-date-regex schema without validateDateString", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { root } = await import("../dep-graph-discovery.mjs");
    const { listSourceFiles } = await import("../check-date-validation-coverage.mjs");

    const schemaDir = join(root, "packages/types/src/schemas");
    const schemaFiles = listSourceFiles(schemaDir).map((file) => ({
      file,
      source: readFileSync(file, "utf-8"),
    }));
    const schemaNames = findBareDateRegexSchemaNames(schemaFiles);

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

    expect(findUnguardedRouteFiles(routeFiles, schemaNames)).toEqual([]);
  });
});
