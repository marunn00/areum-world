import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { pathToFileURL } from "node:url";

const isDesktopBuild = process.env.VITE_DESKTOP === "1";

/** 개발 서버를 켤 때 로컬 에이전트 연결 서버(8787)도 함께 켜서 별도 터미널 없이 바로 연결되게 한다. */
function autoLocalBackendPlugin(): Plugin {
  return {
    name: "areum-auto-local-backend",
    apply: "serve",
    async configureServer(viteServer) {
      if (process.env.VITEST || process.env.AREUM_NO_AUTO_BACKEND === "1") return;
      try {
        const serverUrl = pathToFileURL(path.resolve(__dirname, "./worker/local-server.mjs")).href;
        const mod = (await import(/* @vite-ignore */ serverUrl)) as {
          createLocalBackendServer: () => import("node:http").Server;
        };
        const backend = mod.createLocalBackendServer();
        backend.on("error", () => {
          // 이미 별도 터미널에서 실행 중(EADDRINUSE 등)이면 그대로 사용한다.
        });
        backend.listen(8787, "127.0.0.1");
        viteServer.httpServer?.once("close", () => {
          backend.close();
        });
      } catch {
        // 백엔드 자동 기동 실패는 개발 서버 기동을 막지 않는다.
      }
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [
    react(),
    autoLocalBackendPlugin(),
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
        // 4MB+1.5MB 추천 데이터는 첫 검색 때 받아 아래 런타임 캐시에 넣는다(첫 방문 모바일 대역폭 절약).
        globIgnores: ["**/data/catalog.json", "**/data/model.json"],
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
