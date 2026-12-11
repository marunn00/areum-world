/**
 * Local MCP auto-detection, safe config installation, uninstall and live self-test.
 * Strictly allowlisted to known desktop AI config paths; never accepts arbitrary paths
 * or executes shell commands. Tokens live only in ~/.areum/agent.json (0600).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const LOCAL_TARGET_IDS = ["claude-desktop", "cursor", "claude-code"];

function expandTarget(targetId, { homeDir, appRoot, platform, env }) {
  const isMac = platform === "darwin";
  const isWin = platform === "win32";
  if (targetId === "claude-desktop") {
    const baseDir = isMac
      ? path.join(homeDir, "Library", "Application Support", "Claude")
      : isWin
        ? path.join(env.APPDATA || path.join(homeDir, "AppData", "Roaming"), "Claude")
        : path.join(homeDir, ".config", "Claude");
    const appBundles = isMac ? ["/Applications/Claude.app", path.join(homeDir, "Applications", "Claude.app")] : [];
    return {
      id: "claude-desktop",
      name: "Claude 앱",
      agentName: "Claude Desktop",
      configPath: path.join(baseDir, "claude_desktop_config.json"),
      detectPaths: [baseDir, ...appBundles],
      needsRestart: true,
      restartHint: "Claude 앱을 한 번 껐다가 다시 켜면 바로 말할 수 있어요.",
      portableCommand: false,
    };
  }
  if (targetId === "cursor") {
    const cursorDir = path.join(homeDir, ".cursor");
    const appBundles = isMac ? ["/Applications/Cursor.app", path.join(homeDir, "Applications", "Cursor.app")] : [];
    return {
      id: "cursor",
      name: "Cursor",
      agentName: "Cursor",
      configPath: path.join(cursorDir, "mcp.json"),
      detectPaths: [cursorDir, ...appBundles],
      needsRestart: true,
      restartHint: "Cursor를 한 번 껐다가 다시 켜면 바로 연결돼요.",
      portableCommand: false,
    };
  }
  if (targetId === "claude-code") {
    return {
      id: "claude-code",
      name: "Claude Code",
      agentName: "Claude Code",
      configPath: path.join(appRoot, ".mcp.json"),
      detectPaths: [path.join(homeDir, ".claude"), path.join(appRoot, ".mcp.json")],
      needsRestart: false,
      restartHint: "이 폴더에서 Claude Code를 열면 따로 설정하지 않아도 바로 붙어요.",
      portableCommand: true,
    };
  }
  return null;
}

export function maskDisplayPath(absPath, homeDir, appRoot) {
  if (appRoot && absPath.startsWith(appRoot + path.sep)) {
    return `<앱 폴더>/${path.relative(appRoot, absPath).split(path.sep).join("/")}`;
  }
  if (homeDir && absPath.startsWith(homeDir + path.sep)) {
    return `~/${path.relative(homeDir, absPath).split(path.sep).join("/")}`;
  }
  return absPath;
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, data: {}, broken: false };
  const raw = fs.readFileSync(filePath, "utf8");
  if (!raw.trim()) return { exists: true, data: {}, broken: false };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { exists: true, data: null, broken: true };
    }
    return { exists: true, data: parsed, broken: false };
  } catch {
    return { exists: true, data: null, broken: true };
  }
}

function writeJsonAtomic(filePath, data, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: mode ? 0o700 : undefined });
  const tmp = `${filePath}.areum.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, mode ? { mode } : undefined);
  if (mode) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, filePath);
}

export function credentialsFilePath(homeDir = os.homedir()) {
  return path.join(homeDir, ".areum", "agent.json");
}

export function loadStoredCredentials(homeDir = os.homedir()) {
  const file = credentialsFilePath(homeDir);
  const res = readJsonSafe(file);
  if (!res.exists || res.broken || !res.data?.agentToken) return null;
  return {
    backend: String(res.data.backend || "").replace(/\/+$/, ""),
    agentToken: String(res.data.agentToken),
    agentId: String(res.data.agentId || ""),
    connectedAt: String(res.data.connectedAt || ""),
  };
}

export function saveStoredCredentials({ homeDir = os.homedir(), backend, agentToken, agentId }) {
  const dir = path.join(homeDir, ".areum");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = credentialsFilePath(homeDir);
  writeJsonAtomic(
    file,
    {
      backend: backend.replace(/\/+$/, ""),
      agentToken,
      agentId,
      connectedAt: new Date().toISOString(),
    },
    0o600
  );
  return file;
}

function entryMatchesAreum(entry, appRoot) {
  if (!entry || typeof entry !== "object") return false;
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  const absStdio = path.join(appRoot, "worker", "mcp-stdio.mjs");
  return args.some((a) => a === "worker/mcp-stdio.mjs" || path.resolve(appRoot, a) === absStdio);
}

export function buildManualSnippet({ appRoot, nodePath = process.execPath }) {
  const absStdio = path.join(appRoot, "worker", "mcp-stdio.mjs");
  return JSON.stringify(
    {
      mcpServers: {
        areum: {
          command: nodePath,
          args: [absStdio],
        },
      },
    },
    null,
    2
  );
}

export function detectLocalAgents({
  homeDir = os.homedir(),
  appRoot,
  platform = process.platform,
  env = process.env,
  backend = "http://127.0.0.1:8787",
  nodePath = process.execPath,
}) {
  const cleanBackend = backend.replace(/\/+$/, "");
  const creds = loadStoredCredentials(homeDir);
  const credentialsReady = Boolean(creds && creds.agentToken && (!creds.backend || creds.backend === cleanBackend));
  const targets = LOCAL_TARGET_IDS.map((id) => {
    const spec = expandTarget(id, { homeDir, appRoot, platform, env });
    const installed = spec.detectPaths.some((p) => fs.existsSync(p));
    const parsed = readJsonSafe(spec.configPath);
    const configured = Boolean(!parsed.broken && entryMatchesAreum(parsed.data?.mcpServers?.areum, appRoot));
    return {
      id: spec.id,
      name: spec.name,
      agentName: spec.agentName,
      installed,
      configured,
      configBroken: parsed.broken,
      displayPath: maskDisplayPath(spec.configPath, homeDir, appRoot),
      needsRestart: spec.needsRestart,
      restartHint: spec.restartHint,
    };
  });
  return {
    platform,
    credentialsReady,
    targets,
    manualSnippet: buildManualSnippet({ appRoot, nodePath }),
  };
}

export function installLocalAgent({
  targetId,
  homeDir = os.homedir(),
  appRoot,
  platform = process.platform,
  env = process.env,
  nodePath = process.execPath,
  backend = "http://127.0.0.1:8787",
  agentToken,
  agentId,
}) {
  const spec = expandTarget(targetId, { homeDir, appRoot, platform, env });
  if (!spec) {
    const err = new Error("지원하지 않는 AI 앱이에요.");
    err.code = "unknown_target";
    err.status = 400;
    throw err;
  }

  if (agentToken) {
    saveStoredCredentials({ homeDir, backend, agentToken, agentId: agentId || "" });
  }

  const parsed = readJsonSafe(spec.configPath);
  if (parsed.broken) {
    const err = new Error(`${maskDisplayPath(spec.configPath, homeDir, appRoot)} 파일 형식이 깨져 있어서 덮어쓰지 않았어요. 수동으로 확인해 주세요.`);
    err.code = "invalid_existing_json";
    err.status = 409;
    throw err;
  }

  let backedUp = false;
  if (parsed.exists) {
    const backupPath = `${spec.configPath}.areum.bak`;
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(spec.configPath, backupPath);
      backedUp = true;
    }
  }

  const next = { ...parsed.data };
  const existingServers = next.mcpServers && typeof next.mcpServers === "object" && !Array.isArray(next.mcpServers) ? next.mcpServers : {};
  const absStdio = path.join(appRoot, "worker", "mcp-stdio.mjs");
  next.mcpServers = {
    ...existingServers,
    areum: spec.portableCommand
      ? { command: "node", args: ["worker/mcp-stdio.mjs"] }
      : { command: nodePath, args: [absStdio] },
  };
  writeJsonAtomic(spec.configPath, next);

  return {
    ok: true,
    targetId: spec.id,
    name: spec.name,
    agentName: spec.agentName,
    displayPath: maskDisplayPath(spec.configPath, homeDir, appRoot),
    backedUp,
    needsRestart: spec.needsRestart,
    restartHint: spec.restartHint,
  };
}

export function uninstallLocalAgent({
  targetId,
  homeDir = os.homedir(),
  appRoot,
  platform = process.platform,
  env = process.env,
}) {
  const spec = expandTarget(targetId, { homeDir, appRoot, platform, env });
  if (!spec) {
    const err = new Error("지원하지 않는 AI 앱이에요.");
    err.code = "unknown_target";
    err.status = 400;
    throw err;
  }
  const parsed = readJsonSafe(spec.configPath);
  if (!parsed.exists || parsed.broken) {
    return { ok: true, targetId: spec.id, removed: false, displayPath: maskDisplayPath(spec.configPath, homeDir, appRoot) };
  }
  const servers = parsed.data?.mcpServers;
  if (!servers || typeof servers !== "object" || !("areum" in servers)) {
    return { ok: true, targetId: spec.id, removed: false, displayPath: maskDisplayPath(spec.configPath, homeDir, appRoot) };
  }
  const nextServers = { ...servers };
  delete nextServers.areum;
  const next = { ...parsed.data, mcpServers: nextServers };
  writeJsonAtomic(spec.configPath, next);
  return { ok: true, targetId: spec.id, removed: true, displayPath: maskDisplayPath(spec.configPath, homeDir, appRoot) };
}

export async function runLocalSelfTest({
  backend = "http://127.0.0.1:8787",
  homeDir = os.homedir(),
  agentToken,
  fetchImpl = fetch,
}) {
  const creds = loadStoredCredentials(homeDir);
  const token = agentToken || creds?.agentToken || "";
  const cleanBackend = backend.replace(/\/+$/, "");
  const steps = [];

  if (!token) {
    return {
      ok: false,
      toolCount: 0,
      statusText: "",
      steps: [{ id: "cred", label: "연결 열쇠 확인", ok: false, detail: "아직 자동 연결 전이에요. 위 버튼을 먼저 눌러 주세요." }],
    };
  }

  const rpc = async (id, method, params) => {
    const res = await fetchImpl(`${cleanBackend}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, body };
  };

  try {
    const init = await rpc(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "areum-selftest", version: "1.0.0" },
    });
    if (!init.ok || init.body?.error) {
      steps.push({
        id: "handshake",
        label: "AI 인사 확인",
        ok: false,
        detail: init.status === 401 ? "연결이 끊겨 있어요. 다시 연결 버튼을 눌러 주세요." : "연결 응답을 받지 못했어요.",
      });
      return { ok: false, toolCount: 0, statusText: "", steps };
    }
    steps.push({ id: "handshake", label: "AI 인사 확인", ok: true, detail: "아름다운 세상과 안전하게 악수했어요." });

    const list = await rpc(2, "tools/list", {});
    const tools = Array.isArray(list.body?.result?.tools) ? list.body.result.tools : [];
    steps.push({
      id: "tools",
      label: "할 수 있는 일 확인",
      ok: tools.length > 0,
      detail: `분리배출·달력·심부름 도구 ${tools.length}개를 찾았어요.`,
    });

    const status = await rpc(3, "tools/call", { name: "areum_status", arguments: {} });
    const statusText = status.body?.result?.content?.[0]?.text || "";
    const statusOk = Boolean(status.ok && !status.body?.error && !status.body?.result?.isError);
    steps.push({
      id: "status",
      label: "실시간 대화 시험",
      ok: statusOk,
      detail: statusOk ? "방금 AI가 앱 상태를 읽어 왔어요!" : "상태 확인에 실패했어요.",
    });

    return { ok: steps.every((s) => s.ok), toolCount: tools.length, statusText, steps };
  } catch {
    steps.push({ id: "network", label: "연결 서버 확인", ok: false, detail: "연결 서버가 응답하지 않아요." });
    return { ok: false, toolCount: 0, statusText: "", steps };
  }
}
