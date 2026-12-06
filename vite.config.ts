import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    nodePolyfills({
      globals: { Buffer: true, global: true, process: true },
      protocolImports: true,
    }),
  ],
  define: {
    "process.env": {},
  },
  optimizeDeps: {
    include: ["@pm-amm/sdk", "@anchor-lang/core", "@solana/web3.js", "@solana/spl-token"],
  },
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 2000,
  },
});
