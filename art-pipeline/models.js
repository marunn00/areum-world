// 대표 분리배출 품목·수거함 3D 장면. 단위는 cm(실제 제품 치수 기준), +y 위, 카메라는 +z 쪽.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const V2 = (x, y) => new THREE.Vector2(x, y);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 투명 재질은 가장자리(프레넬)와 하이라이트에서 알파를 올려 크림 배경 위에서도 윤곽이 살아나게 한다.
function clearMat(color, opacity, extra = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    color,
    transparent: true,
    opacity,
    roughness: 0.06,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    ior: 1.5,
    side: THREE.FrontSide,
    depthWrite: false,
    envMapIntensity: 0.7,
    ...extra,
  });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <opaque_fragment>",
      `float fres = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.6);
       float glint = max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b);
       diffuseColor.a = clamp(diffuseColor.a + fres * 0.55 + smoothstep(0.85, 1.15, glint) * 0.4, 0.0, 1.0);
       #include <opaque_fragment>`,
    );
  };
  return m;
}

const std = (color, roughness = 0.55, metalness = 0, extra = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness, metalness, ...extra });

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function noiseTex(w, h, seed, base, amp, stripes = 0) {
  const r = rng(seed);
  return canvasTex(w, h, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const x = (i / 4) % w;
      const n = (r() - 0.5) * amp + (stripes ? Math.sin((x / w) * Math.PI * 2 * stripes) * amp * 0.35 : 0);
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
  });
}

function bumpTex(w, h, seed, dots) {
  const r = rng(seed);
  const t = canvasTex(w, h, (g) => {
    g.fillStyle = "#808080";
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < dots; i++) {
      const x = r() * w;
      const y = r() * h;
      const rad = 3 + r() * 5;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, "rgba(255,255,255,0.55)");
      gr.addColorStop(1, "rgba(128,128,128,0)");
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x, y, rad, 0, Math.PI * 2);
      g.fill();
    }
  });
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function lathe(points, segs = 96) {
  const g = new THREE.LatheGeometry(points, segs);
  g.computeVertexNormals();
  return g;
}

function smoothPath(ctrl, n = 6) {
  const curve = new THREE.SplineCurve(ctrl);
  return curve.getPoints(ctrl.length * n);
}

// 페트병을 찌그러뜨린 모양: 세로로 압축하고 주름을 넣고 앞뒤로 눌러 납작하게.
function crush(geo, { yMax, squash, flat, wrinkle, seed }) {
  const r = rng(seed);
  const ph = r() * 6;
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    if (y < yMax) {
      const t = y / yMax;
      const ang = Math.atan2(z, x);
      const fold = Math.sin(t * Math.PI * 7 + ph + Math.sin(ang * 3) * 0.9) * wrinkle;
      const k = 1 + fold + Math.sin(ang * 5 + t * 9) * wrinkle * 0.5;
      x *= k * (1 + flat * 0.45);
      z *= k * (1 - flat);
      y = y * squash;
    } else {
      y = y - yMax * (1 - squash);
    }
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function droplets(group, seed, count, region) {
  const r = rng(seed);
  const mat = clearMat(0xe9f6ff, 0.35, { roughness: 0.02 });
  for (let i = 0; i < count; i++) {
    const s = 0.12 + r() * 0.18;
    const m = new THREE.Mesh(new THREE.SphereGeometry(s, 20, 14), mat);
    m.scale.set(1, 1.35, 0.6);
    m.position.copy(region(r));
    group.add(m);
  }
}

// ── 투명 페트병 500 ml (높이 21 cm, 지름 6.6 cm)
function petProfile() {
  const pts = [V2(0, 0.25), V2(1.6, 0.05), V2(2.7, 0), V2(3.15, 0.35), V2(3.3, 1.0)];
  for (let i = 0; i <= 28; i++) {
    const y = 1.0 + (i / 28) * 7.2;
    const rib = Math.pow(Math.abs(Math.sin((i / 28) * Math.PI * 7)), 4);
    pts.push(V2(3.3 - rib * 0.2, y));
  }
  pts.push(V2(3.3, 8.6), V2(3.3, 13.0));
  const shoulder = smoothPath([V2(3.3, 13.0), V2(3.2, 14.6), V2(2.6, 16.4), V2(1.7, 17.8), V2(1.36, 18.6)], 8);
  pts.push(...shoulder.slice(1));
  pts.push(V2(1.36, 19.0), V2(1.75, 19.05), V2(1.75, 19.25), V2(1.36, 19.3), V2(1.3, 19.5));
  return pts;
}

function capMesh(r, h, color, ridges = 40) {
  const g = new THREE.CylinderGeometry(r, r, h, ridges * 4, 1, false);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.025 * Math.cos(a * ridges);
    if (Math.abs(p.getY(i)) < h / 2 - 1e-4) p.setXYZ(i, x * k, p.getY(i), z * k);
  }
  g.computeVertexNormals();
  const cap = new THREE.Mesh(g, color);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.98, r, 0.12, 64), color);
  top.position.y = h / 2;
  const grp = new THREE.Group();
  grp.add(cap, top);
  return grp;
}

