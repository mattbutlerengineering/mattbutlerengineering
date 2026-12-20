import { asSchema } from "ai";
import type { ToolSet } from "ai";
import type { FastifyBaseLogger } from "fastify";
import type { GenToolMap } from "./gen-runner.js";
import type { GenSystemPromptInput } from "./gen-stream.js";

/** Characters one model call sends before any conversation: instructions plus active tool schemas. */
export async function genRequestSize(
  instructions: GenSystemPromptInput,
  tools: GenToolMap,
  activeNames: readonly string[]
): Promise<{ instructionChars: number; toolChars: number; toolCount: number }> {
  const active = activeNames.flatMap((name) => {
    const found = (tools as ToolSet)[name];
    return found ? [{ name, found }] : [];
  });
  const schemas = await Promise.all(
    active.map(async ({ name, found }) =>
      JSON.stringify({
        name,
        description: found.description,
        inputSchema: await asSchema(found.inputSchema).jsonSchema,
      })
    )
  );
  const instructionChars =
    typeof instructions === "string"
      ? instructions.length
      : instructions.staticPrefix.length + instructions.dynamicContext.length;
  return {
    instructionChars,
    toolChars: schemas.join("").length,
    toolCount: active.length,
  };
}

/** Logs the size once per run. A measuring failure is logged, never fails the request. */
export async function logGenRequestSize(
  log: FastifyBaseLogger,
  label: string,
  ...args: Parameters<typeof genRequestSize>
): Promise<void> {
  try {
    log.info(await genRequestSize(...args), `${label}: step 1 request size`);
  } catch (err) {
    log.warn({ err }, `${label}: step 1 request size unmeasured`);
  }
}
