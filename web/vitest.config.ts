import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/ai/AiClient.test.ts"],
  },
});
