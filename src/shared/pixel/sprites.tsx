import React from "react";
import type { CategoryId } from "@/domain/schemas";

const OL = "#2b2b3a";

function renderRects(rows: string[], pal: Record<string, string>, dy = 0) {
  const rects: React.ReactElement[] = [];
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) {
      const c = r[x];
      const col = pal[c];
      if (c === "." || !col) continue;
      let run = 1;
      while (r[x + run] === c) run++;
      rects.push(<rect key={`${x}-${y}-${dy}`} x={x} y={y + dy} width={run} height={1.02} fill={col} />);
      x += run - 1;
    }
  });
  return rects;
}

const ICONS: Record<string, string[]> = {
  scan: ["...oooo...", "oooo..oooo", "o........o", "o...oo...o", "o..o..o..o", "o...oo...o", "o........o", "oooooooooo"],
  log: ["oooooooooo", "o........o", "o.oo.ooo.o", "o........o", "o.oo.ooo.o", "o........o", "o.oo.ooo.o", "o........o", "oooooooooo"],
  rec: ["....oo....", "...o..o...", "ooo....ooo", "o........o", ".o......o.", "..o....o..", ".o..oo..o.", ".o.o..o.o.", "oo......oo"],
  stats: ["o.........", "o.....ooo.", "o.....o.o.", "o.ooo.o.o.", "o.o.o.o.o.", "o.o.o.o.o.", "o.o.o.o.o.", "oooooooooo"],
  game: ["....oo....", "...oooo...", "..oo..oo..", ".oo....oo.", "oo......oo", ".o......o.", ".o..oo..o.", ".o..oo..o.", ".oooooooo."],
};

export const PixelNavIcon: React.FC<{ name: "scan" | "log" | "rec" | "stats" | "game" }> = ({ name }) => {
  const rows = ICONS[name] || ICONS.scan;
  const w = Math.max(...rows.map((r) => r.length));
  return (
    <svg viewBox={`0 0 ${w} ${rows.length}`} shapeRendering="crispEdges" aria-hidden="true">
      {renderRects(rows, { o: "currentColor" })}
    </svg>
  );
};

const BIN_LID = ["......oooo......", "......o..o......", ".oooooooooooooo.", "oLllllllllllllLo", "oLLLLLLLLLLLLLLo", "oooooooooooooooo"];
const BIN_BODY = [
  ".oBBBBBBBBBBBBo.", ".obBBBBBBBBBBBo.", ".obBBBBBBBBBBBo.", ".obBBBBBBBBBBBo.",
  ".obBBBBBBBBBBBo.", ".obBBBBBBBBBBBo.", ".obDDDDDDDDDDDo.", ".obBBBBBBBBBBBo.",
  "..obBBBBBBBBBo..", "..obBBBBBBBBBo..", "..oooooooooooo..", "...oo......oo...",
];
const FACE_N = ["................", "................", "....wk....wk....", "....kk....kk....", "...pp..oo..pp..."];
const FACE_H = ["................", "................", "....k......k....", "...k.k....k.k...", "...p..kkkk..p...", ".......pp......."];

export interface BinFriendDef {
  k: CategoryId;
  short: string;
  say: string;
  c: { L: string; l: string; B: string; b: string; D: string };
}

