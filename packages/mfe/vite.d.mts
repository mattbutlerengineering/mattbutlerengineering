import type { PluginOption, UserConfig } from "vite";
export const SENTRY_DEBUG_ID_ONLY: {
  release: { create: false; finalize: false; setCommits: false; inject: false };
  sourcemaps: { upload: false; delete: false };
  telemetry: false;
};
export function remoteConfig(
  options: {
    name: string;
    base: string;
    entry: string;
    plugins?: PluginOption[];
    emptyOutDir?: boolean;
  } & Partial<Pick<UserConfig, "resolve" | "define" | "css">>
): UserConfig;
