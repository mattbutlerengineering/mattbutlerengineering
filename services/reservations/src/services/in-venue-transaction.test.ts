import { describe, expect, it, vi } from "vitest";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** A client whose one transaction logs every statement, in order, into `log`. */
function recordingClient(log: string[] = []) {
  const tx = {
    $executeRawUnsafe: vi.fn(async (query: string) => {
      log.push(query);
      return 0;
    }),
    $executeRaw: vi.fn(async (query: TemplateStringsArray, ...values: unknown[]) => {
      log.push(`${query.join("?")} <- ${values.join(",")}`);
      return 0;
    }),
  };
  const $transaction = vi.fn(async (callback: (t: unknown) => Promise<unknown>) => callback(tx));
  return { client: { $transaction } as never, $transaction, tx, log };
}

describe("inVenueTransaction", () => {
  it("assumes the app role and sets the venue before the work runs, on the same tx", async () => {
    const { client, tx, log } = recordingClient();

    await inVenueTransaction(client, "venue-1", async (workTx) => {
      expect(workTx).toBe(tx);
      log.push("work");
    });

    expect(log).toEqual([
      'SET LOCAL ROLE "app_reservations"',
      "SELECT set_config('app.venue_id', ?, true) <- venue-1",
      "work",
    ]);
  });

  it("returns what the work returns", async () => {
    const { client } = recordingClient();

    await expect(inVenueTransaction(client, "venue-1", async () => 42)).resolves.toBe(42);
  });

  it.each([null, undefined])(
    "still assumes the app role and sets no venue when the id is %s (default-deny)",
    async (venueId) => {
      const { client, log } = recordingClient();

      await inVenueTransaction(client, venueId, async () => {
        log.push("work");
      });

      expect(log).toEqual(['SET LOCAL ROLE "app_reservations"', "work"]);
    }
  );

  it("passes isolation level, timeout and maxWait through unchanged", async () => {
    const { client, $transaction } = recordingClient();
    const options = { isolationLevel: "Serializable", timeout: 30_000, maxWait: 5_000 } as const;

    await inVenueTransaction(client, "venue-1", async () => null, options);

    expect($transaction).toHaveBeenCalledWith(expect.any(Function), options);
  });

  it("gives $transaction no options of its own when the caller passes none", async () => {
    const { client, $transaction } = recordingClient();

    await inVenueTransaction(client, "venue-1", async () => null);

    expect($transaction).toHaveBeenCalledWith(expect.any(Function), undefined);
  });

  it("never runs the work when the context cannot be set", async () => {
    const { client, tx } = recordingClient();
    tx.$executeRaw.mockRejectedValueOnce(new Error("set_config failed"));
    const work = vi.fn(async () => null);

    await expect(inVenueTransaction(client, "venue-1", work)).rejects.toThrow("set_config failed");
    expect(work).not.toHaveBeenCalled();
  });

  it("rejects with the work's error so the transaction rolls back", async () => {
    const { client } = recordingClient();

    await expect(
      inVenueTransaction(client, "venue-1", async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
  });
});
