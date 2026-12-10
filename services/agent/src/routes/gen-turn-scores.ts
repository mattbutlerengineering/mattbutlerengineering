import type { GenStreamEvent } from "./gen-runner.js";

/**
 * Automatic per-turn Langfuse scores (#11651). Each score is sent only when its
 * condition holds, so an uneventful turn costs no score units. Scores carry the
 * trace id and a 1 value only: no chat text leaves through this path.
 */

interface ScoreLog {
  warn(obj: unknown, msg?: string): void;
}

export interface TurnScorer {
  observe(event: GenStreamEvent): void;
  /** The primary provider failed and the fallback ran. */
  markFallback(): void;
  /** Posts the turn's scores. Never throws: a score failure must not fail a chat. */
  flush(traceId: string | undefined, log: ScoreLog): Promise<void>;
}

export function createTurnScorer(): TurnScorer {
  const names = new Set<string>();
  return {
    observe(event) {
      if (event.type === "tool_status" && event.status === "complete") {
        if (event.failed) names.add("tool-error");
        if (event.pending) names.add("held-for-confirmation");
      } else if (event.type === "form_patch") {
        names.add("form-completed");
      }
    },
    markFallback() {
      names.add("fallback-provider");
    },
    async flush(traceId, log) {
      const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
      const secretKey = process.env.LANGFUSE_SECRET_KEY;
      if (!publicKey || !secretKey || !traceId || names.size === 0) return;
      const base = (process.env.LANGFUSE_BASEURL ?? "https://cloud.langfuse.com").replace(
        /\/$/,
        ""
      );
      const authorization = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`;
      await Promise.all(
        [...names].map(async (name) => {
          try {
            const res = await fetch(`${base}/api/public/scores`, {
              method: "POST",
              headers: { Authorization: authorization, "Content-Type": "application/json" },
              body: JSON.stringify({ traceId, name, value: 1, dataType: "NUMERIC" }),
              signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) log.warn({ name, status: res.status }, "langfuse score rejected");
          } catch (err) {
            log.warn({ err, name }, "langfuse score failed");
          }
        })
      );
    },
  };
}
