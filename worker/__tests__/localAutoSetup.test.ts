import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectLocalAgents,
  installLocalAgent,
  loadStoredCredentials,
  uninstallLocalAgent,
} from "../localAutoSetup.mjs";
import { createLocalBackendServer } from "../local-server.mjs";

const tempDirs: string[] = [];
function mkTemp(prefix: string) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("localAutoSetup", () => {
  it("detects installed apps, backs up existing config, merges safely without clobbering other servers, and uninstalls cleanly", () => {
    const homeDir = mkTemp("areum-home-");
    const appRoot = mkTemp("areum-app-");
    const cursorDir = path.join(homeDir, ".cursor");
    fs.mkdirSync(cursorDir, { recursive: true });
    const cursorCfg = path.join(cursorDir, "mcp.json");
    fs.writeFileSync(cursorCfg, JSON.stringify({ mcpServers: { other: { command: "echo", args: ["hi"] } } }, null, 2));

    const before = detectLocalAgents({ homeDir, appRoot, platform: "darwin", env: {} });
    const cursorBefore = before.targets.find((t) => t.id === "cursor")!;
    expect(cursorBefore.installed).toBe(true);
    expect(cursorBefore.configured).toBe(false);

    const installed = installLocalAgent({
      targetId: "cursor",
      homeDir,
      appRoot,
      platform: "darwin",
      env: {},
      nodePath: "/usr/local/bin/node",
      backend: "http://127.0.0.1:8787",
      agentToken: "areum_at_secret_test",
      agentId: "ag_1",
    });
    expect(installed.ok).toBe(true);
    expect(installed.backedUp).toBe(true);
    expect(fs.existsSync(`${cursorCfg}.areum.bak`)).toBe(true);

    const merged = JSON.parse(fs.readFileSync(cursorCfg, "utf8"));
    expect(merged.mcpServers.other).toEqual({ command: "echo", args: ["hi"] });
    expect(merged.mcpServers.areum).toEqual({
      command: "/usr/local/bin/node",
      args: [path.join(appRoot, "worker", "mcp-stdio.mjs")],
    });
    // 시크릿 토큰은 설정 파일에 들어가지 않고 ~/.areum/agent.json(0600)에만 저장된다.
    expect(JSON.stringify(merged)).not.toContain("areum_at_secret_test");
    const credPath = path.join(homeDir, ".areum", "agent.json");
    expect(fs.statSync(credPath).mode & 0o777).toBe(0o600);
    expect(loadStoredCredentials(homeDir)?.agentToken).toBe("areum_at_secret_test");

    const after = detectLocalAgents({ homeDir, appRoot, platform: "darwin", env: {} });
    expect(after.targets.find((t) => t.id === "cursor")?.configured).toBe(true);
    expect(after.credentialsReady).toBe(true);

    const removed = uninstallLocalAgent({ targetId: "cursor", homeDir, appRoot, platform: "darwin", env: {} });
    expect(removed.removed).toBe(true);
    const afterRemove = JSON.parse(fs.readFileSync(cursorCfg, "utf8"));
    expect(afterRemove.mcpServers.other).toEqual({ command: "echo", args: ["hi"] });
    expect(afterRemove.mcpServers.areum).toBeUndefined();
  });

  it("refuses to overwrite a corrupted existing JSON config file", () => {
    const homeDir = mkTemp("areum-corrupt-");
    const appRoot = mkTemp("areum-app-");
    const cursorDir = path.join(homeDir, ".cursor");
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(path.join(cursorDir, "mcp.json"), "{ invalid json");

    const detected = detectLocalAgents({ homeDir, appRoot, platform: "darwin", env: {} });
    expect(detected.targets.find((t) => t.id === "cursor")?.configBroken).toBe(true);
    expect(() =>
      installLocalAgent({
        targetId: "cursor",
        homeDir,
        appRoot,
        platform: "darwin",
        env: {},
        agentToken: "tok",
        agentId: "ag_1",
      })
    ).toThrow(/깨져 있어서/);
  });

  it("enforces device auth and completes end-to-end local autoconnect + selftest over HTTP", async () => {
    const homeDir = mkTemp("areum-srv-home-");
    const appRoot = mkTemp("areum-srv-app-");
    const dataFile = path.join(mkTemp("areum-srv-data-"), "store.json");
    fs.mkdirSync(path.join(homeDir, ".cursor"), { recursive: true });

    const server = createLocalBackendServer({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      appRoot,
      dataFile,
      platform: "darwin",
      env: {},
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

    try {
      // 인증 없는 자동 설정 요청은 401로 차단된다.
      const unauth = await fetch(`${base}/api/agent/local/detect`);
      expect(unauth.status).toBe(401);

      const health = await (await fetch(`${base}/api/health`)).json();
      expect(health.features.localAutoSetup).toBe(true);

      const created = await (
        await fetch(`${base}/api/agent/households`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:8003" },
          body: JSON.stringify({ deviceName: "테스트 맥북" }),
        })
      ).json();
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${created.deviceToken}`,
        Origin: "http://127.0.0.1:8003",
      };

      const detected = await (await fetch(`${base}/api/agent/local/detect`, { headers: authHeaders })).json();
      expect(detected.ok).toBe(true);
      expect(detected.targets.find((t: { id: string }) => t.id === "cursor").installed).toBe(true);

      const auto = await (
        await fetch(`${base}/api/agent/local/autoconnect`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ allInstalled: true }),
        })
      ).json();
      expect(auto.ok).toBe(true);
      expect(auto.results.some((r: { targetId: string }) => r.targetId === "cursor")).toBe(true);
      expect(auto.selfTest.ok).toBe(true);
      expect(auto.selfTest.toolCount).toBeGreaterThanOrEqual(9);
      expect(auto.household.agents.length).toBe(1);

      const retest = await (
        await fetch(`${base}/api/agent/local/selftest`, {
          method: "POST",
          headers: authHeaders,
          body: "{}",
        })
      ).json();
      expect(retest.ok).toBe(true);
      expect(retest.selfTest.steps.every((s: { ok: boolean }) => s.ok)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