function pet(state) {
  const g = new THREE.Group();
  const bodyGeo = lathe(petProfile(), 128);
  if (state === 2) crush(bodyGeo, { yMax: 17.8, squash: 0.5, flat: 0.42, wrinkle: 0.08, seed: 7 });
  const plastic = clearMat(0xe4f2ff, 0.05);
  g.add(new THREE.Mesh(bodyGeo, plastic));
  const capY = state === 2 ? 19.5 - 17.8 * 0.5 + 0.75 : 19.5 + 0.75;
  const cap = capMesh(1.55, 1.5, std(0x7fb3e6, 0.38, 0, { clearcoat: 0.6, clearcoatRoughness: 0.25 }));
  cap.position.y = capY;
  g.add(cap);
  const labelMat = std(0xa9d3f2, 0.62, 0, { side: THREE.DoubleSide });
  if (state === 0) {
    const label = new THREE.Mesh(new THREE.CylinderGeometry(3.36, 3.36, 4.4, 128, 1, true), labelMat);
    label.position.y = 10.8;
    g.add(label);
    droplets(g, 3, 14, (r) => {
      const a = r() * Math.PI * 2;
      const y = 2 + r() * 14;
      const rad = y > 13 ? 3.1 - (y - 13) * 0.32 : 3.05;
      return new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
    });
  } else if (state === 1) {
    const label = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.0, 4.4, 96, 1, true, 0.4, Math.PI * 1.55), labelMat);
    label.rotation.set(Math.PI / 2, 0.2, 0.15);
    label.position.set(5.6, 2.2, 1.2);
    g.add(label);
  }
  return g;
}

// ── 알루미늄 캔 355 ml (높이 12.2 cm, 지름 6.6 cm)
function can(state) {
  const g = new THREE.Group();
  const body = [V2(3.3, 1.0), V2(3.3, 10.6)];
  const top = smoothPath([V2(3.3, 10.6), V2(3.15, 11.3), V2(2.8, 11.85), V2(2.72, 12.0)], 8);
  const rim = [V2(2.82, 12.05), V2(2.8, 12.25), V2(2.6, 12.2), V2(2.58, 11.85), V2(0, 11.85)];
  const bottom = [V2(0, 0.6), V2(2.2, 0.15), V2(2.6, 0), V2(3.05, 0.3), V2(3.3, 1.0)];
  const bodyGeo = lathe(body, 128);
  const bottomGeo = lathe(bottom, 128);
  const crushOpt = { yMax: 11.85, squash: 0.36, flat: 0.32, wrinkle: 0.11, seed: 11 };
  const geos = [bodyGeo, lathe([V2(3.3, 10.6), ...top.slice(1), ...rim], 128), bottomGeo];
  if (state === 1) geos.forEach((x) => crush(x, crushOpt));
  const mint = std(0x8fd6b4, 0.32, 0.55, { clearcoat: 0.5, clearcoatRoughness: 0.2 });
  const silver = std(0xd9dde2, 0.22, 1);
  g.add(new THREE.Mesh(geos[0], mint), new THREE.Mesh(geos[1], silver), new THREE.Mesh(geos[2], silver));
  const lidY = state === 1 ? 11.85 * 0.36 : 11.85;
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.9, 48), std(0x2a2d33, 0.6, 0.2));
  hole.scale.set(1.2, 0.75, 1);
  hole.rotation.x = -Math.PI / 2;
  hole.position.set(0, lidY + 0.02, 1.2);
  const tab = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.1, 2.4, 3, 0.05), silver);
  tab.position.set(0, lidY + 0.25, -0.2);
  tab.rotation.x = -0.35;
  g.add(hole, tab);
  if (state === 0) {
    droplets(g, 5, 9, (r) => {
      const a = r() * Math.PI * 2;
      const rad = 0.6 + r() * 1.8;
      return new THREE.Vector3(Math.cos(a) * rad, 11.95, Math.sin(a) * rad);
    });
  } else {
    g.rotation.z = 0.08;
  }
  return g;
}

