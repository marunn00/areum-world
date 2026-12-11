// 3D 장면을 헤드리스 Chromium(WebGL)에서 렌더해 art-src/raw/*.png 로 저장한다.
// 사용: node art-pipeline/render.mjs [품목키 ...]   (생략 시 전체)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "art-src", "raw");
fs.mkdirSync(out, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const ITEM_STATES = { pet: 3, can: 2, glass: 2, carton: 2, box: 3, tray: 3, vinyl: 2, styro: 3 };
const BINS = ["pet", "plastic", "can", "glass", "paper", "carton", "vinyl", "styro", "general"];
const TURN = 12;
// 속을 봐야 하는 용기·납작한 조각은 위에서 내려다본다.
const ELEV = { tray: 34, styro: 22, box: 20 };
const SIZE = 1536;
const only = process.argv.slice(2);

const jobs = [];
for (const [key, n] of Object.entries(ITEM_STATES)) {
  if (only.length && !only.includes(key)) continue;
  for (let s = 0; s < n; s++) {
    for (let i = 0; i < TURN; i++) {
      jobs.push({ file: `${key}-s${s}-${String(i).padStart(2, "0")}`, kind: "item", key, state: s, yaw: -30 + (360 / TURN) * i, elev: ELEV[key] ?? 14 });
    }
  }
}
for (const cat of BINS) {
  if (only.length && !only.includes("bins")) continue;
  jobs.push({ file: `bin-${cat}`, kind: "bin", key: cat, state: 0, yaw: -24, elev: 18 });
}

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`http://127.0.0.1:${port}/art-pipeline/stage.html`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 }).catch(() => {});
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
const t0 = Date.now();
for (const j of jobs) {
  const url = await page.evaluate((a) => window.shot({ ...a, size: a.size }), { ...j, size: SIZE });
  fs.writeFileSync(path.join(out, `${j.file}.png`), Buffer.from(url.split(",")[1], "base64"));
}
console.log(`rendered ${jobs.length} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (errors.length) console.error(errors.join("\n"));
await browser.close();
server.close();
