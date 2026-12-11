import { defineConfig } from "vite";

export default defineConfig({
  build: { target: "esnext", chunkSizeWarningLimit: 6000 },
  // The Zama SDK loads its own wasm files relative to its module, so it must not be pre-bundled.
  optimizeDeps: { exclude: ["@zama-fhe/relayer-sdk"], esbuildOptions: { target: "esnext" } },
  worker: { format: "es" },
});