// ── 초록 유리병 360 ml (높이 21 cm, 지름 6.2 cm)
function glass(state) {
  const g = new THREE.Group();
  const pts = [V2(0, 0.5), V2(2.2, 0.05), V2(2.9, 0), V2(3.1, 0.4), V2(3.1, 11.5)];
  pts.push(...smoothPath([V2(3.1, 11.5), V2(2.95, 13.6), V2(2.1, 16.0), V2(1.35, 17.6), V2(1.25, 18.4)], 8).slice(1));
  pts.push(V2(1.25, 19.9), V2(1.42, 20.0), V2(1.42, 20.4), V2(1.1, 20.45));
  const glassMat = clearMat(0x3fae6a, 0.42, { roughness: 0.04, attenuationColor: 0x2f8f55 });
  g.add(new THREE.Mesh(lathe(pts, 128), glassMat));
  const capMat = std(0xcfd5db, 0.25, 1);
  const cap = capMesh(1.48, 1.7, capMat, 36);
  if (state === 0) {
    cap.position.y = 20.45 - 0.75;
  } else {
    cap.rotation.set(Math.PI / 2, 0, 0.5);
    cap.position.set(5.2, 1.5, 1.5);
    droplets(g, 9, 12, (r) => {
      const a = r() * Math.PI * 2;
      const y = 1.5 + r() * 15;
      const rad = y > 11.5 ? 2.9 - (y - 11.5) * 0.28 : 2.9;
      return new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
    });
  }
  g.add(cap);
  return g;
}

// ── 우유팩 1 L (7 × 7 × 19.5 cm + 지붕 4 cm)
function cartonTexture() {
  return canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = "#fbf7ee";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#9fcdf0";
    g.beginPath();
    g.moveTo(0, h * 0.62);
    for (let x = 0; x <= w; x += 8) g.lineTo(x, h * 0.62 + Math.sin((x / w) * Math.PI * 8) * 14);
    g.lineTo(w, h);
    g.lineTo(0, h);
    g.fill();
    g.fillStyle = "#cfe8f8";
    g.fillRect(0, h * 0.56, w, 10);
  });
}

function gableTop(wd, dp, hh, mat) {
  const hw = wd / 2;
  const hd = dp / 2;
  const v = [
    -hw, 0, hd, hw, 0, hd, hw, hh, 0, -hw, hh, 0,
    hw, 0, -hd, -hw, 0, -hd, -hw, hh, 0, hw, hh, 0,
    -hw, 0, -hd, -hw, 0, hd, -hw, hh, 0,
    hw, 0, hd, hw, 0, -hd, hw, hh, 0,
  ];
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  const fin = new THREE.Mesh(new RoundedBoxGeometry(wd, 1.1, 0.35, 2, 0.12), mat);
  fin.position.y = hh + 0.45;
  const grp = new THREE.Group();
  grp.add(mesh, fin);
  return grp;
}

