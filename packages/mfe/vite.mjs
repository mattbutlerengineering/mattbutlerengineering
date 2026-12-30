/**
 * The second Vite build of each microfrontend (#14915, ADR-084): a module
 * federation remote exposing `./mount`, written beside the standalone build
 * under `dist/mfe/`. The standalone build is not changed by it.
 */
import { federation } from "@module-federation/vite";

/** Debug IDs in the bundle; upload and map deletion run after the build, as for the site. */
export const SENTRY_DEBUG_ID_ONLY = {
  release: { create: false, finalize: false, setCommits: false, inject: false },
  sourcemaps: { upload: false, delete: false },
  telemetry: false,
};

/** Stable names, so the shell can link the stylesheet without reading a manifest. */
const REMOTE_ENTRY = "mfe/remoteEntry.js";
const REMOTE_STYLESHEET = "mfe/style.css";

export function remoteConfig({ name, base, entry, plugins = [], emptyOutDir = false, ...rest }) {
  return {
    ...rest,
    base,
    publicDir: false,
    plugins: [
      ...plugins,
      federation({
        name,
        filename: REMOTE_ENTRY,
        exposes: { "./mount": entry },
        // Nothing is shared: every remote mounts its own React root (ADR-084).
        shared: {},
        dts: false,
      }),
    ],
    build: {
      target: "esnext",
      sourcemap: "hidden",
      emptyOutDir,
      cssCodeSplit: false,
      rollupOptions: {
        input: entry,
        output: {
          entryFileNames: "mfe/assets/[name]-[hash].js",
          chunkFileNames: "mfe/assets/[name]-[hash].js",
          assetFileNames: (info) =>
            info.names?.some((n) => n.endsWith(".css"))
              ? REMOTE_STYLESHEET
              : "mfe/assets/[name]-[hash][extname]",
        },
      },
    },
  };
}
