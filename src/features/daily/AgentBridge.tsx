import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import confetti from "canvas-confetti";
import { useAppStore } from "@/core/featureRegistry";
import { useAppData } from "@/core/useAppData";
import {
  AGENT_SAMPLE_PROMPTS,
  AgentApiError,
  agentBackendBase,
  answerHowToSort,
  autoConnectLocalAgentsApi,
  buildAgentSetupGuides,
  buildAgentSnapshot,
  checkAgentBackend,
  createLinkCode,
  detectLocalAgentsApi,
  ensureHousehold,
  getHousehold,
  inboxToAction,
  isLocalBackendUrl,
  loadDeviceLink,
  patchHousehold,
  pollInbox,
  postResult,
  putSnapshot,
  revokeAgent,
  runLocalSelfTestApi,
  uninstallLocalAgentApi,
  updateAgentBackendUrl,
  type AgentScope,
  type AgentSetupGuide,
  type HouseholdInfo,
  type InboxCommand,
  type LocalDetectionInfo,
  type LocalTargetId,
  type SelfTestResult,
} from "@/domain/agentBridge";
import { loadLocalEditableEvents, saveLocalEditableEvents } from "@/domain/googleCalendar";
import { hhmm } from "@/domain/daily";
import { addAwayAction, executeCommandText, undoLastAction, type ActionCtx, type CommandOutcome } from "./agentActions";

/* ───────── 연결 상태: 실행기(앱 전체)와 카드(홈)가 함께 본다 ───────── */

interface ActivityItem {
  id: string;
  agentName: string;
  summary: string;
  ok: boolean;
  ts: number;
}

interface BridgeState {
  backend: "checking" | "online" | "offline";
  localAutoSetup: boolean;
  linked: boolean;
  household: HouseholdInfo | null;
  detection: LocalDetectionInfo | null;
  selfTest: SelfTestResult | null;
  activity: ActivityItem[];
  pending: InboxCommand[];
}

let state: BridgeState = {
  backend: "checking",
  localAutoSetup: false,
  linked: Boolean(loadDeviceLink()),
  household: null,
  detection: null,
  selfTest: null,
  activity: [],
  pending: [],
};
const listeners = new Set<() => void>();
const setState = (patch: Partial<BridgeState> | ((s: BridgeState) => Partial<BridgeState>)) => {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const useBridge = () => useSyncExternalStore(subscribe, () => state);

const SCOPE_LABEL: Record<AgentScope, { label: string; hint: string }> = {
  read: { label: "일정 보기", hint: "분리수거 날짜와 달력을 볼 수 있어요" },
  calendar: { label: "달력에 적기", hint: "새 약속을 달력에 넣을 수 있어요" },
  commands: { label: "심부름 실행", hint: "장보기·외출 메모를 대신 적어 줘요" },
};

const seen = new Set<string>();

function fireCelebration() {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    void confetti({ particleCount: 42, spread: 64, origin: { y: 0.72 }, scalar: 0.85, disableForReducedMotion: true });
  } catch {
    // 캔버스 없는 환경(테스트 등)에서는 조용히 생략한다.
  }
}

async function runInboxCommand(cmd: InboxCommand, ctx: ActionCtx): Promise<CommandOutcome & { data?: unknown }> {
  const action = inboxToAction(cmd);
  switch (action.type) {
    case "text":
      return executeCommandText(ctx, action.text, "agent");
    case "undo":
      return undoLastAction(ctx);
    case "sort": {
      const ans = answerHowToSort(action.item);
      return { ok: ans.found, heard: ans.text, summary: ans.text, data: ans };
    }
    case "calendar": {
      const ev = {
        id: `agent_${cmd.id}`,
        summary: action.title,
        day: action.day,
        startTime: hhmm(action.startMin),
        endTime: hhmm(action.endMin),
        origin: "local" as const,
      };
      saveLocalEditableEvents([...loadLocalEditableEvents().filter((e) => e.id !== ev.id), ev]);
      await addAwayAction(ctx, action.day, action.startMin, action.endMin, `${action.day.slice(5).replace("-", "/")} ${action.title}`, "agent");
      const summary = `캘린더에 '${action.title}' (${action.day} ${ev.startTime}~${ev.endTime})을 넣고 배출 시간을 다시 잡았어요`;
      return { ok: true, heard: summary, summary };
    }
    case "invalid":
      return { ok: false, heard: action.reason, summary: action.reason };
  }
}

/* ───────── 실행기: 앱이 열려 있으면 어느 탭에서든 명령을 받는다 ───────── */

