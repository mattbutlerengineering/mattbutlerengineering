import { defineConfig } from "vite";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { sriPlugin } from "../../scripts/vite-plugin-sri.mjs";

export default defineConfig({
  base: "/_shell/",
  plugins: [sriPlugin()],
});
