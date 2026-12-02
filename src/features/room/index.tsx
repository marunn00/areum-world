import React, { useRef, useState } from "react";
import type { FeatureFlags, FeatureModule } from "@/core/featureRegistry";
import { useAppStore } from "@/core/featureRegistry";
import { useAppData } from "@/core/useAppData";
import { appendEvent, db, resetAllData, seedDemoData, updatePrefs } from "@/core/db";
import { recClient } from "@/core/recClient";
import { ACHIEVEMENTS, DECOR, isDecorUnlocked, type DecorItem } from "@/domain/achievements";
import { decryptBackup, encryptBackup } from "@/domain/cryptoBackup";
import { CATS } from "@/domain/kb";
import { DomainEventSchema, type CategoryId, type UserPrefs } from "@/domain/schemas";
import { CharSprite, RoomCanvas } from "@/shared/pixel/sprites";
import { BottomSheet } from "@/shared/ui/BottomSheet";

type Seg = "room" | "ach" | "backup";

const SEGS: Array<{ id: Seg; label: string }> = [
  { id: "room", label: "내 방·졸업" },
  { id: "ach", label: "도전과제(16)" },
  { id: "backup", label: "백업·설정" },
];

const DECOR_GROUPS: Array<{ type: DecorItem["type"]; label: string }> = [
  { type: "skin", label: "통 친구 색깔" },
  { type: "hat", label: "모자" },
  { type: "room", label: "방 가구" },
  { type: "theme", label: "앱 테마" },
];

const FLAG_LABELS: Record<keyof FeatureFlags, string> = {
  unboxingMode: "언박싱 모드",
  piiAutoBlur: "개인정보 자동 가리기",
  scaffolding4Stage: "4단계 도움 줄이기",
  steamAchievements: "도전과제",
  regional3Layer: "동네 3단계 규칙",
  encryptedBackup: "암호화 백업",
};

const catName = (c: string) => CATS[c as CategoryId]?.name ?? c;