function carton(state) {
  const g = new THREE.Group();
  const tex = cartonTexture();
  const paper = std(0xffffff, 0.48, 0, { map: tex, clearcoat: 0.35, clearcoatRoughness: 0.4, side: THREE.DoubleSide });
  if (state === 0) {
    const body = new THREE.Mesh(new RoundedBoxGeometry(7, 19.5, 7, 3, 0.25), paper);
    body.position.y = 9.75;
    const roof = gableTop(7, 7, 4, std(0xfbf7ee, 0.5, 0, { side: THREE.DoubleSide, clearcoat: 0.3 }));
    roof.position.y = 19.5;
    const spout = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), std(0xd8d2c4, 0.7));
    spout.position.set(0, 20.5, 3.2);
    spout.rotation.x = -0.7;
    g.add(body, roof, spout);
    droplets(g, 13, 6, (r) => new THREE.Vector3(-1 + r() * 2, 20.4 + r() * 0.6, 3.25 + r() * 0.2));
  } else {
    const net = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const panel = new THREE.Mesh(new RoundedBoxGeometry(6.9, 22, 0.08, 2, 0.03), paper);
      panel.position.x = (i - 1.5) * 7.02;
      panel.rotation.y = (i % 2 ? 1 : -1) * 0.05;
      net.add(panel);
    }
    net.rotation.set(-0.95, 0.25, 0.08);
    net.position.y = 6;
    g.add(net);
    droplets(g, 17, 10, (r) => new THREE.Vector3(-12 + r() * 24, 3 + r() * 6, 3 + r() * 2.5));
  }
  return g;
}

// ── 골판지 택배상자 (30 × 22 × 24 cm)
function kraftMat() {
  return std(0xffffff, 0.86, 0, { map: noiseTex(512, 512, 21, "#c99a63", 22, 64), side: THREE.DoubleSide });
}

function box(state) {
  const g = new THREE.Group();
  const kraft = kraftMat();
  const W = 30;
  const H = 22;
  const D = 24;
  if (state === 2) {
    const tie = std(0xe8dcc0, 0.8);
    for (let i = 0; i < 3; i++) {
      const sheet = new THREE.Mesh(new RoundedBoxGeometry(54, 0.7, 30, 2, 0.25), kraft);
      sheet.position.set(i * 0.8, 0.35 + i * 0.72, i * 0.5);
      sheet.rotation.y = (i - 1) * 0.04;
      g.add(sheet);
    }
    for (const x of [-14, 14]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.22, 12, 64), tie);
      band.scale.set(1.6, 15.6, 1);
      band.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      band.position.set(x, 1.2, 0.5);
      g.add(band);
    }
    g.rotation.x = 0.0;
    return g;
  }
  const body = new THREE.Mesh(new RoundedBoxGeometry(W, H, D, 3, 0.35), kraft);
  body.position.y = H / 2;
  g.add(body);
  const seam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.05, 0.12), std(0x7d5a33, 0.9));
  seam.position.y = H + 0.01;
  if (state === 0) {
    g.add(seam);
    const tapeMat = clearMat(0xd9b07a, 0.55, { roughness: 0.12 });
    const tape = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 0.05, 4.8), tapeMat);
    tape.position.y = H + 0.06;
    g.add(tape);
    for (const sx of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.05, 5, 4.8), tapeMat);
      end.position.set(sx * (W / 2 + 0.06), H - 2.5, 0);
      g.add(end);
    }
    const label = new THREE.Mesh(new RoundedBoxGeometry(10, 0.08, 6.5, 2, 0.03), std(0xfdfcf8, 0.6));
    label.position.set(5.5, H + 0.08, 6.5);
    g.add(label);
  } else {
    const flapW = W / 2;
    for (const sx of [-1, 1]) {
      const flap = new THREE.Mesh(new RoundedBoxGeometry(flapW, 0.45, D - 0.6, 2, 0.15), kraft);
      flap.geometry.translate((sx * flapW) / 2, 0, 0);
      flap.position.set((sx * W) / 2, H, 0);
      flap.rotation.z = sx * 1.15;
      g.add(flap);
    }
    for (const sz of [-1, 1]) {
      const flap = new THREE.Mesh(new RoundedBoxGeometry(W - 0.6, 0.45, D / 3, 2, 0.15), kraft);
      flap.geometry.translate(0, 0, (sz * D) / 6);
      flap.position.set(0, H, (sz * D) / 2);
      flap.rotation.x = -sz * 1.2;
      g.add(flap);
    }
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.8, D - 0.8), std(0x8a6338, 0.95));
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = H - 0.4;
    g.add(inner);
  }
  return g;
}

