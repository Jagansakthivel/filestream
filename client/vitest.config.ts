import path from "node:path";
import { defineConfig } from "vitest/config";

const protocolDir = path.resolve(import.meta.dirname, "../packages/protocol");

export default defineConfig({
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
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
