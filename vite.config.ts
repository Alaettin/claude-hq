import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  root: "web",
  plugins: [react(), tailwind()],
  server: {
    host: "127.0.0.1",
    port: 5250,
    strictPort: true,
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.HQ_PORT ?? 3250}`, ws: true },
    },
  },
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
