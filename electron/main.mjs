import { app, BrowserWindow, Menu, protocol, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APP_ORIGIN,
  APP_SCHEME,
  getMimeType,
  isAllowedExternalUrl,
  resolveSafeDistPath,
} from "./protocolHelper.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = app.isPackaged
  ? path.join(process.resourcesPath, "app-dist")
  : path.resolve(__dirname, "../dist");

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    const filePath = resolveSafeDistPath(DIST_DIR, request.url);
    if (!filePath) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const stat = await fs.stat(filePath);
      const finalPath = stat.isDirectory() ? path.join(filePath, "index.html") : filePath;
      const body = await fs.readFile(finalPath);
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": getMimeType(finalPath),
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return new Response("Not Found", { status: 404 });
    }
  });
}

function createMainWindow() {
  const isSmokeTest = process.env.AREUM_SMOKE_TEST === "1";
  const win = new BrowserWindow({
    width: 440,
    height: 860,
    minWidth: 360,
    minHeight: 640,
    show: !isSmokeTest,
    title: "아름다운 세상 v3 · 분리배출 동반자",
    backgroundColor: "#fff6e3",
    titleBarStyle: process.platform === "darwin" ? "default" : "default",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  if (isSmokeTest) {
    win.webContents.once("did-finish-load", async () => {
      try {
        await new Promise((r) => setTimeout(r, 900));
        const report = await win.webContents.executeJavaScript(`(async () => {
          const rootChildren = document.getElementById("root")?.childElementCount ?? 0;
          const rulesRes = await fetch("./data/regional_rules.json");
          const rulesJson = rulesRes.ok ? await rulesRes.json() : null;
          const traversalRes = await fetch("app://areum/%2e%2e/package.json");
          return {
            origin: location.origin,
            title: document.title,
            rootChildren,
            rulesStatus: rulesRes.status,
            regionCount: rulesJson?.regions?.length ?? 0,
            traversalStatus: traversalRes.status
          };
        })()`);
        console.log("SMOKE_OK", JSON.stringify(report));
        const passed =
          report.rootChildren > 0 &&
          report.rulesStatus === 200 &&
          report.regionCount >= 190 &&
          (report.traversalStatus === 403 || report.traversalStatus === 404);
        process.exitCode = passed ? 0 : 1;
        app.quit();
      } catch (err) {
        console.error("SMOKE_FAIL", err);
        process.exitCode = 1;
        app.quit();
      }
    });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin === APP_ORIGIN) return;
    } catch {
      // block malformed URLs
    }
    event.preventDefault();
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
  });

  win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}

function installMinimalMenu() {
  if (process.platform !== "darwin") return;
  const template = [
    {
      label: app.name,
      submenu: [
        { role: "about", label: "아름다운 세상 정보" },
        { type: "separator" },
        { role: "hide", label: "가리기" },
        { role: "hideOthers", label: "기타 가리기" },
        { role: "unhide", label: "모두 보기" },
        { type: "separator" },
        { role: "quit", label: "종료" },
      ],
    },
    {
      label: "편집",
      submenu: [
        { role: "undo", label: "실행 취소" },
        { role: "redo", label: "다시 실행" },
        { type: "separator" },
        { role: "cut", label: "오려두기" },
        { role: "copy", label: "복사" },
        { role: "paste", label: "붙여넣기" },
        { role: "selectAll", label: "전체 선택" },
      ],
    },
    {
      label: "보기",
      submenu: [
        { role: "reload", label: "새로고침" },
        { role: "resetZoom", label: "기본 크기" },
        { role: "zoomIn", label: "확대" },
        { role: "zoomOut", label: "축소" },
        { type: "separator" },
        { role: "togglefullscreen", label: "전체 화면" },
      ],
    },
    {
      label: "창",
      submenu: [
        { role: "minimize", label: "최소화" },
        { role: "close", label: "닫기" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    installMinimalMenu();
    createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
