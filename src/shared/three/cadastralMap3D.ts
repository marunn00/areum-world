import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { CadastralBuilding, DropoffPoint, RegionSpatialData } from "@/domain/localDropoff";
import { DROPOFF_KIND_META } from "@/domain/localDropoff";
import { makePaperTexture } from "./studio";

export interface SpatialRuleMapHandle {
  group: THREE.Group;
  update: (
    t: number,
    activeLayer: 0 | 1 | 2,
    selectedDropoffId: string | null,
    hasSigungu: boolean,
    hasHome: boolean
  ) => void;
}

/** Simplified, recognizable South Korea mainland outline in local map coords (x: E-W, y: N-S before rotateX) */
const KOREA_MAINLAND_PTS: Array<[number, number]> = [
  [-0.95, 1.82], // NW Gyeonggi/Ganghwa
  [-0.45, 2.08], // N Gyeonggi
  [0.25, 2.15],  // Cheorwon/Gangwon N
  [0.82, 2.05],  // Goseong
  [1.08, 1.52],  // Gangneung
  [1.22, 0.92],  // Samcheok/Uljin
  [1.28, 0.15],  // Pohang
  [1.25, -0.52], // Ulsan
  [0.98, -0.96], // Busan
  [0.45, -1.16], // Tongyeong/Geoje
  [-0.08, -1.24], // Yeosu
  [-0.78, -1.36], // Haenam/Jindo
  [-1.02, -0.92], // Mokpo
  [-0.98, -0.28], // Gunsan/Buan
  [-1.18, 0.35],  // Taean
  [-0.92, 0.92],  // Incheon
];

const JEJU_PTS: Array<[number, number]> = [
  [-1.08, -1.86],
  [-0.62, -1.78],
  [-0.48, -1.94],
  [-0.78, -2.06],
  [-1.12, -1.98],
];

