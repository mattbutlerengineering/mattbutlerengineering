import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import {
  SCHEMA_PATHS,
  evaluateCoverage,
  findUnindexedForeignKeys,
  parseModels,
} from "../check-prisma-index-coverage.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "check-prisma-index-coverage.mjs"
);

const PARENT = `model Parent {
  id String @id
}
`;

const schema = (child) => `${PARENT}\n${child}`;

const fkKeys = (text) => findUnindexedForeignKeys(parseModels(text)).map((f) => f.key);

describe("findUnindexedForeignKeys", () => {
  it("flags an unindexed FK with its model and field", () => {
    const text = schema(`model Child {
  id       String @id
  parentId String
  parent   Parent @relation(fields: [parentId], references: [id])
}`);
    expect(fkKeys(text)).toEqual(["Child.parentId"]);
  });

  it("passes an FK covered by @@index", () => {
    const text = schema(`model Child {
  id       String @id
  parentId String
  parent   Parent @relation(fields: [parentId], references: [id])

  @@index([parentId])
}`);
    expect(fkKeys(text)).toEqual([]);
  });

  it("passes an FK that is the leading column of a composite @@unique", () => {
    const text = schema(`model Child {
  id       String @id
  parentId String
  slug     String
  parent   Parent @relation(fields: [parentId], references: [id])

  @@unique([parentId, slug])
}`);
    expect(fkKeys(text)).toEqual([]);
  });

  it("flags an FK that is only a trailing column of a composite index", () => {
    const text = schema(`model Child {
  id       String @id
  parentId String
  slug     String
  parent   Parent @relation(fields: [parentId], references: [id])

  @@index([slug, parentId])
}`);
    expect(fkKeys(text)).toEqual(["Child.parentId"]);
  });

  it("passes an FK that is the field-level @id or @unique", () => {
    const text = schema(`model One {
  parentId String @id
  parent   Parent @relation(fields: [parentId], references: [id])
}

model Two {
  id       String @id
  parentId String @unique
  parent   Parent @relation(fields: [parentId], references: [id])
}`);
    expect(fkKeys(text)).toEqual([]);
  });

  it("passes an FK covered by a composite @@id and a map: argument", () => {
    const text = schema(`model Link {
  parentId String
  otherId  String
  parent   Parent @relation(fields: [parentId], references: [id])

  @@id([parentId, otherId], map: "link_pk")
}`);
    expect(fkKeys(text)).toEqual([]);
  });

  it("requires a composite FK to be covered as a unit", () => {
    const text = schema(`model Child {
  id String @id
  a  String
  b  String
  parent Parent @relation(fields: [a, b], references: [id, id])

  @@index([a])
}`);
    expect(fkKeys(text)).toEqual(["Child.a,b"]);
  });

  it("flags an unindexed venueId or tenantId with no relation", () => {
    const text = `model Booking {
  id       String @id
  venueId  String
  tenantId String
  @@index([tenantId])
}`;
    expect(fkKeys(text)).toEqual(["Booking.venueId"]);
  });

  it("ignores comments and the back-reference side of a relation", () => {
    const text = schema(`// parentId String @relation(fields: [parentId])
model Child {
  id String @id
  // not a field: parentId String
  parents Parent[] @relation("x")
}`);
    expect(fkKeys(text)).toEqual([]);
  });
});

describe("evaluateCoverage", () => {
  const gap = (service, key) => ({ service, key });

  it("passes when every gap is allowlisted", () => {
    const result = evaluateCoverage({
      gaps: [gap("services/a", "M.x")],
      allowlist: { "services/a": ["M.x"] },
      modelCount: 3,
    });
    expect(result.problems).toEqual([]);
  });

  it("fails a new unindexed FK in an already-allowlisted model", () => {
    const result = evaluateCoverage({
      gaps: [gap("services/a", "M.x"), gap("services/a", "M.y")],
      allowlist: { "services/a": ["M.x"] },
      modelCount: 3,
    });
    expect(result.problems).toEqual([expect.stringContaining("services/a M.y")]);
  });

  it("fails an allowlist entry that is now covered, until removed", () => {
    const result = evaluateCoverage({
      gaps: [],
      allowlist: { "services/a": ["M.x"] },
      modelCount: 3,
    });
    expect(result.problems).toEqual([expect.stringContaining("services/a M.x")]);
  });

  it("fails when zero models were parsed", () => {
    const result = evaluateCoverage({ gaps: [], allowlist: {}, modelCount: 0 });
    expect(result.problems).toEqual([expect.stringContaining("no models")]);
  });

  it("fails naming the one service that parses to zero models, even though the global total is non-zero", () => {
    const result = evaluateCoverage({
      gaps: [],
      allowlist: {},
      modelCount: 4,
      modelCountsByService: {
        "services/agent": 0,
        "services/reservations": 2,
        "services/users": 2,
      },
    });
    expect(result.problems).toEqual([expect.stringContaining("services/agent")]);
  });
});

describe("CLI", () => {
  const makeRoot = (childModel, allowlist) => {
    const root = mkdtempSync(join(tmpdir(), "prisma-idx-"));
    for (const path of SCHEMA_PATHS) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), schema(childModel));
    }
    writeFileSync(join(root, "allowlist.json"), JSON.stringify(allowlist));
    return root;
  };
  const run = (root) =>
    spawnSync("node", [SCRIPT, "--root", root, "--allowlist", join(root, "allowlist.json")], {
      encoding: "utf8",
    });

  const indexed = `model Child {
  id String @id
  parentId String
  parent Parent @relation(fields: [parentId], references: [id])
  @@index([parentId])
}`;
  const unindexed = indexed.replace("@@index([parentId])", "");

  it("exits 0 when all FKs are indexed", () => {
    expect(run(makeRoot(indexed, {})).status).toBe(0);
  });

  it("exits 1 naming service, model and field for an unindexed FK", () => {
    const result = run(makeRoot(unindexed, {}));
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("Child.parentId");
  });

  it("exits 1 when a schema file is missing (no vacuous pass)", () => {
    const root = mkdtempSync(join(tmpdir(), "prisma-idx-"));
    writeFileSync(join(root, "allowlist.json"), "{}");
    expect(run(root).status).toBe(1);
  });

  it("exits 1 naming the service whose schema parses to zero models, even when the other services parse cleanly", () => {
    const root = mkdtempSync(join(tmpdir(), "prisma-idx-"));
    for (const path of SCHEMA_PATHS) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), schema(indexed));
    }
    // services/agent's schema parses to zero models (no `model` block), while
    // the other two services still parse cleanly, so the global model count
    // stays non-zero and must not mask this service's vacuous pass.
    writeFileSync(join(root, SCHEMA_PATHS[0]), "// no models in this schema\n");
    writeFileSync(join(root, "allowlist.json"), "{}");
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("services/agent");
  });
});
