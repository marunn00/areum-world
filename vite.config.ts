import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";

const isDesktopBuild = process.env.VITE_DESKTOP === "1";

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [
    react(),
    ...(!isDesktopBuild
      ? [
          VitePWA({
      registerType: "autoUpdate",
      includeAssets: [],
      manifest: {
        name: "아름다운 세상 v3 · 분리배출 동반자",
        short_name: "아름다운 세상",
        description: "모바일 웹·PWA 분리배출 도우미: 찍고, 배우고, 혼자 버릴 수 있게.",
        lang: "ko",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#fff6e3",
        theme_color: "#fff6e3",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        inlineWorkboxRuntime: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ["**/*.{js,css,html,woff2,png,svg,webp,json}"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/data\/.+\.json$/,
            handler: "CacheFirst",
            options: {
              cacheName: "areum-v3-data",
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard/,
            handler: "CacheFirst",
            options: {
              cacheName: "areum-v3-fonts",
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
        ]
      : []),
  ],
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom", "dexie", "dexie-react-hooks", "zod", "zustand"],
          motion: ["framer-motion", "canvas-confetti"],
          three: ["three"],
        },
      },
    },
  },
});
