import { readFileSync } from "node:fs";
import { load } from "js-yaml";

/** Parsed pnpm-workspace.yaml, where pnpm 11+ keeps overrides, patches and audit settings. */
export const readWorkspaceConfig = () =>
  load(readFileSync(new URL("../../../pnpm-workspace.yaml", import.meta.url), "utf8"));
