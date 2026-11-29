import path from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const protocolDir = path.resolve(__dirname, "../packages/protocol");

export default defineConfig({
  resolve: {
    alias: {
      "@filestream/protocol/constants": path.join(protocolDir, "constants.ts"),
      "@filestream/protocol/schemas": path.join(protocolDir, "schemas.ts"),
      "@filestream/protocol/signaling": path.join(protocolDir, "signaling.ts"),
      "@filestream/protocol/media": path.join(protocolDir, "media.ts"),
      "@filestream/protocol": path.join(protocolDir, "index.ts"),
      zod: path.resolve(__dirname, "node_modules/zod"),
    },
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