// ── 배달 플라스틱 용기 (17 × 5.5 × 12 cm, 검정 PP + 투명 뚜껑)
function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r);
  s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r);
  s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
}

function trayShell(mat, W, D, H, wall) {
  const grp = new THREE.Group();
  const outer = roundedRect(W, D, 2.2);
  outer.holes.push(roundedRect(W - wall * 2, D - wall * 2, 2.2 - wall));
  const walls = new THREE.Mesh(
    new THREE.ExtrudeGeometry(outer, { depth: H, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.12, bevelSegments: 4, curveSegments: 24 }),
    mat,
  );
  walls.rotation.x = -Math.PI / 2;
  const floor = new THREE.Mesh(
    new THREE.ExtrudeGeometry(roundedRect(W - 0.2, D - 0.2, 2.1), { depth: 0.3, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3, curveSegments: 24 }),
    mat,
  );
  floor.rotation.x = -Math.PI / 2;
  const lip = new THREE.Mesh(
    new THREE.ExtrudeGeometry((() => {
      const s = roundedRect(W + 1.2, D + 1.2, 2.8);
      s.holes.push(roundedRect(W - 0.2, D - 0.2, 2.1));
      return s;
    })(), { depth: 0.25, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 3, curveSegments: 24 }),
    mat,
  );
  lip.rotation.x = -Math.PI / 2;
  lip.position.y = H;
  grp.add(walls, floor, lip);
  return grp;
}

function tray(state) {
  const g = new THREE.Group();
  const black = std(0x26262c, 0.22, 0, { clearcoat: 1, clearcoatRoughness: 0.12 });
  const W = 17;
  const D = 12;
  const H = 5.5;
  g.add(trayShell(black, W, D, H, 0.35));
  if (state === 0) {
    const r = rng(31);
    const blob = new THREE.Shape();
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rad = 3.2 + Math.sin(a * 3 + 1) * 0.9 + r() * 0.7;
      const x = Math.cos(a) * rad * 1.5;
      const y = Math.sin(a) * rad;
      if (i === 0) blob.moveTo(x, y);
      else blob.lineTo(x, y);
    }
    const sauce = new THREE.Mesh(
      new THREE.ExtrudeGeometry(blob, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.3, bevelSegments: 5 }),
      std(0xc8331f, 0.18, 0, { clearcoat: 1, clearcoatRoughness: 0.05 }),
    );
    sauce.rotation.x = -Math.PI / 2;
    sauce.position.set(-1, 0.45, 0.5);
    g.add(sauce);
  }
  if (state === 2) {
    const lid = trayShell(clearMat(0xf5f9ff, 0.14), W + 0.9, D + 0.9, 1.6, 0.25);
    lid.rotation.x = Math.PI;
    lid.position.y = H + 1.9;
    g.add(lid);
  }
  if (state === 1) {
    droplets(g, 37, 16, (r) => new THREE.Vector3(-7 + r() * 14, 0.6, -4.5 + r() * 9));
  }
  return g;
}

// ── 과자 봉지 (16 × 22 cm 필름 파우치)
function pouchGeo(w, h, puff, seed, sign) {
  const r = rng(seed);
  const geo = new THREE.PlaneGeometry(w, h, 90, 120);
  const p = geo.attributes.position;
  const bumps = Array.from({ length: 26 }, () => [r() * w - w / 2, r() * h - h / 2, 0.8 + r() * 1.6, (r() - 0.5) * 0.5]);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const u = x / w + 0.5;
    const v = y / h + 0.5;
    const edgeV = v < 0.06 || v > 0.94 ? 0 : 1;
    let z = puff * Math.pow(Math.sin(Math.PI * u), 0.55) * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, (v - 0.06) / 0.88))), 0.5) * edgeV;
    for (const [bx, by, br, ba] of bumps) {
      const d = Math.hypot(x - bx, y - by);
      if (d < br) z += ba * (1 - d / br) * (1 - d / br) * edgeV;
    }
    if (!edgeV) z += Math.sin(x * 4.5) * 0.06;
    p.setZ(i, z * sign);
  }
  geo.computeVertexNormals();
  return geo;
}

