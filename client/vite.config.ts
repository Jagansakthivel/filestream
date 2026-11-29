import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const protocolDir = path.resolve(import.meta.dirname, "../packages/protocol");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5182,
    strictPort: true,
  },
  preview: {
    port: 5182,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@filestream/protocol/constants": path.join(protocolDir, "constants.ts"),
      "@filestream/protocol/schemas": path.join(protocolDir, "schemas.ts"),
      "@filestream/protocol/signaling": path.join(protocolDir, "signaling.ts"),
      "@filestream/protocol/media": path.join(protocolDir, "media.ts"),
      "@filestream/protocol": path.join(protocolDir, "index.ts"),
      zod: path.resolve(import.meta.dirname, "node_modules/zod"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
        harness: path.resolve(import.meta.dirname, "harness.html"),
        devHarness: path.resolve(import.meta.dirname, "dev-harness.html"),
      },
    },
  },
});
