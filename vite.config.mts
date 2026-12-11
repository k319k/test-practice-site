import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { voidReact } from "@void/react/plugin";

export default defineConfig({
  plugins: [voidPlugin(), voidReact()],
  build: {
    target: "es2020",
    cssCodeSplit: false,
    assetsInlineLimit: 65536,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