function vinyl(state) {
  const g = new THREE.Group();
  const puff = state === 0 ? 2.6 : 0.55;
  const outer = std(0xf2876a, 0.28, 0.35, { clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.FrontSide });
  const inner = std(0xd8dce2, 0.18, 1, { side: THREE.BackSide });
  for (const sign of [1, -1]) {
    const geo = pouchGeo(16, 22, puff, sign > 0 ? 41 : 43, sign);
    const front = new THREE.Mesh(geo, sign > 0 ? outer : outer.clone());
    if (sign < 0) front.material.side = THREE.BackSide;
    const lining = new THREE.Mesh(geo, inner);
    if (sign < 0) lining.material = inner.clone();
    if (sign < 0) lining.material.side = THREE.FrontSide;
    g.add(front, lining);
  }
  const band = new THREE.Mesh(new THREE.BoxGeometry(16, 1.3, 0.05), std(0xffb19c, 0.35, 0.2));
  band.position.y = -10.35;
  g.add(band);
  g.rotation.set(-0.35, 0.35, state === 0 ? -0.55 : -0.2);
  g.position.y = 9;
  const scene = new THREE.Group();
  scene.add(g);
  if (state === 0) {
    const r = rng(47);
    const crumbMat = std(0xe0a84e, 0.7);
    for (let i = 0; i < 14; i++) {
      const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.35 + r() * 0.35, 0), crumbMat);
      c.position.set(-7 + r() * 6, 0.3 + r() * 0.4, 1 + r() * 5);
      c.rotation.set(r() * 3, r() * 3, r() * 3);
      scene.add(c);
    }
  }
  return scene;
}

// ── 스티로폼 상자 (30 × 18 × 22 cm)
function foamMat() {
  return std(0xfbfbf8, 0.92, 0, { bumpMap: bumpTex(512, 512, 51, 2600), bumpScale: 0.6, sheen: 0.3 });
}

function styro(state) {
  const g = new THREE.Group();
  const foam = foamMat();
  if (state === 2) {
    const r = rng(53);
    for (let i = 0; i < 7; i++) {
      const s = 3 + r() * 5;
      const geo = new THREE.DodecahedronGeometry(s, 1);
      const p = geo.attributes.position;
      for (let k = 0; k < p.count; k++) p.setXYZ(k, p.getX(k) * (1 + r() * 0.2), p.getY(k) * 0.45, p.getZ(k) * (0.7 + r() * 0.3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, i === 2 ? std(0xf3c0c8, 0.9, 0, { bumpMap: foam.bumpMap, bumpScale: 0.6 }) : foam);
      m.position.set(-7 + r() * 14, s * 0.35, -4 + r() * 8);
      m.rotation.set((r() - 0.5) * 0.6, r() * 3, (r() - 0.5) * 0.6);
      g.add(m);
    }
    return g;
  }
  const body = new THREE.Mesh(new RoundedBoxGeometry(30, 16, 22, 4, 0.9), foam);
  body.position.y = 8;
  const lid = new THREE.Mesh(new RoundedBoxGeometry(31, 3, 23, 4, 0.9), foam);
  lid.position.y = 17.4;
  g.add(body, lid);
  if (state === 0) {
    const tape = new THREE.Mesh(new THREE.BoxGeometry(31.4, 0.06, 4.5), std(0xb98545, 0.35, 0, { clearcoat: 0.8 }));
    tape.position.y = 18.95;
    g.add(tape);
    for (const sx of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.06, 6, 4.5), tape.material);
      end.position.set(sx * 15.75, 16.0, 0);
      g.add(end);
    }
    const label = new THREE.Mesh(new RoundedBoxGeometry(9, 6, 0.1, 2, 0.04), std(0xffffff, 0.55));
    label.position.set(-7, 8, 11.05);
    g.add(label);
  }
  return g;
}

