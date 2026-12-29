import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { remoteConfig } from "@mbe/mfe/vite";

export default defineConfig(
  remoteConfig({
    name: "mbe_nav",
    base: "/_nav/",
    entry: "./src/mount.tsx",
    plugins: [react()],
    emptyOutDir: true,
  })
);
