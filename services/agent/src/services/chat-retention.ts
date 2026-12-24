import type { FastifyBaseLogger } from "fastify";
import {
  prismaChatConversationRepository,
  type ChatConversationRepository,
} from "./chat-conversation-repository.js";

/** Stored chat conversations expire this many days after their last update (Owner decision, #12035). */
export const CHAT_RETENTION_DAYS = 30;
export const PURGE_BATCH_SIZE = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Deletes every conversation untouched for `CHAT_RETENTION_DAYS`, in bounded batches, and returns
 * how many went. Idempotent: a run with nothing expired deletes nothing.
 */
export async function purgeExpiredChats(
  repo: ChatConversationRepository,
  now: Date
): Promise<number> {
  const cutoff = new Date(now.getTime() - CHAT_RETENTION_DAYS * DAY_MS);
  let total = 0;
  for (;;) {
    const removed = await repo.purgeExpired(cutoff, PURGE_BATCH_SIZE);
    total += removed;
    if (removed < PURGE_BATCH_SIZE) return total;
  }
}

/**
 * Runs the purge on an interval. Errors are logged by count and never thrown; the timer is
 * unref'd so it cannot hold the process open. Logs only counts, never titles or text.
 */
export function startChatRetention(
  logger: FastifyBaseLogger,
  repo: ChatConversationRepository = prismaChatConversationRepository,
  everyMs: number = RUN_EVERY_MS
): { stop(): void } {
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const count = await purgeExpiredChats(repo, new Date());
      if (count > 0) logger.info({ count }, "[chat-retention] expired conversations deleted");
    } catch (error) {
      logger.error({ err: error }, "[chat-retention] purge failed");
    } finally {
      running = false;
    }
  };
  const handle = setInterval(() => void run(), everyMs);
  handle.unref();
  void run();
  return { stop: () => clearInterval(handle) };
}
