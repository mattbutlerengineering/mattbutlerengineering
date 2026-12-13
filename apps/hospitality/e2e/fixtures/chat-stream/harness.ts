import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

/**
 * Scripted-stream harness for chat UI tests (#11915). A recording is a JSON file of the
 * NDJSON lines the agent endpoint sends, plus how the reply ends. One shared fixture feeds
 * both the component tests (`scriptedChatStream`, a `ChatStreamFn`) and the Playwright
 * specs (`routeChatStream`, `page.route` on the chat endpoint). No model is called.
 */

export interface ChatRecording {
  description: string;
  /** NDJSON lines, in order. */
  lines: readonly Record<string, unknown>[];
  /**
   * `complete` ends the reply cleanly. `drop` loses the connection after `lines`: a
   * component test throws mid-stream; Playwright cannot truncate a fulfilled body, so
   * `routeChatStream` aborts the request and sends none of `lines`.
   */
  ending: "complete" | "drop";
}

const RECORDINGS_DIR = join(dirname(fileURLToPath(import.meta.url)), "recordings");

/** Reads `recordings/<name>.json`, which sits next to the specs that use it. */
export function loadRecording(name: string): ChatRecording {
  const parsed = JSON.parse(
    readFileSync(join(RECORDINGS_DIR, `${name}.json`), "utf8")
  ) as Partial<ChatRecording>;
  if (!Array.isArray(parsed.lines) || (parsed.ending !== "complete" && parsed.ending !== "drop")) {
    throw new Error(`Recording "${name}" needs a lines array and ending complete|drop`);
  }
  return parsed as ChatRecording;
}

export function toNdjson(recording: ChatRecording): string {
  return recording.lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

/** The recording for the nth request: the last one repeats once the script runs out. */
function nth(script: readonly ChatRecording[], index: number): ChatRecording {
  const recording = script[Math.min(index, script.length - 1)];
  if (!recording) throw new Error("A chat script needs at least one recording");
  return recording;
}

/** A `ChatStreamFn` that replays one recording per request. Read `requests` for the bodies. */
export function scriptedChatStream(script: readonly ChatRecording[]) {
  const requests: { body: unknown }[] = [];
  const stream = (request: { body: unknown }): AsyncIterable<unknown> => {
    const recording = nth(script, requests.length);
    requests.push({ body: request.body });
    return (async function* () {
      yield* recording.lines;
      if (recording.ending === "drop") throw new Error("network connection lost");
    })();
  };
  return { stream, requests };
}

/** Answers `POST /api/gen/agent` with one recording per request; returns the parsed bodies. */
export async function routeChatStream(
  page: Page,
  script: readonly ChatRecording[]
): Promise<unknown[]> {
  const bodies: unknown[] = [];
  await page.route("**/api/gen/agent", async (route) => {
    const recording = nth(script, bodies.length);
    bodies.push(route.request().postDataJSON());
    if (recording.ending === "drop") return route.abort("connectionreset");
    return route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: toNdjson(recording),
    });
  });
  return bodies;
}
