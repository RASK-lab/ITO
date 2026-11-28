import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],

  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,

    proxy: {
      "/api": {
        // ふだんは docker compose のバックエンド。compose を使わずに PC で直接動かすときは
        // ITO_API_TARGET=http://localhost:8000 を付けて npm run dev する（開発用の確認ページ #dev など）
        target: process.env.ITO_API_TARGET ?? "http://backend:8000",
        changeOrigin: true,
      },
    },
  },
});