export const BIN_FRIENDS: BinFriendDef[] = [
  { k: "vinyl", short: "비닐", say: "나는 비닐 친구! 과자·커피 봉지도 내 담당이야.", c: { L: "#9b6bd6", l: "#c7a6f0", B: "#b58ae6", b: "#9b6bd6", D: "#7e4fc0" } },
  { k: "pet", short: "투명페트", say: "투명 페트병만 와! 라벨 떼고 꾹 눌러서~", c: { L: "#3e98e0", l: "#9fd4ff", B: "#7cc2f5", b: "#4aa3e8", D: "#2f86cc" } },
  { k: "plastic", short: "플라스틱", say: "깨끗이 헹군 플라스틱 용기는 나한테 줘!", c: { L: "#eaa91f", l: "#ffe08a", B: "#ffd25e", b: "#f2b632", D: "#d9961a" } },
  { k: "paper", short: "종이", say: "종이는 테이프·송장 떼고 납작하게 펴 줘.", c: { L: "#c07f40", l: "#ecc193", B: "#e0a868", b: "#c98a4b", D: "#a86d33" } },
  { k: "carton", short: "종이팩", say: "우유팩은 일반 종이랑 섞지 말고 나한테만!", c: { L: "#3fae66", l: "#a3e8b7", B: "#77d695", b: "#4cbf72", D: "#2f9e55" } },
  { k: "can", short: "캔·병", say: "캔이랑 유리병은 헹궈서 이리 와~", c: { L: "#7d899c", l: "#c9d2de", B: "#aab5c4", b: "#8a96a8", D: "#6b778a" } },
  { k: "general", short: "종량제", say: "재활용이 안 되는 건 종량제 봉투로… 내가 받아 줄게.", c: { L: "#e0525d", l: "#ffb0b5", B: "#f58890", b: "#e8616b", D: "#c9434e" } },
];

export const BIN_OF: Partial<Record<CategoryId, CategoryId>> = {
  vinyl: "vinyl",
  pet: "pet",
  plastic: "plastic",
  paper: "paper",
  carton: "carton",
  can: "can",
  glass: "can",
  general: "general",
};

export const BinSprite: React.FC<{ colors: BinFriendDef["c"]; happy?: boolean }> = ({ colors, happy }) => {
  const pal = { o: OL, k: OL, w: "#fff", p: "#ff9fb0", ...colors };
  return (
    <svg viewBox="0 0 16 18" shapeRendering="crispEdges" aria-hidden="true">
      <g>{renderRects(BIN_LID, pal, happy ? -1 : 0)}</g>
      <g>{renderRects(BIN_BODY, pal, 6)}</g>
      <g>{renderRects(happy ? FACE_H : FACE_N, pal, 6)}</g>
    </svg>
  );
};