export const AgentBridgeHost: React.FC = () => {
  const { prefs, daily, regionalBundle, events, publicRule } = useAppData();
  const showToast = useAppStore((s) => s.showToast);
  const bridge = useBridge();
  const ctxRef = useRef<ActionCtx>({ prefs, daily, regionalBundle, events, showToast });
  ctxRef.current = { prefs, daily, regionalBundle, events, showToast };

  const execute = useCallback(async (cmd: InboxCommand) => {
    if (seen.has(cmd.id)) return;
    seen.add(cmd.id);
    let out: CommandOutcome & { data?: unknown };
    try {
      out = await runInboxCommand(cmd, ctxRef.current);
    } catch {
      out = { ok: false, heard: "", summary: "앱에서 실행하다 문제가 생겼어요." };
    }
    setState((s) => ({ activity: [{ id: cmd.id, agentName: cmd.agentName, summary: out.summary, ok: out.ok, ts: Date.now() }, ...s.activity].slice(0, 12) }));
    ctxRef.current.showToast(`${cmd.agentName} · ${out.summary}`);
    await postResult(cmd.id, out.ok, out.summary, out.data).catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    void checkAgentBackend().then((h) => alive && setState({ backend: h.online ? "online" : "offline", localAutoSetup: h.localAutoSetup }));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!bridge.linked) return;
    const abort = new AbortController();
    let backoff = 2000;
    void (async () => {
      try {
        const [hh, health] = await Promise.all([getHousehold(), checkAgentBackend()]);
        setState({ household: hh, backend: "online", localAutoSetup: health.localAutoSetup });
        if (health.localAutoSetup) {
          detectLocalAgentsApi()
            .then((d) => setState({ detection: d }))
            .catch(() => undefined);
        }
      } catch {
        // 아래 반복에서 다시 시도한다.
      }
      while (!abort.signal.aborted) {
        try {
          const { commands } = await pollInbox(document.hidden ? 0 : 20, abort.signal);
          backoff = 2000;
          if (state.backend !== "online") setState({ backend: "online" });
          for (const cmd of commands) {
            if (state.household?.approvalMode === "confirm") {
              if (!seen.has(cmd.id) && !state.pending.some((p) => p.id === cmd.id)) setState((s) => ({ pending: [...s.pending, cmd] }));
            } else {
              await execute(cmd);
            }
          }
          if (document.hidden) await new Promise((r) => setTimeout(r, 15_000));
        } catch (err) {
          if (abort.signal.aborted) return;
          if (err instanceof AgentApiError && err.status === 401) {
            setState({ linked: false, household: null, detection: null });
            return;
          }
          setState({ backend: "offline" });
          await new Promise((r) => setTimeout(r, backoff));
          backoff = Math.min(backoff * 2, 60_000);
        }
      }
    })();
    return () => abort.abort();
  }, [bridge.linked, execute]);

  const snapshot = useMemo(
    () =>
      buildAgentSnapshot({
        nowMs: Date.now(),
        region: publicRule ? { id: publicRule.id, name: `${publicRule.sido} ${publicRule.sigungu}` } : null,
        recycleDays: prefs.homeSchedule?.recycleDays ?? [],
        recycleTime: prefs.homeSchedule?.recycleTime ?? null,
        events: loadLocalEditableEvents(),
        awayWindows: daily.awayWindows,
        errands: daily.errands,
        shopping: daily.shopping,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [publicRule?.id, prefs.homeSchedule, daily, events.length]
  );

  useEffect(() => {
    if (!bridge.linked || bridge.backend !== "online") return;
    const t = window.setTimeout(() => void putSnapshot(snapshot).catch(() => undefined), 1500);
    const iv = window.setInterval(() => void putSnapshot({ ...snapshot, updatedAt: Date.now() }).catch(() => undefined), 60_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(iv);
    };
  }, [snapshot, bridge.linked, bridge.backend]);

  const decide = async (cmd: InboxCommand, approve: boolean) => {
    setState((s) => ({ pending: s.pending.filter((p) => p.id !== cmd.id) }));
    if (approve) await execute(cmd);
    else {
      seen.add(cmd.id);
      await postResult(cmd.id, false, "사용자가 앱에서 거절했어요.").catch(() => undefined);
    }
  };

  const head = bridge.pending[0];
  if (!head) return null;
  return (
    <div className="agx-approve" role="alertdialog" aria-labelledby="agx-approve-title" aria-describedby="agx-approve-body">
      <div className="agx-approve-eyebrow">
        <span className="agx-dot on" aria-hidden="true" />
        {head.agentName}가 부탁을 보냈어요{bridge.pending.length > 1 ? ` · 외 ${bridge.pending.length - 1}건` : ""}
      </div>
      <p id="agx-approve-title" className="agx-approve-title">
        {describeCommand(head)}
      </p>
      <p id="agx-approve-body" className="agx-approve-body">
        실행해도 마음에 안 들면 언제든 되돌릴 수 있어요.
      </p>
      <div className="agx-approve-row">
        <button type="button" className="agx-btn ghost" onClick={() => void decide(head, false)}>
          안 할래요
        </button>
        <button type="button" className="agx-btn solid" onClick={() => void decide(head, true)} autoFocus>
          실행
        </button>
      </div>
    </div>
  );
};

function describeCommand(cmd: InboxCommand): string {
  const a = inboxToAction(cmd);
  switch (a.type) {
    case "text":
      return `“${a.text}”`;
    case "calendar":
      return `달력에 ${a.day} ${hhmm(a.startMin)}~${hhmm(a.endMin)} '${a.title}' 넣기`;
    case "undo":
      return "방금 한 일 되돌리기";
    case "sort":
      return `'${a.item}' 버리는 법 알려 주기`;
    case "invalid":
      return a.reason;
  }
}

/* ───────── 작은 아이콘·도움 UI ───────── */

const AgentGlyph: React.FC<{ id: AgentSetupGuide["id"] }> = ({ id }) => {
  switch (id) {
    case "claude-desktop":
    case "claude-code":
    case "claude-duet":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
        </svg>
      );
    case "cursor":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 4l14 7.5-6.2 2.1L10.7 20 5 4z" />
        </svg>
      );
    case "chatgpt-dots":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <circle cx="8" cy="9" r="2.2" />
          <circle cx="16" cy="9" r="2.2" />
          <circle cx="12" cy="15.8" r="2.2" />
        </svg>
      );
    case "pickle":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <rect x="6" y="4" width="12" height="16" rx="6" />
          <path d="M10 9h.01M14 13h.01M10 15h.01" strokeWidth="2.4" />
        </svg>
      );
  }
};

