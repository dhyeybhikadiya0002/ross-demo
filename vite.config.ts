import { resolve } from "node:path";
import { defineConfig } from "vite";

// Two pages: the operator's control panel (index.html) and the graphics output (output.html).
// base "./" lets the built site work from any folder, including GitHub Pages.
export default defineConfig({
  base: "./",
  build: { target: "es2022", rollupOptions: { input: { control: resolve(__dirname, "index.html"), output: resolve(__dirname, "output.html") } } },
  server: { proxy: { "/ws": { target: "ws://localhost:8090", ws: true } } },
  test: { globals: true },
});
