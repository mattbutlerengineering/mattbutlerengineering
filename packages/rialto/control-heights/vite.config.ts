import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: import.meta.dirname,
  server: { port: 5198, strictPort: true, host: "127.0.0.1" },
});
