import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import {
  CHAT_RETENTION_DAYS,
  PURGE_BATCH_SIZE,
  purgeExpiredChats,
  startChatRetention,
} from "./chat-retention.js";
import type { ChatConversationRepository } from "./chat-conversation-repository.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-15T04:00:00Z");

const repoWith = (purgeExpired: ChatConversationRepository["purgeExpired"]) =>
  ({ purgeExpired }) as ChatConversationRepository;

describe("purgeExpiredChats", () => {
  it("purges what is older than 30 days, using the injected clock", async () => {
    expect(CHAT_RETENTION_DAYS).toBe(30);
    const purgeExpired = vi.fn(async () => 0);

    await purgeExpiredChats(repoWith(purgeExpired), NOW);

    expect(purgeExpired).toHaveBeenCalledWith(new Date(NOW.getTime() - 30 * DAY), PURGE_BATCH_SIZE);
  });

  it("keeps going in batches until a batch comes back short, and returns the total", async () => {
    const purgeExpired = vi
      .fn<ChatConversationRepository["purgeExpired"]>()
      .mockResolvedValueOnce(PURGE_BATCH_SIZE)
      .mockResolvedValueOnce(PURGE_BATCH_SIZE)
      .mockResolvedValueOnce(7);

    const total = await purgeExpiredChats(repoWith(purgeExpired), NOW);

    expect(total).toBe(PURGE_BATCH_SIZE * 2 + 7);
    expect(purgeExpired).toHaveBeenCalledTimes(3);
  });

  it("is idempotent: a second run with nothing expired deletes nothing", async () => {
    const purgeExpired = vi
      .fn<ChatConversationRepository["purgeExpired"]>()
      .mockResolvedValueOnce(3)
      .mockResolvedValue(0);
    const repo = repoWith(purgeExpired);

    expect(await purgeExpiredChats(repo, NOW)).toBe(3);
    expect(await purgeExpiredChats(repo, NOW)).toBe(0);
  });
});

describe("startChatRetention", () => {
  it("skips overlapping purge ticks while a previous run is still in flight", async () => {
    vi.useFakeTimers();
    try {
      let resolveFirst!: (count: number) => void;
      const purgeExpired = vi
        .fn<ChatConversationRepository["purgeExpired"]>()
        .mockImplementationOnce(
          () =>
            new Promise<number>((resolve) => {
              resolveFirst = resolve;
            })
        )
        .mockResolvedValue(0);
      const logger = { info: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;

      const handle = startChatRetention(logger, repoWith(purgeExpired), 1_000);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(purgeExpired).toHaveBeenCalledTimes(1);

      resolveFirst(0);
      await Promise.resolve();
      await Promise.resolve();

      await vi.advanceTimersByTimeAsync(1_000);
      expect(purgeExpired).toHaveBeenCalledTimes(2);

      handle.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
