import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
const backendTarget = `http://127.0.0.1:${process.env.BACKEND_PORT || 8000}`;
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ["recharts"],
          react: ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
  server: {
    port: Number(process.env.FRONTEND_PORT || 5173),
    strictPort: true,
    proxy: {
      "/api": { target: backendTarget, changeOrigin: true },
    },
  },
});