const ITEM_SPR: Record<string, { rows: string[]; pal: Record<string, string> }> = {
  coffee: { rows: ["..oooooooo..", "..oSSSSSSo..", "..oooooooo..", "..oSwSSSSo..", ".oSSwSSSSSo.", ".oSSNNNNSSo.", ".oSNNkkNNSo.", ".oSNNNNNNSo.", ".oSSNNNNSSo.", ".oSSSSSSSso.", ".oSSSSSSSso.", ".oooooooooo."], pal: { o: OL, S: "#c9d2de", s: "#9aa6b8", w: "#fff", N: "#a5683a", k: "#5a3418" } },
  pet: { rows: ["....oooo....", "....oCCo....", "....oooo....", "...oTTTTo...", "..oTwTTTTo..", "..oTwTTTTo..", "..oRRRRRRo..", "..oRRRRRRo..", "..oTwTTTTo..", "..oTTTTTTo..", "..oTTTTTTo..", "...oooooo..."], pal: { o: OL, C: "#2f86cc", T: "#bfe6ff", w: "#fff", R: "#5ee58a" } },
  delivery: { rows: ["............", "............", ".oooooooooo.", "oTTTTTTTTTTo", "oTwwTTTTTTTo", "oooooooooooo", ".oKRRKKRRKo.", ".oKKRRRKKKo.", ".oKKKKKKKKo.", "..oKKKKKKo..", "...oooooo...", "............"], pal: { o: OL, T: "#e6f3fb", w: "#fff", K: "#4a4a5c", R: "#ef5a4a" } },
  milk: { rows: ["....oooo....", "...oWWWWo...", "..oWWWWWWo..", ".oooooooooo.", ".oWWWWWWWWo.", ".oUUUUUUUUo.", ".oUWWUUUUUo.", ".oUWWUUUUUo.", ".oUUUUUUUUo.", ".oWWWWWWWWo.", ".oWWWWWWWWo.", ".oooooooooo."], pal: { o: OL, W: "#fff", U: "#5aa9ff" } },
  box: { rows: ["............", "............", "oooooooooooo", "oNNNNYYNNNNo", "onnnnYYnnnno", "oooooooooooo", "oNNNNNNNNNNo", "oNNNNNNNNNNo", "oNwwwNNNNNNo", "oNwwwNNNNNNo", "oNNNNNNNNNNo", "oooooooooooo"], pal: { o: OL, N: "#e0a868", n: "#c98a4b", Y: "#f6dd9a", w: "#fff" } },
  can: { rows: ["...oooooo...", "..oSSSSSSo..", "..oooooooo..", "..oGwGGGGo..", "..oGwGGGGo..", "..oGwYYYGo..", "..oGwYYYGo..", "..oGwGGGGo..", "..oGwGGGGo..", "..oooooooo..", "..oSSSSSSo..", "...oooooo..."], pal: { o: OL, S: "#c9d2de", G: "#3cbc6c", w: "#a8efc2", Y: "#ffd25e" } },
  icebox: { rows: ["............", "oooooooooooo", "oSSSSSSSSSSo", "oSsSsSsSsSSo", "oooooooooooo", "oNNNNNNNNNNo", "oNNNNNNNNNNo", "oNNUUUUUUNNo", "oNNUWUUWUNNo", "oNNUUUUUUNNo", "oNNNNNNNNNNo", "oooooooooooo"], pal: { o: OL, S: "#e6ecf2", s: "#aab5c4", N: "#e0a868", U: "#5aa9ff", W: "#fff" } },
  glass: { rows: ["....oooo....", "....oGGo....", "....oGGo....", "...oGGGGo...", "..oGwGGGGo..", "..oGwGGGGo..", "..oLLLLLLo..", "..oLLLLLLo..", "..oGwGGGGo..", "..oGwGGGGo..", "..oGGGGGGo..", "...oooooo..."], pal: { o: OL, G: "#4fa36a", w: "#bfe9c9", L: "#f6e7c1" } },
  bone: { rows: ["............", "........oo..", ".......oWWo.", "......oWWWWo", ".....oWWWoo.", "....oWWWo...", "...oWWWo....", ".ooWWWo.....", "oWWWWo......", "oWWWo.......", ".oWWo.......", "..oo........"], pal: { o: OL, W: "#fff4dc" } },
};

export type ItemSpriteKey = keyof typeof ITEM_SPR;

export const ItemSprite: React.FC<{ name: ItemSpriteKey }> = ({ name }) => {
  const def = ITEM_SPR[name] || ITEM_SPR.coffee;
  return (
    <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      {renderRects(def.rows, def.pal)}
    </svg>
  );
};

// Kenney CC0 64x64 spritesheet
const SHEET_POS: Record<string, [number, number]> = {
  plant: [0, 0], bin: [16, 0], lamp: [32, 0], rug: [48, 0],
  window: [0, 16], shelf: [16, 16],
  char_green: [32, 16], char_sky: [48, 16], char_sun: [0, 32], char_rose: [16, 32],
  hat_sprout: [32, 32], hat_cap: [48, 32], hat_ribbon: [0, 48], hat_crown: [16, 48],
};

function SheetTile({ name, x, y, size }: { name: string; x: number; y: number; size: number }) {
  const pos = SHEET_POS[name];
  if (!pos) return null;
  return (
    <svg x={x} y={y} width={size} height={size} viewBox={`${pos[0]} ${pos[1]} 16 16`} overflow="hidden">
      <image href="./assets/sprites.png" x={0} y={0} width={64} height={64} style={{ imageRendering: "pixelated" }} />
    </svg>
  );
}

const SKIN_BIN: Record<string, CategoryId> = { green: "carton", sky: "pet", sun: "plastic", rose: "general" };

