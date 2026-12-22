import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5183,
    strictPort: true,
    watch: { ignored: ["**/data/**"] },
    proxy: {
      "/api": "http://127.0.0.1:8900",
      "/media": "http://127.0.0.1:8900",
    },
  },
  build: { outDir: "dist" },
});
