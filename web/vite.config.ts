import { defineConfig, searchForWorkspaceRoot } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5173,
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), resolve(process.cwd(), "../assets")],
    },
    proxy: {
      "/api": {
        target: process.env.DRAW_LOVE_API_TARGET ?? "http://127.0.0.1:57417",
        changeOrigin: false,
      },
    },
  },
});
