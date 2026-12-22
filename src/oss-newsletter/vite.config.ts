import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Builds the admin app into dist/app, which the admin worker serves.
export default defineConfig({
  root: "src/app",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src/app", import.meta.url)) } },
  build: { outDir: "../../dist/app", emptyOutDir: true },
});