function relTime(ts: number | null): string {
  if (!ts) return "아직 사용 전";
  const m = Math.round((Date.now() - ts) / 60_000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}시간 전` : `${Math.round(h / 24)}일 전`;
}

function useCountdown(until: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [until]);
  if (!until) return null;
  const left = Math.max(0, Math.round((until - now) / 1000));
  const pct = Math.max(0, Math.min(100, Math.round((left / 600) * 100)));
  return { left, pct, label: `${Math.floor(left / 60)}분 ${String(left % 60).padStart(2, "0")}초` };
}

const CopyField: React.FC<{ value: string; label: string; buttonText?: string; onCopied?: () => void }> = ({
  value,
  label,
  buttonText = "복사",
  onCopied,
}) => {
  const [done, setDone] = useState(false);
  return (
    <div className="agx-copy">
      <code aria-label={label}>{value}</code>
      <button
        type="button"
        className="agx-btn mini"
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setDone(true);
            onCopied?.();
            window.setTimeout(() => setDone(false), 1600);
          });
        }}
      >
        {done ? "복사됨 ✓" : buttonText}
      </button>
    </div>
  );
};

/* ───────── 홈 카드: 초등학생도 혼자 끝내는 3단계 자동 연결 마법사 ───────── */

export const AgentConnectCard: React.FC = () => {
  const bridge = useBridge();
  const { prefs, daily, regionalBundle, events } = useAppData();
  const showToast = useAppStore((s) => s.showToast);

  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [guideId, setGuideId] = useState<AgentSetupGuide["id"]>("claude-desktop");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedRemoteUrl, setCopiedRemoteUrl] = useState(false);
  const [restartNotice, setRestartNotice] = useState<string | null>(null);
  const [sampleReply, setSampleReply] = useState<{ text: string; reply: string } | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showServerUrlEdit, setShowServerUrlEdit] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => agentBackendBase());

  const countdown = useCountdown(code?.expiresAt ?? null);
  const activeCode = code && countdown && countdown.left > 0 ? code.code : null;
  const backend = agentBackendBase();
  const isLocalServer = isLocalBackendUrl(backend);
  const guides = useMemo(() => buildAgentSetupGuides(backend, activeCode), [backend, activeCode]);
  const guide = guides.find((g) => g.id === guideId) ?? guides[0];
  const hh = bridge.household;
  const detection = bridge.detection;

  const hasLiveLocalCreds = Boolean(detection?.credentialsReady && (hh?.agents.length ?? 0) > 0);
  const isTargetConnected = useCallback(
    (t: { configured: boolean } | null | undefined) => Boolean(t?.configured && hasLiveLocalCreds),
    [hasLiveLocalCreds]
  );

  const installedLocalTargets = useMemo(() => (detection?.targets ?? []).filter((t) => t.installed), [detection]);
  const unconfiguredInstalled = useMemo(
    () => installedLocalTargets.filter((t) => !isTargetConnected(t) && !t.configBroken),
    [installedLocalTargets, isTargetConnected]
  );
  const selectedLocalTarget = useMemo(
    () => (guide.localTarget ? (detection?.targets ?? []).find((t) => t.id === guide.localTarget) ?? null : null),
    [detection, guide.localTarget]
  );

  const hasConnectedAgent = (hh?.agents.length ?? 0) > 0;
  const currentStep = bridge.backend === "offline" || !bridge.linked ? 1 : !hasConnectedAgent ? 2 : 3;

  // 연결 서버가 꺼져 있을 때 3초마다 자동으로 다시 확인해 켜지자마자 넘어간다.
  useEffect(() => {
    if (bridge.backend !== "offline") return;
    const iv = window.setInterval(() => {
      if (document.hidden) return;
      void checkAgentBackend().then((h) => {
        if (h.online) setState({ backend: "online", localAutoSetup: h.localAutoSetup });
      });
    }, 3000);
    return () => window.clearInterval(iv);
  }, [bridge.backend]);

  // 처음 감지 결과에서 설치된 AI가 있으면 자동으로 그 카드를 먼저 선택해 준다.
  const autoPickedRef = useRef(false);
  useEffect(() => {
    if (autoPickedRef.current || !detection) return;
    const best = detection.targets.find((t) => t.installed) ?? detection.targets[0];
    if (best) {
      setGuideId(best.id);
      autoPickedRef.current = true;
    }
  }, [detection]);

  // 원격 연결 코드가 화면에 떠 있는 동안 3초마다 연결 완료 여부를 확인해 자동으로 축하 화면으로 넘긴다.
  const prevAgentCountRef = useRef(hh?.agents.length ?? 0);
  useEffect(() => {
    const count = hh?.agents.length ?? 0;
    if (count > prevAgentCountRef.current && activeCode) {
      setCode(null);
      fireCelebration();
      showToast("AI 친구가 연결됐어요!");
    }
    prevAgentCountRef.current = count;
  }, [hh?.agents.length, activeCode, showToast]);

  useEffect(() => {
    if (!bridge.linked || !activeCode) return;
    const iv = window.setInterval(() => {
      if (document.hidden) return;
      void getHousehold()
        .then((info) => setState({ household: info }))
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(iv);
  }, [bridge.linked, activeCode]);

  // 원격 AI 탭을 열었을 때 숫자가 비어 있으면 바로 새 6자리 코드를 발급해 준다.
  useEffect(() => {
    if (!bridge.linked || guide.mode !== "remote-oauth" || activeCode) return;
    let alive = true;
    void createLinkCode()
      .then((c) => alive && setCode(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge.linked, guide.mode, activeCode]);

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "잠시 뒤에 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const refreshDetection = async () => {
    if (!state.localAutoSetup) return;
    const d = await detectLocalAgentsApi().catch(() => null);
    if (d) setState({ detection: d });
  };

  const start = () =>
    guard(async () => {
      await ensureHousehold();
      const [info, health] = await Promise.all([getHousehold(), checkAgentBackend()]);
      setState({ linked: true, household: info, backend: "online", localAutoSetup: health.localAutoSetup });
      if (health.localAutoSetup) {
        const d = await detectLocalAgentsApi().catch(() => null);
        if (d) setState({ detection: d });
      }
      setCode(await createLinkCode());
    });

  const recheck = () =>
    guard(async () => {
      setState({ backend: "checking" });
      const h = await checkAgentBackend();
      setState({ backend: h.online ? "online" : "offline", localAutoSetup: h.localAutoSetup });
      if (h.online && state.linked && h.localAutoSetup) await refreshDetection();
    });

  const autoConnect = (opts: { target?: LocalTargetId; allInstalled?: boolean }) =>
    guard(async () => {
      await ensureHousehold();
      const res = await autoConnectLocalAgentsApi(opts);
      setState({
        linked: true,
        household: res.household,
        detection: res.detection,
        selfTest: res.selfTest,
        backend: "online",
      });
      const restartNeeded = res.results.find((r) => r.needsRestart);
      setRestartNotice(restartNeeded ? restartNeeded.restartHint : null);
      if (res.selfTest.ok) {
        fireCelebration();
        showToast(`${res.results.map((r) => r.name).join(" · ")} 자동 연결이 끝났어요!`);
      } else {
        showToast("설정은 끝났어요. 아래 연결 시험 결과를 확인해 주세요.");
      }
    });

  const removeLocalConfig = (target: LocalTargetId) =>
    guard(async () => {
      const res = await uninstallLocalAgentApi(target);
      setState({ detection: res.detection });
      showToast("이 AI 앱의 연결 설정을 깔끔하게 뺐어요.");
    });

  const runSelfTest = async () => {
    setTesting(true);
    try {
      if (bridge.localAutoSetup) {
        const res = await runLocalSelfTestApi();
        setState({ selfTest: res.selfTest });
        if (res.ok) {
          fireCelebration();
          showToast("연결 시험 통과! AI가 앱과 잘 대화해요.");
        } else {
          showToast("아직 연결이 덜 됐어요. 위 안내를 확인해 주세요.");
        }
      } else {
        const info = await getHousehold();
        setState({ household: info });
        const ok = info.agents.length > 0;
        setState({
          selfTest: {
            ok,
            toolCount: 9,
            statusText: ok ? `${info.agents[0].name} 연결 확인됨` : "",
            steps: [
              { id: "server", label: "연결 서버 확인", ok: true, detail: "서버가 정상으로 켜져 있어요." },
              {
                id: "agent",
                label: "연결된 AI 확인",
                ok,
                detail: ok ? `${info.agents.map((a) => a.name).join(", ")} 연결돼 있어요.` : "아직 연결된 원격 AI가 없어요.",
              },
            ],
          },
        });
        if (ok) fireCelebration();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "시험에 실패했어요.");
    } finally {
      setTesting(false);
    }
  };

  const trySampleInApp = async (text: string) => {
    const out = await executeCommandText({ prefs, daily, regionalBundle, events, showToast }, text, "command");
    setSampleReply({ text, reply: out.summary });
  };

  const saveServerUrl = () =>
    guard(async () => {
      const next = updateAgentBackendUrl(serverUrlInput);
      setServerUrlInput(next);
      setCode(null);
      setRestartNotice(null);
      setState({ linked: false, household: null, detection: null, selfTest: null, backend: "checking" });
      const h = await checkAgentBackend();
      setState({ backend: h.online ? "online" : "offline", localAutoSetup: h.localAutoSetup });
      setShowServerUrlEdit(false);
      showToast(h.online ? "새 연결 서버에 붙었어요!" : "주소를 저장했어요. 서버가 켜져 있는지 확인해 주세요.");
    });

  const update = (patch: Parameters<typeof patchHousehold>[0]) => guard(async () => setState({ household: await patchHousehold(patch) }));

  const status = bridge.backend === "offline" ? "off" : bridge.linked && hh ? "on" : "idle";
  const statusText =
    status === "off"
      ? "도우미 꺼짐"
      : status === "on"
        ? hasConnectedAgent
          ? `AI ${Math.max(hh!.agents.length, 1)}개 연결됨`
          : "AI 고르는 중"
        : "시작 전";

  return (
    <section className="card agx-card" aria-labelledby="agx-title">
      <header className="agx-head">
        <div>
          <div className="agx-eyebrow">말로 시키는 자동 도우미</div>
          <h2 id="agx-title" className="agx-title">
            AI 친구 연결하기
          </h2>
        </div>
        <span className={`agx-status ${status}`} role="status">
          <span className={`agx-dot ${status === "on" ? "on" : status === "off" ? "off" : ""}`} aria-hidden="true" />
          {statusText}
        </span>
      </header>
      <p className="agx-lede">클로드·커서·챗지피티 같은 AI 친구를 버튼 몇 번으로 연결해요. 한 번 연결하면 말 한마디로 달력과 장보기를 대신 적어 줘요.</p>

      {/* 3단계 진행 표시줄 */}
      <ol className="agx-stepper" aria-label="연결 단계">
        {[
          { n: 1, label: "도우미 켜기" },
          { n: 2, label: "AI 연결" },
          { n: 3, label: "시험·체험" },
        ].map((s) => {
          const done = currentStep > s.n || (s.n === 3 && bridge.selfTest?.ok);
          const active = currentStep === s.n && !done;
          return (
            <li key={s.n} className={`agx-step${done ? " done" : active ? " active" : ""}`}>
              <span className="agx-step-num" aria-hidden="true">
                {done ? "✓" : s.n}
              </span>
              <span>{s.label}</span>
            </li>
          );
        })}
      </ol>

      {/* ───────── 1단계: 서버 꺼짐 안내 (3초 자동 감지) ───────── */}
      {bridge.backend === "offline" && (
        <div className="agx-panel agx-offline">
          <div className="agx-panel-head">
            <b>1단계 · 먼저 연결 도우미를 켜 주세요</b>
            <span className="agx-pulse-note">켜지면 자동으로 넘어가요…</span>
          </div>
          <ol className="agx-easy-list">
            <li>
              <b>가장 쉬운 방법</b>: 앱 폴더 안의 <code>아름_에이전트_연결_켜기.command</code>를 두 번 클릭하세요.
            </li>
            <li>
              <b>터미널을 아신다면</b>: 아래 글자를 복사해서 실행하세요.
            </li>
          </ol>
          <CopyField value="npm run backend" label="연결 서버 실행 명령" />
          <div className="agx-btn-row">
            <button type="button" className="agx-btn solid" onClick={() => void recheck()} disabled={busy}>
              {busy ? "확인 중…" : "켰어요! 다시 확인"}
            </button>
            <button type="button" className="agx-btn ghost" onClick={() => setShowServerUrlEdit((v) => !v)}>
              인터넷 주소 넣기
            </button>
          </div>
          {showServerUrlEdit && (
            <div className="agx-url-box">
              <input
                type="url"
                className="agx-input"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="https://내-서버-주소.workers.dev"
                aria-label="연결 서버 주소"
              />
              <button type="button" className="agx-btn mini solid" onClick={() => void saveServerUrl()} disabled={busy}>
                저장
              </button>
            </div>
          )}
        </div>
      )}

      {/* ───────── 1단계: 서버 켜짐, 연결 시작 버튼 ───────── */}
      {bridge.backend !== "offline" && !bridge.linked && (
        <div className="agx-start-hero">
          <p className="agx-sub">준비 끝! 아래 버튼을 누르면 내 컴퓨터에 깔린 AI 친구를 자동으로 찾아 드려요.</p>
          <button type="button" className="agx-btn solid wide agx-cta" onClick={() => void start()} disabled={busy || bridge.backend === "checking"}>
            {busy ? "AI 친구 찾는 중…" : "연결 시작"}
          </button>
        </div>
      )}

      {/* ───────── 2단계 & 3단계: 자동 연결 마법사 ───────── */}
      {bridge.linked && hh && (
        <>
          {/* 내 컴퓨터 AI 한 번에 자동 연결 매직 배너 */}
          {bridge.localAutoSetup && unconfiguredInstalled.length > 0 && (
            <div className="agx-magic">
              <div className="agx-magic-copy">
                <span className="agx-badge-warm">자동 발견</span>
                <b>
                  이 컴퓨터에서 {unconfiguredInstalled.map((t) => t.name).join(" · ")}
                  {unconfiguredInstalled.length === 1 ? "을(를)" : "을"} 찾았어요!
                </b>
                <p>복잡한 설정 파일이나 영어 명령어 없이 버튼 한 번으로 자동 연결해 드려요.</p>
              </div>
              <button
                type="button"
                className="agx-btn solid wide agx-cta"
                disabled={busy}
                onClick={() => void autoConnect({ allInstalled: true })}
              >
                {busy ? "자동으로 연결하는 중…" : unconfiguredInstalled.length > 1 ? `찾은 AI ${unconfiguredInstalled.length}개 한 번에 자동 연결` : `${unconfiguredInstalled[0].name} 버튼 한 번으로 자동 연결`}
              </button>
            </div>
          )}

          {/* AI 친구 선택 카드 그리드 */}
          <div className="agx-block">
            <div className="agx-block-head">
              <b>{hasConnectedAgent ? "다른 AI 친구도 연결할까요?" : "2단계 · 쓰는 AI 친구를 눌러 주세요"}</b>
              {bridge.localAutoSetup && (
                <button type="button" className="quiet-link" disabled={busy} onClick={() => void guard(refreshDetection)}>
                  다시 찾기
                </button>
              )}
            </div>
            <div className="agx-grid" role="tablist" aria-label="연결할 에이전트">
              {guides.map((g) => {
                const localInfo = g.localTarget ? detection?.targets.find((t) => t.id === g.localTarget) : null;
                const connected = isTargetConnected(localInfo);
                const badge = connected
                  ? { text: "연결됨 ✓", tone: "ok" }
                  : localInfo?.installed
                    ? { text: "설치됨", tone: "warm" }
                    : g.mode === "local-auto"
                      ? { text: "자동 연결", tone: "muted" }
                      : { text: "웹·주소", tone: "muted" };
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="tab"
                    aria-selected={g.id === guide.id}
                    className={`agx-ai-card${g.id === guide.id ? " on" : ""}${connected ? " connected" : ""}`}
                    onClick={() => {
                      setGuideId(g.id);
                      setCopiedRemoteUrl(false);
                    }}
                  >
                    <span className="agx-ai-top">
                      <span className="agx-ai-icon">
                        <AgentGlyph id={g.id} />
                      </span>
                      <span className={`agx-pill ${badge.tone}`}>{badge.text}</span>
                    </span>
                    <b className="agx-ai-name">{g.name}</b>
                    <small className="agx-ai-desc">{g.shortDesc}</small>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 선택한 AI별 맞춤 연결 가이드 */}
          <div className="agx-guide-card" role="tabpanel">
            {guide.mode === "local-auto" && guide.localTarget ? (
              <>
                <div className="agx-guide-title">
                  <b>{guide.name} 연결하기</b>
                  <small title={selectedLocalTarget?.displayPath}>이 컴퓨터에 자동으로 저장돼요</small>
                </div>

                {selectedLocalTarget?.configBroken && (
                  <div className="agx-warn">
                    기존 설정 파일({selectedLocalTarget.displayPath})에 문법 오류가 있어서 안전하게 건드리지 않았어요.
                  </div>
                )}

                {bridge.localAutoSetup ? (
                  <div className="agx-auto-actions">
                    <button
                      type="button"
                      className="agx-btn solid wide"
                      disabled={busy || Boolean(selectedLocalTarget?.configBroken)}
                      onClick={() => void autoConnect({ target: guide.localTarget })}
                    >
                      {busy
                        ? "자동 설정 중…"
                        : isTargetConnected(selectedLocalTarget)
                          ? `${guide.name} 다시 연결하고 시험하기`
                          : `${guide.name} 버튼 한 번으로 자동 연결하기`}
                    </button>
                    {isTargetConnected(selectedLocalTarget) && (
                      <div className="agx-inline-meta">
                        <span className="agx-ok-text">✓ 설정 파일이 자동으로 준비돼 있어요.</span>
                        <button type="button" className="quiet-link" disabled={busy} onClick={() => void removeLocalConfig(guide.localTarget!)}>
                          설정에서 빼기
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="agx-sub-box">
                    <p className="agx-sub">원격 서버 모드에서는 앱 폴더 터미널에서 아래 한 줄을 실행해 연결해요.</p>
                    <CopyField value={guide.copy} label={guide.copyLabel} />
                  </div>
                )}

                {restartNotice && (
                  <div className="agx-notice-good" role="status">
                    <b>딱 한 가지만 더!</b> {restartNotice}
                  </div>
                )}

                <ol className="agx-steps-ol">
                  {guide.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </>
            ) : (
              <>
                <div className="agx-guide-title">
                  <b>{guide.name} 연결하기</b>
                  <small>3단계만 차례대로 눌러 보세요</small>
                </div>

                {isLocalServer && (
                  <div className="agx-warn">
                    <b>잠깐! 웹 AI는 인터넷 주소가 필요해요</b>
                    <p>
                      지금 주소(<code>127.0.0.1</code>)는 내 컴퓨터 안에서만 열려요. 내 컴퓨터 AI(Claude 앱·Cursor)는 지금 바로 자동 연결할 수 있고, 웹 AI를 쓰려면 Cloudflare 등에 올린 인터넷 주소를 아래에 넣어야 해요.
                    </p>
                    <div className="agx-btn-row">
                      <button type="button" className="agx-btn mini solid" onClick={() => setGuideId("claude-desktop")}>
                        내 컴퓨터 AI 연결하기
                      </button>
                      <button type="button" className="agx-btn mini ghost" onClick={() => setShowServerUrlEdit((v) => !v)}>
                        인터넷 주소 넣기
                      </button>
                    </div>
                  </div>
                )}

                {showServerUrlEdit && (
                  <div className="agx-url-box">
                    <input
                      type="url"
                      className="agx-input"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="https://내-서버-주소.workers.dev"
                      aria-label="인터넷 연결 서버 주소"
                    />
                    <button type="button" className="agx-btn mini solid" onClick={() => void saveServerUrl()} disabled={busy}>
                      저장
                    </button>
                  </div>
                )}

                <div className="agx-remote-steps">
                  <div className={`agx-rstep${copiedRemoteUrl ? " done" : " active"}`}>
                    <div className="agx-rstep-head">
                      <span className="agx-rstep-num">{copiedRemoteUrl ? "✓" : "1"}</span>
                      <b>연결 주소를 복사하세요</b>
                    </div>
                    <CopyField
                      value={guide.copy}
                      label={`${guide.name} 연결 주소`}
                      buttonText="주소 복사"
                      onCopied={() => setCopiedRemoteUrl(true)}
                    />
                  </div>

                  <div className={`agx-rstep${copiedRemoteUrl ? " active" : ""}`}>
                    <div className="agx-rstep-head">
                      <span className="agx-rstep-num">2</span>
                      <b>{guide.name} 설정에 붙여 넣으세요</b>
                    </div>
                    <p className="agx-sub">{guide.steps[1]}</p>
                    {guide.openUrl && (
                      <a className="agx-btn mini ghost agx-ext-link" href={guide.openUrl} target="_blank" rel="noopener noreferrer">
                        {guide.openLabel ?? "설정 화면 열기"} ↗
                      </a>
                    )}
                  </div>

                  <div className="agx-rstep">
                    <div className="agx-rstep-head">
                      <span className="agx-rstep-num">3</span>
                      <b>로그인 창이 뜨면 아래 숫자 6자리를 넣으세요</b>
                    </div>
                    <CodeDigitCard
                      activeCode={activeCode}
                      countdown={countdown}
                      busy={busy}
                      onRefresh={() => void guard(async () => setCode(await createLinkCode()))}
                    />
                  </div>
                </div>

                {guide.id === "pickle" && detection?.manualSnippet && (
                  <details className="agx-mini-details">
                    <summary>맥 앱에서 설정 파일로 직접 붙이시나요?</summary>
                    <p className="agx-sub">먼저 위 자동 연결을 한 번 켜 두고, 아래 내용을 Pickle MCP 설정에 붙여 넣으세요.</p>
                    <CopyField value={detection.manualSnippet} label="다른 MCP 앱용 설정 JSON" buttonText="설정 복사" />
                  </details>
                )}
              </>
            )}
          </div>

          {/* ───────── 3단계: 연결 시험 & 첫 심부름 체험 ───────── */}
          <div className="agx-test-card">
            <div className="agx-block-head">
              <b>3단계 · 잘 연결됐나 바로 시험해 보기</b>
              <button type="button" className="agx-btn mini solid" onClick={() => void runSelfTest()} disabled={testing || busy}>
                {testing ? "시험 중…" : bridge.selfTest?.ok ? "다시 시험" : "지금 시험하기"}
              </button>
            </div>

            {bridge.selfTest ? (
              <ul className="agx-checks" aria-live="polite">
                {bridge.selfTest.steps.map((st) => (
                  <li key={st.id} className={st.ok ? "ok" : "fail"}>
                    <span className="agx-check-ic" aria-hidden="true">
                      {st.ok ? "✓" : "!"}
                    </span>
                    <span>
                      <b>{st.label}</b>
                      <small>{st.detail}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="agx-sub">버튼을 누르면 AI가 이 앱에 인사하고 도구를 제대로 찾는지 자동으로 확인해 줘요.</p>
            )}

            <div className="agx-prompts">
              <div className="agx-section-lbl">AI한테 이렇게 말해 보세요 (누르면 복사돼요)</div>
              <div className="agx-prompt-grid">
                {AGENT_SAMPLE_PROMPTS.map((p) => (
                  <div key={p.id} className="agx-prompt-item">
                    <button
                      type="button"
                      className="agx-prompt-main"
                      onClick={() => {
                        void navigator.clipboard?.writeText(p.text).then(() => showToast(`“${p.text}” 복사했어요! AI 채팅창에 붙여 넣어 보세요.`));
                      }}
                    >
                      <b>“{p.text}”</b>
                      <small>{p.hint}</small>
                    </button>
                    <button type="button" className="agx-prompt-try" onClick={() => void trySampleInApp(p.text)} title="앱에서 바로 결과 미리 보기">
                      미리 해보기
                    </button>
                  </div>
                ))}
              </div>
              {sampleReply && (
                <div className="agx-sample-out" role="status">
                  <b>“{sampleReply.text}” 실행 결과:</b> {sampleReply.reply}
                </div>
              )}
            </div>
          </div>

          {/* ───────── 방금 AI가 해 준 일 (있을 때만 바로 표시) ───────── */}
          {bridge.activity.length > 0 && (
            <div className="agx-section" aria-live="polite">
              <div className="agx-section-lbl">방금 AI가 해 준 일</div>
              {bridge.activity.slice(0, 5).map((a) => (
                <div key={a.id} className="agx-row">
                  <span className={`agx-dot ${a.ok ? "on" : "off"}`} aria-hidden="true" />
                  <span className="sp">
                    <b>{a.agentName}</b>
                    <small>{a.summary}</small>
                  </span>
                  <small className="agx-time">{relTime(a.ts)}</small>
                </div>
              ))}
            </div>
          )}

          {/* ───────── 안전 설정 · 자세히 보기 (접이식) ───────── */}
          <div className="agx-section">
            <button
              type="button"
              className="agx-acc-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span>
                <b>안전 설정 · 연결 관리</b>
                <small>
                  {hh.approvalMode === "confirm" ? "물어보고 실행" : "바로 실행"} · 연결된 AI {hh.agents.length}개
                </small>
              </span>
              <span aria-hidden="true">{showAdvanced ? "접기 ▲" : "열기 ▼"}</span>
            </button>

            {showAdvanced && (
              <div className="agx-acc-body">
                <div className="agx-section-lbl">AI가 할 수 있는 일 (안전 잠금)</div>
                <div className="agx-perms">
                  {(Object.keys(SCOPE_LABEL) as AgentScope[]).map((s) => (
                    <label key={s} className="agx-perm">
                      <span>
                        <b>{SCOPE_LABEL[s].label}</b>
                        <small>{SCOPE_LABEL[s].hint}</small>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={hh.scopes[s]}
                        disabled={busy}
                        onChange={(e) => void update({ scopes: { ...hh.scopes, [s]: e.target.checked } })}
                      />
                    </label>
                  ))}
                </div>

                <div className="agx-section-lbl">부탁을 받았을 때</div>
                <div className="agx-seg" role="radiogroup" aria-label="실행 방식">
                  {(
                    [
                      ["auto", "바로 실행"],
                      ["confirm", "확인 후 실행"],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={hh.approvalMode === v}
                      className={hh.approvalMode === v ? "on" : ""}
                      disabled={busy}
                      onClick={() => void update({ approvalMode: v })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {hh.agents.length > 0 && (
                  <div className="agx-sub-group">
                    <div className="agx-section-lbl">연결된 AI 목록</div>
                    {hh.agents.map((a) => (
                      <div key={a.id} className="agx-row">
                        <span className="agx-avatar" aria-hidden="true">
                          {a.name.slice(0, 1)}
                        </span>
                        <span className="sp">
                          <b>{a.name}</b>
                          <small>
                            {a.kind === "oauth" ? "로그인 연결" : "이 컴퓨터 연결"} · {relTime(a.lastUsedAt)}
                          </small>
                        </span>
                        <button
                          type="button"
                          className="quiet-link"
                          disabled={busy}
                          onClick={() =>
                            void guard(async () => {
                              await revokeAgent(a.id);
                              setState({ household: await getHousehold() });
                            })
                          }
                        >
                          연결 끊기
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="agx-sub-group">
                  <div className="agx-section-lbl">직접 연결할 때 쓰는 숫자 6자리</div>
                  <CodeDigitCard
                    activeCode={activeCode}
                    countdown={countdown}
                    busy={busy}
                    onRefresh={() => void guard(async () => setCode(await createLinkCode()))}
                  />
                  <CopyField value={`npm run agent:connect -- ${activeCode ?? "<숫자6자리>"}`} label="수동 연결 터미널 명령" />
                </div>

                <div className="agx-sub-group">
                  <div className="agx-section-lbl">연결 서버 주소</div>
                  <div className="agx-url-box">
                    <input
                      type="url"
                      className="agx-input"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="http://127.0.0.1:8787"
                      aria-label="연결 서버 주소"
                    />
                    <button type="button" className="agx-btn mini solid" onClick={() => void saveServerUrl()} disabled={busy}>
                      변경
                    </button>
                    {!isLocalServer && (
                      <button
                        type="button"
                        className="agx-btn mini ghost"
                        onClick={() => {
                          setServerUrlInput("");
                          void guard(async () => {
                            updateAgentBackendUrl("");
                            setServerUrlInput(agentBackendBase());
                            const h = await checkAgentBackend();
                            setState({ linked: false, household: null, detection: null, selfTest: null, backend: h.online ? "online" : "offline", localAutoSetup: h.localAutoSetup });
                            showToast("내 컴퓨터 기본 주소로 돌아왔어요.");
                          });
                        }}
                      >
                        기본값
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};

const CodeDigitCard: React.FC<{
  activeCode: string | null;
  countdown: { left: number; pct: number; label: string } | null;
  busy: boolean;
  onRefresh: () => void;
}> = ({ activeCode, countdown, busy, onRefresh }) => {
  const [copied, setCopied] = useState(false);
  if (!activeCode) {
    return (
      <div className="agx-code-box">
        <button type="button" className="agx-btn solid wide" onClick={onRefresh} disabled={busy}>
          새 숫자 6자리 받기
        </button>
      </div>
    );
  }
  const digits = activeCode.split("");
  return (
    <div className="agx-code-box">
      <div className="agx-code" aria-label={`연결 코드 ${digits.join(" ")}`}>
        {digits.slice(0, 3).map((d, i) => (
          <span key={`a${i}`} className="agx-digit">
            {d}
          </span>
        ))}
        <span className="agx-digit-sep" aria-hidden="true">
          ·
        </span>
        {digits.slice(3).map((d, i) => (
          <span key={`b${i}`} className="agx-digit">
            {d}
          </span>
        ))}
      </div>
      <div className="agx-meter" aria-hidden="true">
        <span style={{ width: `${countdown?.pct ?? 0}%` }} />
      </div>
      <div className="agx-code-meta">
        <span>{countdown?.label} 남음 · 한 번만 쓸 수 있어요</span>
        <button
          type="button"
          className="quiet-link"
          onClick={() => {
            void navigator.clipboard?.writeText(activeCode).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? "복사됨 ✓" : "숫자 복사"}
        </button>
      </div>
    </div>
  );
};

