/**
 * Harness for the floor plan image import spike (#11669, part of #10620). Runs a
 * directory of room images through a `VisionClient` and reports tables found and
 * cost. Not wired to any route. `floor-plan-image-spike.live.test.ts` is the only
 * caller that passes a real model.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { NoObjectGeneratedError } from "ai";
import {
  checkImage,
  IMPORT_MAX_COST_MICRO_USD,
  IMPORT_MAX_OUTPUT_TOKENS,
  type VisionClient,
} from "./floor-plan-image-import.js";
import { genCostMicroUsd } from "../services/gen-spend-ceiling.js";
import { GEN_MODELS } from "./gen-stream.js";

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export interface SpikeRow {
  readonly file: string;
  /** `null` when the image was not read. */
  readonly tables: number | null;
  /** `null` when no usage came back; a failed call may still have been billed. */
  readonly costMicroUsd: number | null;
  readonly overCap: boolean;
  readonly note: string;
}

export interface SpikeRun {
  readonly rows: readonly SpikeRow[];
  readonly ignored: readonly string[];
}

/** The live run costs money, so only the explicit flag turns it on. */
export function spikeEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.RUN_FLOOR_PLAN_SPIKE === "1";
}

const mediaTypeFor = (file: string): string | undefined =>
  MEDIA_TYPES[file.slice(file.lastIndexOf(".") + 1).toLowerCase()];

const unread = (file: string, note: string): SpikeRow => ({
  file,
  tables: null,
  costMicroUsd: null,
  overCap: false,
  note,
});

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const priced = (
  usage: Parameters<typeof genCostMicroUsd>[0],
  providerMetadata?: unknown
): Pick<SpikeRow, "costMicroUsd" | "overCap"> => {
  const cost = genCostMicroUsd(usage, providerMetadata, "anthropic");
  return { costMicroUsd: cost, overCap: cost > IMPORT_MAX_COST_MICRO_USD };
};

/** An answer that did not parse was still billed, and its error says for how much. */
function failedCall(file: string, err: unknown): SpikeRow {
  const row = unread(file, `model call failed: ${reasonOf(err)}`);
  if (!NoObjectGeneratedError.isInstance(err) || !err.usage) return row;
  return { ...row, ...priced(err.usage) };
}

/** One image through the model, after the same file checks the import route makes. */
export async function runSpikeImage(
  file: string,
  bytes: Uint8Array,
  vision: VisionClient
): Promise<SpikeRow> {
  const mediaType = mediaTypeFor(file) ?? "";
  const refused = checkImage(bytes, mediaType);
  if (refused && !refused.ok) return unread(file, refused.message);
  try {
    const read = await vision.readTables(bytes, mediaType, IMPORT_MAX_OUTPUT_TOKENS);
    return {
      file,
      tables: read.tables.length,
      ...priced(read.usage, read.providerMetadata),
      note: "",
    };
  } catch (err) {
    // One bad image must not lose the rows already paid for.
    return failedCall(file, err);
  }
}

async function runSpikeFile(dir: string, file: string, vision: VisionClient): Promise<SpikeRow> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(dir, file));
  } catch (err) {
    return unread(file, `could not read the file: ${reasonOf(err)}`);
  }
  return runSpikeImage(file, bytes, vision);
}

/** Every PNG, JPEG or WebP file in `dir`, one at a time, in name order. */
export async function runSpike(dir: string, vision: VisionClient): Promise<SpikeRun> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    // A link that leads nowhere gets an unread row rather than vanishing.
    .filter((e) => (e.isFile() || e.isSymbolicLink()) && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
  const images = files.filter((f) => mediaTypeFor(f));
  if (images.length === 0) throw new Error(`No PNG, JPEG or WebP files in ${dir}`);
  const rows: SpikeRow[] = [];
  for (const file of images) {
    rows.push(await runSpikeFile(dir, file, vision));
  }
  return { rows, ignored: files.filter((f) => !mediaTypeFor(f)) };
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|");

function formatRow(row: SpikeRow): string {
  const cost = row.costMicroUsd === null ? "unknown" : (row.costMicroUsd / 1_000_000).toFixed(6);
  const flag = row.costMicroUsd === null ? "-" : row.overCap ? "YES" : "no";
  // The two blank cells are the Owner's: tables fixed by hand, and minutes.
  return `| ${cell(row.file)} | ${row.tables ?? "-"} |  |  | ${cost} | ${flag} | ${cell(row.note)} |`;
}

/** A markdown table to paste into the breakdown's Notes. */
export function formatSpikeReport(rows: readonly SpikeRow[], ignored: readonly string[]): string {
  const over = rows.filter((r) => r.overCap).map((r) => r.file);
  return [
    "| Image | Tables found | Tables fixed by hand | Minutes | Cost (USD) | Over $0.10 cap | Note |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(formatRow),
    "",
    `Model: ${GEN_MODELS.anthropic}`,
    ...(over.length > 0 ? [`Over the cap: ${over.join(", ")}`] : []),
    ...(ignored.length > 0 ? [`Ignored (not PNG, JPEG or WebP): ${ignored.join(", ")}`] : []),
  ].join("\n");
}
