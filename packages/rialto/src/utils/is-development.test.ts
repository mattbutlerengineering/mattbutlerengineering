import { expect, it } from "vitest";
import { createServer, build, type Rollup } from "vite";

/** Browsers have no `process`; the consuming app's Vite must settle the check (#15108). */
const entry = "/src/utils/is-development.ts";
const shared = { configFile: false, logLevel: "silent" } as const;

async function evaluate(code: string): Promise<boolean> {
  const module = await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(`const process = undefined;\n${code}`)}`
  );
  return module.isDevelopment();
}

it("is true in a Vite dev server", async () => {
  const server = await createServer({
    ...shared,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const result = await server.transformRequest(entry);
    expect(await evaluate(result!.code)).toBe(true);
  } finally {
    await server.close();
  }
});

it("is false in a production build", async () => {
  const [output] = (await build({
    ...shared,
    mode: "production",
    define: { "process.env.NODE_ENV": '"production"' },
    build: { write: false, lib: { entry: `.${entry}`, formats: ["es"], fileName: "out" } },
  })) as Rollup.RollupOutput[];
  expect(await evaluate(output!.output[0].code)).toBe(false);
});