// ── 수거함 (정리 보드용) · 종량제 봉투
function binMesh(color) {
  const g = new THREE.Group();
  const bodyMat = std(0xfaf6ec, 0.45, 0, { clearcoat: 0.6, clearcoatRoughness: 0.3 });
  const tint = std(color, 0.38, 0, { clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(34, 44, 30, 5, 3), bodyMat);
  body.position.y = 22;
  const p = body.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + 22) / 44;
    const k = 0.9 + t * 0.1;
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  body.geometry.computeVertexNormals();
  const band = new THREE.Mesh(new RoundedBoxGeometry(34.6, 11, 30.6, 5, 3), tint);
  band.position.y = 30;
  const lid = new THREE.Mesh(new RoundedBoxGeometry(37, 4.2, 33, 5, 2), tint);
  lid.position.y = 46;
  const slot = new THREE.Mesh(new RoundedBoxGeometry(20, 0.6, 6, 3, 0.28), std(0x2b2b3a, 0.8));
  slot.position.set(0, 48.05, 3);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.7, 16, 48, Math.PI), tint);
  handle.position.set(0, 48, -9);
  const mark = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.85, 20, 64), std(0xffffff, 0.4, 0, { clearcoat: 0.6 }));
  mark.position.set(0, 30, 15.5);
  for (const [x, z] of [[-13, -11], [13, -11], [-13, 11], [13, 11]]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.6, 32), std(0x3a3a46, 0.6));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, 1.6, z);
    g.add(wheel);
  }
  g.add(body, band, lid, slot, handle, mark);
  g.position.y = 1.2;
  return g;
}

function bagMesh() {
  const g = new THREE.Group();
  const pts = smoothPath([V2(0, 0), V2(9, 0.4), V2(13.5, 6), V2(14.5, 18), V2(12.5, 30), V2(6, 37), V2(2.2, 39), V2(1.2, 40)], 10);
  const bagMat = std(0xf6f2ff, 0.38, 0, { clearcoat: 0.7, clearcoatRoughness: 0.25, transmission: 0 });
  const geo = lathe(pts, 96);
  const p = geo.attributes.position;
  const r = rng(61);
  const waves = Array.from({ length: 5 }, () => [r() * 6, r() * 3 + 2]);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    let k = 1;
    for (const [ph, f] of waves) k += Math.sin(a * f + ph + y * 0.2) * 0.025;
    p.setXYZ(i, x * k * 1.08, y, z * k * 0.82);
  }
  geo.computeVertexNormals();
  const bag = new THREE.Mesh(geo, bagMat);
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(13.9, 14.3, 4, 96, 1, true), std(0xe86a5f, 0.4, 0, { side: THREE.DoubleSide }));
  stripe.scale.set(1.15, 1, 0.88);
  stripe.position.y = 16;
  const ears = [-1, 1].map((s) => {
    const e = new THREE.Mesh(new THREE.ConeGeometry(1.6, 6, 24), bagMat);
    e.position.set(s * 2.2, 42, 0);
    e.rotation.z = -s * 0.5;
    return e;
  });
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1.7, 24, 16), bagMat);
  knot.position.y = 40.2;
  g.add(bag, stripe, knot, ...ears);
  return g;
}

export const ITEMS = {
  pet: { build: pet, states: 3 },
  can: { build: can, states: 2 },
  glass: { build: glass, states: 2 },
  carton: { build: carton, states: 2 },
  box: { build: box, states: 3 },
  tray: { build: tray, states: 3 },
  vinyl: { build: vinyl, states: 2 },
  styro: { build: styro, states: 3 },
};

export const BINS = {
  pet: 0x2e7bb5,
  plastic: 0x4c9bd1,
  can: 0x6b7f8c,
  glass: 0x3a9d9d,
  paper: 0x1f8a4c,
  carton: 0x6aa84f,
  vinyl: 0x7b61a8,
  styro: 0x97a8b4,
};

export function buildBin(cat) {
  return cat === "general" ? bagMesh() : binMesh(BINS[cat]);
}