const RoomSection: React.FC = () => {
  const { prefs, derived, unlocked } = useAppData();
  const showToast = useAppStore((s) => s.showToast);

  const cats = Object.keys(derived.mastery) as CategoryId[];
  const mastered = cats.filter((c) => derived.mastery[c].stage === "mastered");
  const graduated = cats.filter((c) => derived.mastery[c].stage === "graduated");

  const confirmGrad = async (c: CategoryId) => {
    await updatePrefs({ graduatedConfirmed: { ...prefs.graduatedConfirmed, [c]: Date.now() } });
    await appendEvent("MASTERY_STAGE_CHANGED", { category: c, prevStage: 3, nextStage: 4 });
    showToast(`${catName(c)} 친구가 졸업했어요! 🎓`);
  };

  const resume = async (c: CategoryId) => {
    const next = { ...prefs.graduatedConfirmed };
    delete next[c];
    await updatePrefs({ graduatedConfirmed: next });
    await appendEvent("MASTERY_STAGE_CHANGED", { category: c, prevStage: 4, nextStage: 3 });
    showToast(`${catName(c)} 친구와 다시 연습해요.`);
  };

  const select = (d: DecorItem) => {
    if (!isDecorUnlocked(d, unlocked)) return;
    if (d.type === "skin") void updatePrefs({ skin: d.id });
    else if (d.type === "hat") void updatePrefs({ hat: d.id });
    else if (d.type === "theme") void updatePrefs({ theme: d.id as UserPrefs["theme"] });
    else void updatePrefs({ room: prefs.room.includes(d.id) ? prefs.room.filter((x) => x !== d.id) : [...prefs.room, d.id] });
  };

  const isOn = (d: DecorItem) =>
    d.type === "skin" ? prefs.skin === d.id : d.type === "hat" ? prefs.hat === d.id : d.type === "theme" ? prefs.theme === d.id : prefs.room.includes(d.id);

  return (
    <>
      <div className="card">
        <h2 className="card-h">내 방</h2>
        <RoomCanvas skin={prefs.skin} hat={prefs.hat} room={prefs.room} graduatedCount={graduated.length} />
      </div>

      <div className="card">
        <h2 className="card-h">졸업식</h2>
        {mastered.length === 0 ? (
          <p className="sub-text">아직 졸업 준비를 마친 통 친구가 없어요. 도움 없이 여러 날 맞히면 졸업식을 열 수 있어요.</p>
        ) : (
          mastered.map((c) => (
            <div key={c} className="row nowrap" style={{ minHeight: 44, marginBottom: 6 }}>
              <div className="sp">
                <b>{CATS[c].icon} {CATS[c].name}</b>
                <div className="tiny">혼자서도 잘해요. 졸업을 확정할까요?</div>
              </div>
              <button type="button" className="btn pri" onClick={() => void confirmGrad(c)}>졸업 확정하기</button>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <h2 className="card-h">마당에서 쉬는 졸업 도우미 ({graduated.length})</h2>
        {graduated.length === 0 ? (
          <p className="sub-text">졸업한 친구가 생기면 마당에서 쉬어요.</p>
        ) : (
          graduated.map((c) => (
            <div key={c} className="row nowrap" style={{ minHeight: 44, marginBottom: 6 }}>
              <div className="sp">
                <b>🎓 {CATS[c].name}</b>
                <div className="tiny">마당에서 쉬는 중</div>
              </div>
              <button type="button" className="btn" onClick={() => void resume(c)}>다시 연습하기</button>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <h2 className="card-h">
          <span>꾸미기</span>
          <CharSprite skin={prefs.skin} hat={prefs.hat} size={36} />
        </h2>
        <p className="sub-text">도전과제를 달성하면 열려요. 경험치나 코인은 쓰지 않아요.</p>
        {DECOR_GROUPS.map((g) => (
          <div key={g.type} style={{ marginBottom: 12 }}>
            <div className="tiny" style={{ fontWeight: 700 }}>{g.label}</div>
            <div className="chips">
              {DECOR.filter((d) => d.type === g.type).map((d) => {
                const open = isDecorUnlocked(d, unlocked);
                const on = isOn(d);
                return (
                  <button
                    key={`${d.type}-${d.id}`}
                    type="button"
                    className={`chip${on ? " on" : ""}`}
                    style={{ minHeight: 44, flexDirection: "column", alignItems: "flex-start", opacity: open ? 1 : 0.55 }}
                    disabled={!open}
                    aria-pressed={on}
                    onClick={() => select(d)}
                  >
                    <span>{open ? "" : "🔒 "}{d.name}</span>
                    {!open && <span className="tiny" style={{ margin: 0, fontWeight: 400 }}>{d.reqDesc}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );
};

const AchievementSection: React.FC = () => {
  const { unlocked } = useAppData();
  const done = ACHIEVEMENTS.filter((a) => unlocked[a.id]).length;
  return (
    <div className="card">
      <h2 className="card-h">
        <span>도전과제</span>
        <span className="pill ok">{done} / {ACHIEVEMENTS.length} 달성</span>
      </h2>
      <p className="sub-text">보상은 모양과 칭호뿐이에요. 달성 비율은 추정값이에요.</p>
      <div className="ach-grid">
        {ACHIEVEMENTS.map((a) => {
          const got = !!unlocked[a.id];
          const masked = a.hidden && !got;
          return (
            <div key={a.id} className={`ach-card tier-${a.rarityTier}${got ? "" : " locked"}`}>
              <div className="row nowrap">
                <b className="sp" style={{ fontSize: 14 }}>{masked ? "???" : a.name}</b>
                <span className={`pill ${got ? "ok" : ""}`}>{got ? "달성" : "미달성"}</span>
              </div>
              <div className="tiny">{masked ? "숨겨진 도전과제예요. 달성하면 조건이 공개돼요." : a.condition}</div>
              <div className="tiny">달성률 {a.rarityEst}</div>
              <div className="tiny">🎁 {a.reward}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const BackupSection: React.FC = () => {
  const { prefs, events } = useAppData();
  const flags = useAppStore((s) => s.flags);
  const toggleFlag = useAppStore((s) => s.toggleFlag);
  const showToast = useAppStore((s) => s.showToast);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const exportBackup = async () => {
    setBusy(true);
    try {
      const barcodeDict = await db.barcodeDict.toArray();
      const enc = await encryptBackup({ version: 3, exportedAt: Date.now(), prefs, events, barcodeDict }, password);
      const url = URL.createObjectURL(new Blob([enc], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `areum-backup-${new Date().toISOString().slice(0, 10)}.areum`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("암호화 백업 파일을 저장했어요.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "백업에 실패했어요.");
    } finally {
      setBusy(false);
    }
  };

  const importBackup = async (file: File) => {
    setBusy(true);
    try {
      const data = await decryptBackup<{ version: number; prefs: UserPrefs; events: unknown[]; barcodeDict?: Array<{ barcode: string; productId: string; productName: string; brand: string; confirmedAt: number; confirmCount: number; source: "user_confirmed" }> }>(await file.text(), password);
      if (data.version !== 3 || !Array.isArray(data.events) || !data.prefs) throw new Error("지원하지 않는 백업 형식이에요.");
      const parsed = DomainEventSchema.array().parse(data.events);
      await db.transaction("rw", db.events, db.kvState, db.barcodeDict, async () => {
        await db.events.clear();
        await db.events.bulkAdd(parsed);
        await db.kvState.put({ key: "user_prefs", value: data.prefs, updatedAt: Date.now() });
        if (Array.isArray(data.barcodeDict)) {
          await db.barcodeDict.clear();
          if (data.barcodeDict.length) await db.barcodeDict.bulkAdd(data.barcodeDict);
        }
      });
      showToast(`기록 ${parsed.length}건을 복원했어요.`);
    } catch (e) {
      showToast(e instanceof SyntaxError || (e instanceof DOMException && e.name === "OperationError") ? "암호가 맞지 않거나 파일이 손상됐어요." : e instanceof Error ? e.message : "복원에 실패했어요.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const seed = async () => {
    setBusy(true);
    try {
      await recClient.load();
      await seedDemoData(await recClient.sampleForDemo());
      showToast("14일치 데모 데이터를 채웠어요.");
    } catch {
      showToast("데모 데이터를 채우지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    await resetAllData();
    setResetOpen(false);
    showToast("모든 데이터를 초기화했어요.");
  };

  return (
    <>
      {flags.encryptedBackup && (
      <div className="card">
        <h2 className="card-h">암호화 백업</h2>
        <p className="sub-text">기록·설정·바코드 사전을 AES-GCM으로 암호화해 파일로 보관해요. 암호는 저장되지 않으니 꼭 기억해 주세요.</p>
        <label className="tiny" htmlFor="backup-pw" style={{ fontWeight: 700 }}>백업 암호 (4자 이상)</label>
        <input
          id="backup-pw"
          className="input-box"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ marginBottom: 10 }}
        />
        <div className="row">
          <button type="button" className="btn pri sp" disabled={busy || password.length < 4} onClick={() => void exportBackup()}>
            백업 내보내기
          </button>
          <button type="button" className="btn sp" disabled={busy || password.length < 4} onClick={() => fileRef.current?.click()}>
            백업 가져오기
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".areum,text/plain"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importBackup(f);
          }}
        />
        <p className="tiny">가져오면 지금 기록이 백업 내용으로 바뀌어요.</p>
      </div>
      )}

      <div className="card">
        <h2 className="card-h">기능 켜고 끄기</h2>
        {(Object.keys(FLAG_LABELS) as Array<keyof FeatureFlags>).map((k) => (
          <div key={k} className="row nowrap" style={{ minHeight: 44 }}>
            <span className="sp">{FLAG_LABELS[k]}</span>
            <button
              type="button"
              className={`btn sm${flags[k] ? " pri" : ""}`}
              style={{ minHeight: 44, minWidth: 64 }}
              role="switch"
              aria-checked={flags[k]}
              aria-label={FLAG_LABELS[k]}
              onClick={() => toggleFlag(k)}
            >
              {flags[k] ? "켜짐" : "꺼짐"}
            </button>
          </div>
        ))}
      </div>

      <div className="card">
        <h2 className="card-h">데모 · 초기화</h2>
        <p className="sub-text">데모 데이터를 채우면 지금 기록이 지워지고 14일치 예시 기록으로 바뀌어요.</p>
        <div className="row">
          <button type="button" className="btn sp" disabled={busy} onClick={() => void seed()}>14일 데모 데이터 채우기</button>
          <button type="button" className="btn bad sp" onClick={() => setResetOpen(true)}>전체 초기화</button>
        </div>
      </div>

      <BottomSheet open={resetOpen} title="전체 초기화" onClose={() => setResetOpen(false)}>
        <p>기록, 설정, 사진, 바코드 사전이 모두 지워지고 되돌릴 수 없어요. 먼저 백업을 해 두는 걸 권해요. 정말 초기화할까요?</p>
        <div className="row">
          <button type="button" className="btn sp" onClick={() => setResetOpen(false)}>취소</button>
          <button type="button" className="btn bad sp" onClick={() => void reset()}>모두 지우기</button>
        </div>
      </BottomSheet>
    </>
  );
};

const RoomTab: React.FC = () => {
  const [seg, setSeg] = useState<Seg>("room");
  const steamOn = useAppStore((s) => s.flags.steamAchievements);
  const visibleSegs = steamOn ? SEGS : SEGS.filter((s) => s.id !== "ach");
  const activeSeg = !steamOn && seg === "ach" ? "room" : seg;
  return (
    <div>
      <div className="seg-bar" role="tablist">
        {visibleSegs.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={activeSeg === s.id}
            className={`seg-btn${activeSeg === s.id ? " on" : ""}`}
            style={{ minHeight: 44 }}
            onClick={() => setSeg(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      {activeSeg === "room" && <RoomSection />}
      {activeSeg === "ach" && <AchievementSection />}
      {activeSeg === "backup" && <BackupSection />}
    </div>
  );
};

export const roomModule: FeatureModule = {
  id: "room",
  name: "방·업적",
  description: "내 방 꾸미기, 졸업식, 도전과제, 백업과 설정을 한곳에서 관리해요.",
  navItem: { id: "room", label: "방·업적", icon: "game", order: 5 },
  Component: RoomTab,
};
