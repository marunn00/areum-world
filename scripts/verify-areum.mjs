#!/usr/bin/env node
/**
 * Project-local end-to-end verification & presentation screenshot harness for areum-v3.
 * Inspired by pstack/create-verification-skill: drives real user paths across 390x844 & 1280x800,
 * verifies offline local operation, 3D SortBoard keyboard/step transitions, and fintech13-s5 charts.
 *
 * Usage:
 *   node scripts/verify-areum.mjs [url] [outDir]
 * Example:
 *   node scripts/verify-areum.mjs http://127.0.0.1:4173 /tmp/areum-verify
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PW_CANDIDATES = [
  process.env.PLAYWRIGHT_PATH,
  "playwright",
  "/Users/joseongjun/.npm/_npx/9833c18b2d85bc59/node_modules/playwright",
].filter(Boolean);

let chromium;
for (const mod of PW_CANDIDATES) {
  try {
    ({ chromium } = require(mod));
    if (chromium) break;
  } catch {
    // try next candidate
  }
}
if (!chromium) {
  console.error("Playwright not found. Set PLAYWRIGHT_PATH or install playwright.");
  process.exit(2);
}

const URL_BASE = process.argv[2] || "http://127.0.0.1:4173/";
const OUT_DIR = process.argv[3] || path.join(process.env.TMPDIR || "/tmp", "areum-verify");
fs.mkdirSync(OUT_DIR, { recursive: true });

async function runViewportCheck(browser, label, viewport, captureScreens) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  const failedReqs = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
  });
  page.on("requestfailed", (r) => {
    const u = r.url();
    if (!u.includes("cdn.jsdelivr.net")) failedReqs.push(`reqfail: ${u}`);
  });

  await page.goto(URL_BASE, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForTimeout(500);

  const report = {
    label,
    viewport,
    overflows: {},
    checks: {},
    errors,
    failedReqs,
  };

  const checkOverflow = async (name) => {
    const ov = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    report.overflows[name] = ov;
  };

  await checkOverflow("home-initial");
  if (captureScreens) {
    await page.screenshot({ path: path.join(OUT_DIR, `${label}-01-home.png`), fullPage: false });
  }

  // 1. Home: 3D SortBoard + keyboard rotation + styro 3-step check
  await page.fill("#scan-text-input", "투명 페트병");
  await page.press("#scan-text-input", "Enter");
  const board = page.locator(".sb-board").first();
  await board.waitFor({ timeout: 8000 });
  await board.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);

  if (captureScreens) {
    await board.screenshot({ path: path.join(OUT_DIR, `${label}-02-sortboard-pet-s1.png`) });
  }

  const slider = board.locator('[role="slider"]').first();
  const sliderCount = await slider.count();
  let keyRotated = false;
  if (sliderCount > 0) {
    const beforeVal = await slider.getAttribute("aria-valuenow");
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(150);
    const afterVal = await slider.getAttribute("aria-valuenow");
    keyRotated = beforeVal !== afterVal;
  }
  report.checks.sortBoardSlider = sliderCount > 0;
  report.checks.sortBoardKeyRotate = keyRotated;

  // Advance to bin step
  const dots = board.locator(".sb-dot");
  const dotCount = await dots.count();
  if (dotCount > 1) {
    await dots.nth(dotCount - 1).click();
    await page.waitForTimeout(650);
  }
  report.checks.sortBoardBinStep = (await board.locator(".sb-bin").count()) > 0;
  if (captureScreens) {
    await board.screenshot({ path: path.join(OUT_DIR, `${label}-03-sortboard-pet-bin.png`) });
  }

  // Check styro 3-step plan
  await page.fill("#scan-text-input", "스티로폼");
  await page.press("#scan-text-input", "Enter");
  await page.waitForTimeout(500);
  const styroDots = page.locator(".sb-board").first().locator(".sb-dot");
  if ((await styroDots.count()) >= 3) {
    await styroDots.nth(2).click();
    await page.waitForTimeout(550);
  }
  report.checks.styroStep3Bin = (await page.locator(".sb-board").first().locator(".sb-bin").count()) > 0;
  await checkOverflow("home-sortboard");

  // 2. Local tab: TOP 10 chart + sido filter sync
  await page.locator("nav button", { hasText: "동네" }).first().click();
  await page.waitForTimeout(700);
  await checkOverflow("local");
  const localSvgs = await page.locator(".fc-svg, svg[role='img']").count();
  report.checks.localCharts = localSvgs > 0;
  if (captureScreens) {
    await page.screenshot({ path: path.join(OUT_DIR, `${label}-04-local-charts.png`), fullPage: false });
  }

  // Filter by 서울특별시 and verify KPI/chart updates without crashing
  const sidoSel = page.locator('select[aria-label="시도 선택"]').first();
  if ((await sidoSel.count()) > 0) {
    const optVal = await sidoSel.locator("option", { hasText: "서울" }).first().getAttribute("value");
    if (optVal) {
      await sidoSel.selectOption(optVal);
      await page.waitForTimeout(350);
      report.checks.localFilterSync = true;
    }
  }

  // 3. Learn tab -> 통계·회고 charts
  await page.locator("nav button", { hasText: "학습" }).first().click();
  await page.waitForTimeout(500);
  const statsTab = page.locator('[role="tab"]', { hasText: "통계" }).first();
  if ((await statsTab.count()) > 0) {
    await statsTab.click();
    await page.waitForTimeout(500);
  }
  await checkOverflow("learn-stats");
  report.checks.learnCharts = (await page.locator(".fc-svg, svg[role='img']").count()) > 0;
  if (captureScreens) {
    await page.screenshot({ path: path.join(OUT_DIR, `${label}-05-learn-charts.png`), fullPage: false });
  }

  // 4. Rec tab -> eval chart + nutri compare
  await page.locator("nav button", { hasText: "신상" }).first().click();
  await page.waitForTimeout(1400);
  await checkOverflow("rec-rank");
  const recEvalCard = page.locator(".fc-svg").first();
  if ((await recEvalCard.count()) > 0) {
    await recEvalCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
  }
  report.checks.recCharts = (await page.locator(".fc-svg, svg[role='img']").count()) > 0;
  if (captureScreens) {
    await page.screenshot({ path: path.join(OUT_DIR, `${label}-06-rec-charts.png`), fullPage: false });
  }

  // Rec -> 영양·대체 tab & NutriCompareChart
  const nutriTab = page.locator('[role="tab"]', { hasText: "영양" }).first();
  if ((await nutriTab.count()) > 0) {
    await nutriTab.click();
    await page.waitForTimeout(600);
    const firstChip = page.locator(".chips .chip").first();
    if ((await firstChip.count()) > 0) {
      await firstChip.click();
      await page.waitForTimeout(900);
    }
    report.checks.nutriCompareChart = (await page.locator(".fc-svg").count()) > 0;
    await checkOverflow("rec-nutri");
    if (captureScreens) {
      await page.screenshot({ path: path.join(OUT_DIR, `${label}-07-rec-nutri.png`), fullPage: false });
    }
  }

  // 4.5 Room tab overflow & screenshot
  await page.locator("nav button", { hasText: "방" }).first().click();
  await page.waitForTimeout(500);
  await checkOverflow("room");
  if (captureScreens) {
    await page.screenshot({ path: path.join(OUT_DIR, `${label}-08-room.png`), fullPage: false });
  }

  // 5. Offline resilience check (only on first viewport run; wait for SW precache controller)
  if (label === "mobile-390") {
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
      }
    });
    await page.waitForTimeout(400);
    await ctx.setOffline(true);
    await page.waitForTimeout(300);
    await page.locator("nav button", { hasText: "홈" }).first().click();
    await page.waitForTimeout(350);
    await page.fill("#scan-text-input", "맥주캔");
    await page.press("#scan-text-input", "Enter");
    await page.waitForTimeout(500);
    report.checks.offlineSearchWorks = (await page.locator(".sb-board").count()) > 0;
    const offlineBadge = await page.locator("text=오프라인").count();
    report.checks.offlineStatusVisible = offlineBadge > 0;
    await ctx.setOffline(false);
  }

  await ctx.close();
  return report;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const r390 = await runViewportCheck(browser, "mobile-390", { width: 390, height: 844 }, true);
    const r1280 = await runViewportCheck(browser, "desktop-1280", { width: 1280, height: 800 }, true);
    const out = { url: URL_BASE, outDir: OUT_DIR, results: [r390, r1280] };
    console.log(JSON.stringify(out, null, 2));
    const hasErr =
      out.results.some((r) => r.errors.length > 0 || r.failedReqs.length > 0) ||
      out.results.some((r) => Object.values(r.overflows).some(Boolean));
    if (hasErr) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
