import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_CONCURRENT_SANDBOXES,
  DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES,
  DEFAULT_SANDBOX_TIMEOUT_MS,
  QuickJsSandboxRunner,
  type CodeSandboxRunner,
} from "./code-sandbox-runner.js";

describe("QuickJsSandboxRunner", () => {
  const runner: CodeSandboxRunner = new QuickJsSandboxRunner();

  it("exports the PRD resource defaults (16 MB, 1000 ms, concurrency 3)", () => {
    expect(DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES).toBe(16 * 1024 * 1024);
    expect(DEFAULT_SANDBOX_TIMEOUT_MS).toBe(1_000);
    expect(DEFAULT_MAX_CONCURRENT_SANDBOXES).toBe(3);
  });

  it("executes async code against injected host functions and returns JSON data", async () => {
    const result = await runner.run(
      `
      const [a, b] = await Promise.all([host.get(20), host.get(22)]);
      return { total: a.value + b.value };
      `,
      {
        globals: {
          host: {
            get: async (n: unknown) => ({ value: Number(n) }),
          },
        },
      }
    );

    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ total: 42 });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("exposes zero network, filesystem, or Node.js globals", async () => {
    const result = await runner.run(`
      return {
        fetch: typeof fetch,
        process: typeof process,
        require: typeof require,
        fs: typeof fs,
        Buffer: typeof Buffer,
        globalProcess: typeof globalThis.process,
        globalFetch: typeof globalThis.fetch,
        globalRequire: typeof globalThis.require,
        globalFs: typeof globalThis.fs,
        setTimeout: typeof setTimeout,
        dynamicImportRejected: await (async () => {
          try {
            await import("node:fs");
            return false;
          } catch {
            return true;
          }
        })(),
      };
    `);

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({
      fetch: "undefined",
      process: "undefined",
      require: "undefined",
      fs: "undefined",
      Buffer: "undefined",
      globalProcess: "undefined",
      globalFetch: "undefined",
      globalRequire: "undefined",
      globalFs: "undefined",
      setTimeout: "undefined",
      dynamicImportRejected: true,
    });
  });

  it("aborts a synchronous infinite loop cleanly at the ~1s timeout", async () => {
    const started = Date.now();
    const result = await runner.run("while (true) {}", { timeoutMs: 1_000 });
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("timeout");
    expect(elapsed).toBeGreaterThanOrEqual(900);
    expect(elapsed).toBeLessThan(2_500);
  });

  it("aborts an asynchronous infinite loop cleanly at the timeout", async () => {
    const started = Date.now();
    const result = await runner.run("while (true) { await Promise.resolve(); }", {
      timeoutMs: 300,
    });
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("timeout");
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1_500);
  });

  it("aborts a memory bomb cleanly at 16 MB without crashing Node", async () => {
    const result = await runner.run(
      `
      const chunks = [];
      for (let i = 0; i < 1000; i++) {
        chunks.push(new Array(200000).fill("x"));
      }
      return chunks.length;
      `,
      { memoryLimitBytes: DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES, timeoutMs: 5_000 }
    );

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("memory_limit");
    // Single huge allocation is also blocked immediately by QuickJS setMemoryLimit.
    const singleShot = await runner.run("return new Uint8Array(20 * 1024 * 1024).length;", {
      memoryLimitBytes: DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES,
      timeoutMs: 2_000,
    });
    expect(singleShot.ok).toBe(false);
    expect(singleShot.error?.code).toBe("memory_limit");
    // Host process stays healthy and subsequent runs succeed cleanly.
    const followup = await runner.run("return 7 * 6;");
    expect(followup.ok).toBe(true);
    expect(followup.value).toBe(42);
  });

  it("propagates host errors cleanly into sandbox try/catch", async () => {
    const result = await runner.run(
      `
      try {
        await venue.fail();
        return { caught: false };
      } catch (err) {
        return { caught: true, message: String(err.message || err) };
      }
      `,
      {
        globals: {
          venue: {
            fail: async () => {
              throw new Error("Upstream 429 limit");
            },
          },
        },
      }
    );

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({
      caught: true,
      message: expect.stringContaining("Upstream 429 limit"),
    });
  });

  it("queues 10 simultaneous calls behind the 3-slot semaphore with peak RSS increase < 60 MB", async () => {
    const semaphoreRunner = new QuickJsSandboxRunner({ maxConcurrent: 3 });
    let inFlight = 0;
    let maxInFlight = 0;

    const baselineRss = process.memoryUsage().rss;
    let peakRss = baselineRss;

    const sampleRss = () => {
      const current = process.memoryUsage().rss;
      if (current > peakRss) peakRss = current;
    };

    const concurrencyTaskDelayMs = 40;
    const calls = Array.from({ length: 10 }, (_, idx) =>
      semaphoreRunner.run(
        `
        const data = await host.load(${idx});
        sample();
        const arr = new Array(5000).fill(data.id);
        return { id: data.id, count: arr.length };
        `,
        {
          globals: {
            host: {
              load: async (id: unknown) => {
                inFlight += 1;
                if (inFlight > maxInFlight) maxInFlight = inFlight;
                sampleRss();
                await new Promise((resolve) => setTimeout(resolve, concurrencyTaskDelayMs));
                sampleRss();
                inFlight -= 1;
                return { id };
              },
            },
            sample: async () => {
              sampleRss();
              return true;
            },
          },
        }
      )
    );

    const results = await Promise.all(calls);
    sampleRss();

    expect(results).toHaveLength(10);
    for (const [idx, res] of results.entries()) {
      expect(res.ok).toBe(true);
      expect(res.value).toEqual({ id: idx, count: 5000 });
    }
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);

    const rssIncreaseMb = (peakRss - baselineRss) / (1024 * 1024);
    expect(rssIncreaseMb).toBeLessThan(60);
  });

  it("disposes runtimes safely on repeated errors without failing subsequent calls", async () => {
    for (let i = 0; i < 8; i++) {
      const res = await runner.run("throw new Error('boom ' + " + i + ");");
      expect(res.ok).toBe(false);
      expect(res.error?.code).toBe("runtime_error");
      expect(res.error?.message).toContain(`boom ${i}`);
    }
    const ok = await runner.run("return 'alive';");
    expect(ok).toEqual(expect.objectContaining({ ok: true, value: "alive" }));
  });

  it("discards a poisoned WASM module after an unexpected trap and recovers cleanly", async () => {
    let calls = 0;
    const trapRunner = new QuickJsSandboxRunner({
      maxConcurrent: 1,
      poolInjectedModules: true,
      loadModule: async () => {
        calls += 1;
        const attempt = calls;
        if (attempt === 1) {
          return {
            newRuntime: () => {
              const RuntimeError = (
                globalThis as { WebAssembly?: { RuntimeError?: ErrorConstructor } }
              ).WebAssembly?.RuntimeError;
              throw RuntimeError
                ? new RuntimeError("memory access out of bounds")
                : new Error("RuntimeError: memory access out of bounds");
            },
          } as never;
        }
        const { getQuickJS } = await import("quickjs-emscripten");
        return getQuickJS();
      },
    });

    const first = await trapRunner.run("return 1;");
    expect(first.ok).toBe(false);
    expect(first.error?.code).toBe("runtime_error");

    const second = await trapRunner.run("return 42;");
    expect(second.ok).toBe(true);
    expect(second.value).toBe(42);
    expect(calls).toBe(2);

    // Healthy pooled module is reused on subsequent calls.
    const third = await trapRunner.run("return 99;");
    expect(third.ok).toBe(true);
    expect(third.value).toBe(99);
    expect(calls).toBe(2);
  });

  it("prevents a new caller from barging past a woken waiter and exceeding maxConcurrent", async () => {
    const { getQuickJS } = await import("quickjs-emscripten");
    const cachedModule = await getQuickJS();
    let active = 0;
    let maxActive = 0;
    let releaseFirstHost!: () => void;
    const firstHostGate = new Promise<void>((resolve) => {
      releaseFirstHost = resolve;
    });
    let releaseBAndC!: () => void;
    const bAndCGate = new Promise<void>((resolve) => {
      releaseBAndC = resolve;
    });
    let pC: Promise<Awaited<ReturnType<typeof bargingRunner.run>>> | undefined;
    let cScheduled!: () => void;
    const cStarted = new Promise<void>((resolve) => {
      cScheduled = resolve;
    });
    let loadCount = 0;

    const bargingRunner = new QuickJsSandboxRunner({
      maxConcurrent: 1,
      loadModule: async () => {
        loadCount += 1;
        const idx = loadCount;
        active += 1;
        if (active > maxActive) maxActive = active;
        if (idx >= 2) {
          await bAndCGate;
        }
        return {
          ...cachedModule,
          newRuntime: () => {
            const rt = cachedModule.newRuntime();
            const originalDispose = rt.dispose.bind(rt);
            rt.dispose = () => {
              active -= 1;
              if (idx === 1) {
                // Runs inside finally right before semaphore.release():
                // C's microtask executes strictly ahead of woken waiter B's resumption.
                queueMicrotask(() => {
                  pC = bargingRunner.run("return 'C';");
                  cScheduled();
                });
              }
              return originalDispose();
            };
            return rt;
          },
        } as never;
      },
    });

    const pA = bargingRunner.run("return await host.wait();", {
      globals: {
        host: {
          wait: async () => {
            await firstHostGate;
            return "A";
          },
        },
      },
    });

    // Queue B behind A (A holds the single slot).
    const queueSettleMs = 10;
    const overlapWindowMs = 20;
    const pB = bargingRunner.run("return 'B';");
    await new Promise((resolve) => setTimeout(resolve, queueSettleMs));

    releaseFirstHost();
    await cStarted;
    await new Promise((resolve) => setTimeout(resolve, overlapWindowMs));
    releaseBAndC();

    const [resA, resB] = await Promise.all([pA, pB]);
    const resC = await pC!;
    expect(resA).toMatchObject({ ok: true, value: "A" });
    expect(resB).toMatchObject({ ok: true, value: "B" });
    expect(resC).toMatchObject({ ok: true, value: "C" });
    expect(maxActive).toBe(1);
  });

  it("aborts a queued caller immediately without leaking a semaphore slot", async () => {
    const { getQuickJS } = await import("quickjs-emscripten");
    const cachedModule = await getQuickJS();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    const abortRunner = new QuickJsSandboxRunner({
      maxConcurrent: 1,
      loadModule: async () => cachedModule,
    });

    const pA = abortRunner.run("return await host.wait();", {
      globals: {
        host: {
          wait: async () => {
            firstEntered();
            await firstGate;
            return "A";
          },
        },
      },
    });
    await firstStarted;

    const controllerB = new AbortController();
    const pB = abortRunner.run("return 'B';", { signal: controllerB.signal });
    await Promise.resolve();
    controllerB.abort();

    const abortCheckMs = 50;
    const outcomeB = await Promise.race([
      pB,
      new Promise<"still_waiting">((resolve) =>
        setTimeout(() => resolve("still_waiting"), abortCheckMs)
      ),
    ]);
    expect(outcomeB).not.toBe("still_waiting");
    expect(outcomeB).toMatchObject({ ok: false, error: { code: "aborted" } });

    releaseFirst();
    const outcomeA = await pA;
    expect(outcomeA).toMatchObject({ ok: true, value: "A" });

    // Slot was not leaked: a follow-up call still runs.
    const outcomeC = await abortRunner.run("return 'C';");
    expect(outcomeC).toMatchObject({ ok: true, value: "C" });
  });
});