function makeExtrudedPolygon(pts: Array<[number, number]>, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  pts.forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** Creates a crisp floating label sprite for building heights (e.g. "우리 집 16m · 5F") */
function makeHeightBadgeSprite(text: string, bgHex: string, fgHex: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 72;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = bgHex;
  ctx.beginPath();
  ctx.roundRect(10, 10, 236, 52, 26);
  ctx.fill();
  ctx.strokeStyle = "rgba(15, 23, 42, 0.16)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = fgHex;
  ctx.font = "700 24px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 37);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.95, 0.27, 1);
  return sp;
}

/**
 * Builds the 3-Scale Architectural Public-Rule & Cadastral 3D Map:
 *  - Layer 0 (National): Wide Korea relief map with regional grid & live sigungu beacon
 *  - Layer 1 (Sigungu): Zoomed-in district parcel grid, avenues & recycling station beacons
 *  - Layer 2 (Home Cadastral): 120m×120m simplified cadastral lots + extruded 3D buildings with real heights & walking path
 */
export function buildSpatialRuleMap(
  spatial: RegionSpatialData,
  buildings: CadastralBuilding[]
): SpatialRuleMapHandle {
  const group = new THREE.Group();
  const paperTex = makePaperTexture("#f4f6f4", 0.025);

  /* ════════ LAYER 0: WIDE NATIONAL KOREA MAP ════════ */
  const nationalGroup = new THREE.Group();
  group.add(nationalGroup);

  const seaBase = new THREE.Mesh(
    new RoundedBoxGeometry(5.6, 0.12, 5.8, 4, 0.04),
    new THREE.MeshPhysicalMaterial({
      color: 0xebf3f3,
      map: paperTex,
      roughness: 0.45,
      metalness: 0.02,
      clearcoat: 0.35,
    })
  );
  seaBase.position.y = -0.14;
  seaBase.receiveShadow = true;
  nationalGroup.add(seaBase);

  // Subtle architectural lat/lon grid on the base slab
  const nationalGrid = new THREE.GridHelper(5.2, 16, 0xb8cfcf, 0xd8e6e6);
  nationalGrid.position.y = -0.075;
  nationalGroup.add(nationalGrid);

  // Extruded Korea peninsula + Jeju + Ulleungdo
  const landMat = new THREE.MeshPhysicalMaterial({
    color: 0xfdfdfb,
    roughness: 0.32,
    metalness: 0.02,
    clearcoat: 0.45,
  });
  const peninsula = new THREE.Mesh(makeExtrudedPolygon(KOREA_MAINLAND_PTS, 0.16), landMat);
  peninsula.position.y = -0.06;
  peninsula.castShadow = true;
  peninsula.receiveShadow = true;
  nationalGroup.add(peninsula);

  // Crisp editorial coastline hairline for immediate Korean peninsula readability
  const coastMat = new THREE.LineBasicMaterial({ color: 0x0d7377, transparent: true, opacity: 0.55 });
  const mainCoast = KOREA_MAINLAND_PTS.map(([x, y]) => new THREE.Vector3(x, 0.125, -y));
  mainCoast.push(mainCoast[0].clone());
  nationalGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(mainCoast), coastMat));
  const jejuCoast = JEJU_PTS.map(([x, y]) => new THREE.Vector3(x, 0.085, -y));
  jejuCoast.push(jejuCoast[0].clone());
  nationalGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(jejuCoast), coastMat));

  const jeju = new THREE.Mesh(makeExtrudedPolygon(JEJU_PTS, 0.12), landMat);
  jeju.position.y = -0.06;
  jeju.castShadow = true;
  nationalGroup.add(jeju);

  const ulleung = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.12, 10), landMat);
  ulleung.position.set(1.52, 0.0, -0.58);
  nationalGroup.add(ulleung);

  // Selected sigungu glowing radar ring & vertical beacon on Korea map
  const natBeaconGroup = new THREE.Group();
  natBeaconGroup.position.set(spatial.koreaMapX, 0.14, spatial.koreaMapZ);
  const natRing = new THREE.Mesh(
    new THREE.RingGeometry(0.12, 0.2, 32),
    new THREE.MeshBasicMaterial({ color: 0x0d9488, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
  );
  natRing.rotation.x = -Math.PI / 2;
  const natPin = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.28, 16),
    new THREE.MeshStandardMaterial({ color: 0x0d7377, roughness: 0.25, metalness: 0.15 })
  );
  natPin.rotation.x = Math.PI;
  natPin.position.y = 0.22;
  natBeaconGroup.add(natRing, natPin);
  nationalGroup.add(natBeaconGroup);

  /* ════════ LAYER 1: SIGUNGU DISTRICT PARCEL GRID (ZOOMED IN) ════════ */
  const districtGroup = new THREE.Group();
  group.add(districtGroup);

  const distBase = new THREE.Mesh(
    new RoundedBoxGeometry(4.4, 0.12, 4.4, 4, 0.04),
    new THREE.MeshPhysicalMaterial({
      color: 0xf4f8f7,
      roughness: 0.42,
      metalness: 0.02,
      clearcoat: 0.35,
    })
  );
  distBase.position.y = -0.1;
  distBase.receiveShadow = true;
  districtGroup.add(distBase);

  // District arterial road cross & cadastral zone blocks
  const roadMat = new THREE.MeshStandardMaterial({ color: 0xd9e5e5, roughness: 0.8 });
  const roadH = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.014, 0.26), roadMat);
  roadH.position.y = -0.032;
  const roadV = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.014, 4.2), roadMat);
  roadV.position.y = -0.032;
  districtGroup.add(roadH, roadV);

  // Subtle mid-scale district parcel blocks (28 architectural urban massing tiles)
  const blockMat = new THREE.MeshPhysicalMaterial({ color: 0xe6efef, roughness: 0.38, clearcoat: 0.3 });
  const accentBlockMat = new THREE.MeshPhysicalMaterial({ color: 0x99d5cc, roughness: 0.28, clearcoat: 0.55 });
  const coords = [-1.45, -0.78, 0.78, 1.45];
  coords.forEach((bx, ix) => {
    coords.forEach((bz, iz) => {
      const h = 0.12 + ((ix * 7 + iz * 11 + spatial.regionId.length) % 5) * 0.055;
      const isCenterNear = Math.abs(bx) < 1 && Math.abs(bz) < 1;
      const mesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.46, h, 0.44, 2, 0.02),
        isCenterNear ? accentBlockMat : blockMat
      );
      mesh.position.set(bx, -0.03 + h / 2, bz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      districtGroup.add(mesh);
    });
  });

  // Central highlight square framing "우리 집 동네 필지" inside the sigungu
  const homeFrame = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.48, 4),
    new THREE.MeshBasicMaterial({ color: 0x0d7377, side: THREE.DoubleSide })
  );
  homeFrame.rotation.x = -Math.PI / 2;
  homeFrame.rotation.z = Math.PI / 4;
  homeFrame.position.y = -0.018;
  districtGroup.add(homeFrame);

  /* ════════ LAYER 2: HOME CADASTRAL BLOCK + SIMPLIFIED 3D BUILDINGS WITH HEIGHTS ════════ */
  const cadastralGroup = new THREE.Group();
  group.add(cadastralGroup);

  // Scale: 1 Three.js unit = 25 meters (so 100m×100m neighborhood = 4.0×4.0 units)
  const M_TO_UNIT = 1 / 25;

  const lotGround = new THREE.Mesh(
    new RoundedBoxGeometry(4.2, 0.12, 4.2, 4, 0.035),
    new THREE.MeshPhysicalMaterial({
      color: 0xf7f8f5,
      map: paperTex,
      roughness: 0.62,
      metalness: 0.01,
    })
  );
  lotGround.position.y = -0.09;
  lotGround.receiveShadow = true;
  cadastralGroup.add(lotGround);

  // Cadastral parcel lot lines (지적도 필지 경계선)
  const lotGrid = new THREE.GridHelper(4.0, 10, 0x99b8b8, 0xd4e2e2);
  lotGrid.position.y = -0.025;
  cadastralGroup.add(lotGrid);

  // Subtle neighborhood alleyways
  const alleyMat = new THREE.MeshStandardMaterial({ color: 0xe3eaea, roughness: 0.88 });
  const alleyA = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.01, 0.24), alleyMat);
  alleyA.position.set(0, -0.024, -0.58);
  const alleyB = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.01, 4.0), alleyMat);
  alleyB.position.set(-0.66, -0.024, 0);
  cadastralGroup.add(alleyA, alleyB);

  let homeRoofBeacon: THREE.Mesh | null = null;

  const homeMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.2,
    metalness: 0.03,
    clearcoat: 0.85,
  });
  const homeCapMat = new THREE.MeshStandardMaterial({
    color: 0x0d7377,
    roughness: 0.28,
    metalness: 0.12,
  });
  const neighborMat = new THREE.MeshPhysicalMaterial({
    color: 0xe9eef0,
    roughness: 0.45,
    metalness: 0.02,
    clearcoat: 0.25,
  });
  const civicMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeae8,
    roughness: 0.36,
    clearcoat: 0.4,
  });
  const commercialMat = new THREE.MeshPhysicalMaterial({
    color: 0xf1ece3,
    roughness: 0.42,
    clearcoat: 0.3,
  });
  const parcelBorderMat = new THREE.LineBasicMaterial({ color: 0x64888a, transparent: true, opacity: 0.65 });
  const floorBandMat = new THREE.LineBasicMaterial({ color: 0x9fb3b5, transparent: true, opacity: 0.45 });

  buildings.forEach((b) => {
    const bw = b.w * M_TO_UNIT;
    const bd = b.d * M_TO_UNIT;
    const bh = Math.max(0.22, b.heightM * M_TO_UNIT * 1.15); // slight architectural clarity scale
    const bx = b.x * M_TO_UNIT;
    const bz = b.z * M_TO_UNIT;

    const bGroup = new THREE.Group();
    bGroup.position.set(bx, -0.02, bz);

    // Cadastral parcel outline around the lot (slightly larger than building footprint)
    const lotW = bw + 0.14;
    const lotD = bd + 0.14;
    const lotPts = [
      new THREE.Vector3(-lotW / 2, 0.005, -lotD / 2),
      new THREE.Vector3(lotW / 2, 0.005, -lotD / 2),
      new THREE.Vector3(lotW / 2, 0.005, lotD / 2),
      new THREE.Vector3(-lotW / 2, 0.005, lotD / 2),
      new THREE.Vector3(-lotW / 2, 0.005, -lotD / 2),
    ];
    bGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(lotPts), parcelBorderMat));

    const mat =
      b.role === "home"
        ? homeMat
        : b.role === "civic"
        ? civicMat
        : b.role === "commercial"
        ? commercialMat
        : neighborMat;

    // Main simplified architectural massing volume
    const mainMesh = new THREE.Mesh(new RoundedBoxGeometry(bw, bh, bd, 2, 0.018), mat);
    mainMesh.position.y = bh / 2;
    mainMesh.castShadow = true;
    mainMesh.receiveShadow = true;
    bGroup.add(mainMesh);

    // Optional L-shaped annex wing for realistic Korean multi-family cadastral footprints
    if (b.lShaped) {
      const wing = new THREE.Mesh(new RoundedBoxGeometry(bw * 0.45, bh * 0.72, bd * 0.45, 2, 0.015), mat);
      wing.position.set(bw * 0.34, (bh * 0.72) / 2, bd * 0.34);
      wing.castShadow = true;
      wing.receiveShadow = true;
      bGroup.add(wing);
    }

    // Subtle floor elevation hairlines (every 2~3 floors for clean readability)
    const bandStep = b.floors >= 10 ? 3 : 2;
    for (let f = bandStep; f < b.floors; f += bandStep) {
      const fy = (f / b.floors) * bh;
      const ringPts = [
        new THREE.Vector3(-bw / 2 - 0.004, fy, -bd / 2 - 0.004),
        new THREE.Vector3(bw / 2 + 0.004, fy, -bd / 2 - 0.004),
        new THREE.Vector3(bw / 2 + 0.004, fy, bd / 2 + 0.004),
        new THREE.Vector3(-bw / 2 - 0.004, fy, bd / 2 + 0.004),
        new THREE.Vector3(-bw / 2 - 0.004, fy, -bd / 2 - 0.004),
      ];
      bGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), floorBandMat));
    }

    // Rooftop detail & height label
    if (b.role === "home") {
      const cap = new THREE.Mesh(new RoundedBoxGeometry(bw * 0.92, 0.045, bd * 0.92, 2, 0.012), homeCapMat);
      cap.position.y = bh + 0.022;
      bGroup.add(cap);

      homeRoofBeacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.08, 0),
        new THREE.MeshStandardMaterial({ color: 0x0d9488, emissive: 0x0d9488, emissiveIntensity: 0.4, roughness: 0.2 })
      );
      homeRoofBeacon.position.y = bh + 0.24;
      bGroup.add(homeRoofBeacon);

      const badge = makeHeightBadgeSprite(`우리 집 · ${b.heightM}m (${b.floors}F)`, "#0d7377", "#ffffff");
      badge.scale.set(0.86, 0.24, 1);
      badge.position.set(0, bh + 0.36, 0);
      bGroup.add(badge);
    } else if (b.heightM >= 22 || b.role === "civic") {
      const tag = b.role === "civic" ? `주민센터 · ${b.heightM}m` : `${b.heightM}m · ${b.floors}F`;
      const badge = makeHeightBadgeSprite(tag, "rgba(255,255,255,0.92)", "#1e293b");
      badge.scale.set(0.72, 0.2, 1);
      badge.position.set(0, bh + 0.22, 0);
      bGroup.add(badge);
    }

    cadastralGroup.add(bGroup);
  });

  // Recycling Dropoff Pins (shared visually in Layer 1 District & Layer 2 Cadastral)
  const dropoffMeshes: Array<{
    id: string;
    pin: THREE.Group;
    ring: THREE.Mesh;
    routeLine: THREE.Line;
    basePos: THREE.Vector3;
  }> = [];

  spatial.dropoffs.forEach((d: DropoffPoint) => {
    const px = THREE.MathUtils.clamp(d.dx * M_TO_UNIT, -1.75, 1.75);
    const pz = THREE.MathUtils.clamp(d.dz * M_TO_UNIT, -1.75, 1.75);
    const hex = DROPOFF_KIND_META[d.kind].color;
    const pinGroup = new THREE.Group();
    pinGroup.position.set(px, 0.02, pz);

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.34, 10),
      new THREE.MeshStandardMaterial({ color: hex, roughness: 0.3 })
    );
    stem.position.y = 0.17;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 16, 16),
      new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.25, roughness: 0.22 })
    );
    head.position.y = 0.38;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.1, 0.15, 24),
      new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    pinGroup.add(stem, head, ring);
    cadastralGroup.add(pinGroup);

    // Subtle glowing dashed/curved walking route from Home (0, 0) to Dropoff (px, pz)
    const mid = new THREE.Vector3(px * 0.5, 0.08, pz * 0.5);
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.03, 0),
      mid,
      new THREE.Vector3(px, 0.03, pz)
    );
    const routeLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)),
      new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.28 })
    );
    cadastralGroup.add(routeLine);

    dropoffMeshes.push({ id: d.id, pin: pinGroup, ring, routeLine, basePos: new THREE.Vector3(px, 0.02, pz) });
  });

  // Also add clean dropoff pins on Layer 1 district overview
  const districtPins: THREE.Mesh[] = [];
  spatial.dropoffs.forEach((d) => {
    const px = THREE.MathUtils.clamp(d.dx * M_TO_UNIT * 1.05, -1.8, 1.8);
    const pz = THREE.MathUtils.clamp(d.dz * M_TO_UNIT * 1.05, -1.8, 1.8);
    const hex = DROPOFF_KIND_META[d.kind].color;
    const m = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.24, 14),
      new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.2, roughness: 0.25 })
    );
    m.rotation.x = Math.PI;
    m.position.set(px, 0.34, pz);
    districtGroup.add(m);
    districtPins.push(m);
  });

  // Shadow floor
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.ShadowMaterial({ opacity: 0.11 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.22;
  shadowPlane.receiveShadow = true;
  group.add(shadowPlane);

  const layers = [nationalGroup, districtGroup, cadastralGroup];
  const layerScale = [1, 0.01, 0.01];

  return {
    group,
    update: (t, activeLayer, selectedDropoffId, hasSigungu, hasHome) => {
      // Smooth scale + vertical elevation crossfade between 3 spatial scales
      layers.forEach((lg, idx) => {
        const isActive = idx === activeLayer;
        const targetS = isActive ? 1.0 : 0.001;
        layerScale[idx] = THREE.MathUtils.lerp(layerScale[idx], targetS, 0.14);
        lg.visible = layerScale[idx] > 0.02;
        lg.scale.setScalar(Math.max(0.001, layerScale[idx]));
        lg.position.y = THREE.MathUtils.lerp(lg.position.y, isActive ? 0 : idx < activeLayer ? -0.6 : 0.6, 0.14);
      });

      // Layer 0 pulse on selected sigungu beacon
      const pulse = 1 + Math.sin(t * 3.0) * 0.18;
      natRing.scale.setScalar(pulse);
      natPin.position.y = 0.24 + Math.sin(t * 2.4) * 0.04;

      // Layer 1 pulse
      homeFrame.scale.setScalar(1 + Math.sin(t * 2.5) * 0.05);
      districtPins.forEach((m, i) => {
        m.position.y = 0.34 + Math.sin(t * 2.5 + i * 0.9) * 0.04;
      });
      accentBlockMat.opacity = hasSigungu ? 1.0 : 0.65;
      accentBlockMat.transparent = !hasSigungu;

      // Layer 2 home beacon + selected dropoff route pulse
      if (homeRoofBeacon) {
        homeRoofBeacon.rotation.y = t * 1.4;
        homeRoofBeacon.position.y += Math.sin(t * 3.2) * 0.0012;
      }
      homeCapMat.color.setHex(hasHome ? 0x0d7377 : 0x64748b);

      dropoffMeshes.forEach((dm, i) => {
        const picked = selectedDropoffId ? dm.id === selectedDropoffId : i === 0;
        dm.pin.scale.setScalar(THREE.MathUtils.lerp(dm.pin.scale.x, picked ? 1.32 : 0.92, 0.14));
        dm.ring.scale.setScalar(picked ? 1.2 + Math.sin(t * 3.6) * 0.25 : 1.0);
        const lineMat = dm.routeLine.material as THREE.LineBasicMaterial;
        lineMat.opacity = picked ? 0.95 : 0.16;
      });
    },
  };
}