const BIN_HATS: Record<string, { rows: string[]; pal: Record<string, string> }> = {
  sprout: { rows: ["......gg.gg.....", ".......ggg......", "........g.......", "........g......."], pal: { g: "#4cbf72" } },
  cap: { rows: ["................", ".....oooooo.....", "....oCCCCCCo....", "...oCCCCCCCCCo.."], pal: { o: OL, C: "#3e98e0" } },
  ribbon: { rows: ["................", "................", "...oRRo..oRRo...", "...oRRRooRRRo..."], pal: { o: OL, R: "#ff7a93" } },
  crown: { rows: ["....Y..YY..Y....", "....YYYYYYYY....", "....YrYYYYrY....", "....oooooooo...."], pal: { o: OL, Y: "#ffd25e", r: "#e0525d" } },
};

function binCharRects(skin: string, hat: string) {
  const friend = BIN_FRIENDS.find((f) => f.k === (SKIN_BIN[skin] || "carton")) || BIN_FRIENDS[0];
  const pal = { o: OL, k: OL, w: "#fff", p: "#ff9fb0", ...friend.c };
  const h = BIN_HATS[hat];
  return (
    <>
      <g>{renderRects(BIN_LID, pal, 4)}</g>
      <g>{renderRects(BIN_BODY, pal, 10)}</g>
      <g>{renderRects(FACE_N, pal, 10)}</g>
      {h && <g>{renderRects(h.rows, h.pal)}</g>}
    </>
  );
}

export const CharSprite: React.FC<{ skin: string; hat: string; size?: number }> = ({ skin, hat, size = 36 }) => (
  <svg className="pix" width={size} height={size} viewBox="-3 0 22 22" shapeRendering="crispEdges" aria-hidden="true">
    {binCharRects(skin, hat)}
  </svg>
);

const ROOM_LAYOUT: Record<string, { s: string; size: number; at: Array<[number, number]> }> = {
  rug: { s: "rug", size: 24, at: [[56, 56], [80, 56]] },
  window: { s: "window", size: 32, at: [[8, 8]] },
  shelf: { s: "shelf", size: 32, at: [[96, 8]] },
  lamp: { s: "lamp", size: 32, at: [[128, 8]] },
  plant: { s: "plant", size: 32, at: [[12, 40]] },
  bin: { s: "bin", size: 32, at: [[108, 40]] },
};

export const RoomCanvas: React.FC<{ skin: string; hat: string; room: string[]; graduatedCount?: number }> = ({
  skin,
  hat,
  room,
  graduatedCount = 0,
}) => {
  const order = ["rug", "window", "shelf", "lamp", "plant", "bin"];
  return (
    <svg className="room-svg" viewBox="0 0 160 80" role="img" aria-label="내 방" style={{ width: "100%", height: "auto", border: "2px solid var(--ol)" }}>
      <rect width="160" height="80" fill="#fffdf7" />
      <rect y="56" width="160" height="24" fill="#e9dfc9" />
      <rect y="56" width="160" height="1" fill="#2b2b3a" opacity="0.25" />
      {order.map((id) => {
        if (!room.includes(id)) return null;
        const r = ROOM_LAYOUT[id];
        return r.at.map(([x, y], i) => <SheetTile key={`${id}-${i}`} name={r.s} x={x} y={y} size={r.size} />);
      })}
      <svg x={64} y={24} width={32} height={32} viewBox="-3 0 22 22" shapeRendering="crispEdges">
        {binCharRects(skin, hat)}
      </svg>
      {graduatedCount > 0 && (
        <g>
          <rect x="6" y="64" width="60" height="12" fill="#2b2b3a" />
          <text x="36" y="72.5" textAnchor="middle" fill="#ffd25e" fontSize="6.5" fontWeight="700">
            졸업 도우미 {graduatedCount}명
          </text>
        </g>
      )}
    </svg>
  );
};
