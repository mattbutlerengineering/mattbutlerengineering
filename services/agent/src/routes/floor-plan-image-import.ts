import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { GEN_MODELS, logGenCost } from "./gen-stream.js";
import {
  proposeFloorPlanOps,
  type Op,
  type ProposalScope,
} from "./gen-agent-floor-plan-proposal.js";
import { failureLog, refusalOf, type ApiClient } from "./gen-tool-support.js";
import {
  failedGenCostMicroUsd,
  genCostMicroUsd,
  trackGenSpend,
} from "../services/gen-spend-ceiling.js";

/**
 * Floor plan image import (#10620, slice b). A photo or sketch of a room goes to a vision
 * model, which reads the tables off it; those become `add` ops for the SAME proposal path
 * the chat uses, so nothing is written here: the manager previews and applies as before.
 * The image lives in memory for one request and is never stored.
 */
export const IMPORT_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
/** Per-import dollar cap ($0.10) in micro-USD; an import that costs more is dropped. */
export const IMPORT_MAX_COST_MICRO_USD = 100_000;
/** Output cap sent to the vision client; bounds the worst case far below the dollar cap. */
export const IMPORT_MAX_OUTPUT_TOKENS = 2_048;
const COST_LABEL = "floor-plan image import cost log";

export const VisionTablesSchema = z.object({
  tables: z
    .array(
      z.object({
        name: z.string().min(1).max(50).optional(),
        seats: z.number().int().min(1).max(100),
        shape: z.enum(["rectangle", "circle", "square"]).optional(),
      })
    )
    .max(40),
});

export interface VisionResult {
  readonly tables: readonly VisionTable[];
  readonly usage: { readonly inputTokens?: number; readonly outputTokens?: number };
  readonly providerMetadata?: unknown;
}
export type VisionTable = z.infer<typeof VisionTablesSchema>["tables"][number];

/** Injected so tests (and a missing key) never touch a real model. */
export interface VisionClient {
  readTables(image: Uint8Array, mediaType: string, maxOutputTokens: number): Promise<VisionResult>;
}

export type ImportFailureCode =
  | "unsupported_type"
  | "too_large"
  | "empty"
  | "not_an_image"
  | "no_tables"
  | "over_cost_cap"
  | "unavailable"
  | "proposal_refused";

export type ImportResult =
  | {
      readonly ok: true;
      readonly proposal: Extract<
        Awaited<ReturnType<typeof proposeFloorPlanOps>>,
        { ok: true }
      >["proposal"];
    }
  | { readonly ok: false; readonly code: ImportFailureCode; readonly message: string };

const fail = (code: ImportFailureCode, message: string): ImportResult => ({
  ok: false,
  code,
  message,
});

/** The refusals that need no model or network: type, size and signature. */
export function checkImage(bytes: Uint8Array, mediaType: string): ImportResult | undefined {
  if (!(IMPORT_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
    return fail("unsupported_type", "Upload a PNG, JPEG or WebP image of the room.");
  }
  if (bytes.byteLength === 0) return fail("empty", "That file is empty. Choose another image.");
  if (bytes.byteLength > IMPORT_MAX_BYTES) {
    return fail("too_large", "That image is over 10 MB. Resize it or export a smaller copy.");
  }
  if (!hasSignature(bytes, mediaType)) {
    return fail(
      "not_an_image",
      "That file is not a PNG, JPEG or WebP image, whatever its name says. Export the room as one of those and upload it again."
    );
  }
  return undefined;
}

const startsWith = (bytes: Uint8Array, at: number, magic: readonly number[]) =>
  magic.every((byte, i) => bytes[at + i] === byte);

/** The file's own first bytes must match the declared type, not just the header. */
function hasSignature(bytes: Uint8Array, mediaType: string): boolean {
  if (mediaType === "image/png") {
    return startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }
  if (mediaType === "image/jpeg") return startsWith(bytes, 0, [0xff, 0xd8, 0xff]);
  // "RIFF", a 4-byte size, then "WEBP".
  return (
    startsWith(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  );
}

/**
 * The caller must be able to touch the plan before a model is paid to read for it: same
 * venue check as the proposal. A refusal (missing, forbidden) says why; a transient read
 * failure asks for a retry. Neither reaches the model or records spend.
 */
async function refuseUnopenablePlan(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId, floorPlanId }: ProposalScope
): Promise<ImportResult | undefined> {
  const noPlan = "No floor plan is open. Open the plan in the floor plan editor and upload again.";
  if (!venueId || !floorPlanId) return fail("proposal_refused", noPlan);
  try {
    const plan = await api.floorPlans.getById(floorPlanId);
    return plan.venueId === venueId ? undefined : fail("proposal_refused", noPlan);
  } catch (err) {
    const refusal = refusalOf(err);
    if (refusal) return fail("proposal_refused", refusal.detail);
    log.error({ ...failureLog(err), venueId }, "floor-plan image import: plan read failed");
    return fail("unavailable", "Couldn't load the floor plan. Nothing was changed. Try again.");
  }
}

export interface ImportRequest {
  readonly log: FastifyBaseLogger;
  readonly api: ApiClient;
  readonly vision: VisionClient;
  readonly userId?: string;
  readonly scope: ProposalScope;
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

/** Reads the image, then runs the tables through the shared proposal path. */
export async function importFloorPlanImage(req: ImportRequest): Promise<ImportResult> {
  const { log, api, vision, userId, scope, bytes, mediaType } = req;
  const invalid = checkImage(bytes, mediaType);
  if (invalid) return invalid;
  const notOpen = await refuseUnopenablePlan(log, api, scope);
  if (notOpen) return notOpen;

  let read: VisionResult;
  try {
    read = await vision.readTables(bytes, mediaType, IMPORT_MAX_OUTPUT_TOKENS);
  } catch (err) {
    log.error({ err, userId }, "floor-plan image import: vision call failed");
    // A failed call may still have been billed: charge the worst case, like the gen routes.
    await trackGenSpend(failedGenCostMicroUsd("anthropic"), log);
    return fail("unavailable", "Reading the image failed. Nothing was changed. Try again later.");
  }

  logGenCost(log, {
    ...(userId ? { userId } : {}),
    modelId: GEN_MODELS.anthropic,
    usage: read.usage,
    providerMetadata: read.providerMetadata,
    label: COST_LABEL,
  });
  const cost = genCostMicroUsd(read.usage, read.providerMetadata, "anthropic");
  await trackGenSpend(cost, log);
  if (cost > IMPORT_MAX_COST_MICRO_USD) {
    log.warn({ userId, costMicroUsd: cost }, "floor-plan image import: over the per-import cap");
    return fail(
      "over_cost_cap",
      "That image was too costly to read. Try a smaller or simpler one."
    );
  }
  if (read.tables.length === 0) {
    return fail(
      "no_tables",
      "No tables found in that image. Try a clearer, straight-on photo or sketch of the room."
    );
  }

  const ops: Op[] = read.tables.map((t) => ({ op: "add", ...t }));
  const result = await proposeFloorPlanOps(log, api, scope, ops);
  if ("ok" in result) return { ok: true, proposal: result.proposal };
  const message =
    "error" in result && result.error
      ? result.error
      : "Nothing to add: those tables are already on the plan.";
  return fail("proposal_refused", message);
}
