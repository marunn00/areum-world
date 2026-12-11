#!/usr/bin/env node
/**
 * One-step local agent hookup:
 *   npm run agent:connect -- 123456 [--target all|cursor|claude-desktop|claude-code] [--backend http://127.0.0.1:8787] [--name "내 컴퓨터 AI"]
 * Redeems the 6-digit code shown in the app, stores the token in ~/.areum/agent.json (0600),
 * automatically configures detected local AI apps (with .areum.bak backup), and runs a live self-test.
 */
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOCAL_TARGET_IDS,
  buildManualSnippet,
  credentialsFilePath,
  detectLocalAgents,
  installLocalAgent,
  runLocalSelfTest,
  saveStoredCredentials,
} from "../worker/localAutoSetup.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const code = args.find((a) => /^\d{6}$/.test(a.replace(/\D/g, "")))?.replace(/\D/g, "");
const backend = flag("backend", process.env.AREUM_BACKEND_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const targetArg = flag("target", "auto");
const name = flag("name", targetArg === "cursor" ? "Cursor" : targetArg === "claude-desktop" ? "Claude Desktop" : "내 컴퓨터 AI");

if (!code) {
  console.error("앱의 홈 → 에이전트 연결에 보이는 숫자 6자리를 붙여 주세요.\n  예) npm run agent:connect -- 123456");
  process.exit(1);
}

let res;
try {
  res = await fetch(`${backend}/api/agent/link-code/redeem`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, agentName: name }),
  });
} catch {
  console.error(`연결 서버(${backend})가 꺼져 있어요. 앱 폴더의 '아름_에이전트_연결_켜기.command'를 더블클릭하거나 \`npm run backend\`를 먼저 켜 주세요.`);
  process.exit(1);
}
const body = await res.json().catch(() => ({}));
if (!res.ok || !body.agentToken) {
  console.error(body.message || `연결에 실패했어요 (HTTP ${res.status}).`);
  process.exit(1);
}

const homeDir = os.homedir();
const credFile = saveStoredCredentials({
  homeDir,
  backend,
  agentToken: body.agentToken,
  agentId: body.agentId || "",
});

const detected = detectLocalAgents({ homeDir, appRoot, backend });
let targetIds = [];
if (targetArg === "all") {
  targetIds = [...LOCAL_TARGET_IDS];
} else if (targetArg === "auto") {
  targetIds = detected.targets.filter((t) => t.installed && !t.configBroken).map((t) => t.id);
  if (!targetIds.includes("claude-code")) targetIds.push("claude-code");
} else if (LOCAL_TARGET_IDS.includes(targetArg)) {
  targetIds = [targetArg];
} else {
  console.error(`알 수 없는 대상이에요: ${targetArg} (사용 가능: auto, all, ${LOCAL_TARGET_IDS.join(", ")})`);
  process.exit(1);
}

const installedResults = [];
for (const targetId of targetIds) {
  try {
    installedResults.push(installLocalAgent({ targetId, homeDir, appRoot, backend }));
  } catch (err) {
    console.warn(`• ${targetId} 건너뜀: ${err.message}`);
  }
}

const test = await runLocalSelfTest({ backend, homeDir, agentToken: body.agentToken });
const snippet = buildManualSnippet({ appRoot });

console.log("\n연결이 끝났어요!");
for (const r of installedResults) {
  console.log(`  ✓ ${r.name} 설정 완료 (${r.displayPath})${r.needsRestart ? ` — ${r.restartHint}` : ""}`);
}
if (test.ok) {
  console.log(`  ✓ 연결 시험 통과 (도구 ${test.toolCount}개 바로 사용 가능)`);
} else {
  console.log(`  ! 연결 시험 경고: ${test.steps.map((s) => `${s.label}:${s.ok ? "성공" : s.detail}`).join(" / ")}`);
}
console.log(`
다른 MCP 앱(Pickle 등)에 직접 붙이려면 아래 내용을 설정에 넣어 주세요:
${snippet}

연결 열쇠는 ${credFile} 에만 안전하게 저장돼요(본인만 읽기). 앱에서 '연결 끊기'를 누르면 바로 막혀요.
`);

