import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/",
  publicDir: false,
  plugins: [tailwindcss(), react()],
  build: {
    outDir: resolve(process.cwd(), "public"),
    emptyOutDir: false,
    assetsDir: "gas-app/assets",
    cssCodeSplit: false,
    assetsInlineLimit: 1_000_000,
    target: "es2020",
    rollupOptions: {
      input: resolve(process.cwd(), "gas-app/index.html"),
    },
  },
});
