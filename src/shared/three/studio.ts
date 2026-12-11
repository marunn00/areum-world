import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export interface CameraShot {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface StudioOptions {
  fov?: number;
  initialShot?: CameraShot;
  shadows?: boolean;
  autoRotate?: boolean;
  autoRotateSpeed?: number;
  minPolar?: number;
  maxPolar?: number;
  enableZoom?: boolean;
  onTap?: () => void;
  onFrame?: (elapsed: number, dt: number) => void;
}

export interface StudioController {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  setShot: (shot: CameraShot, immediate?: boolean) => void;
  setShotViaMidpoint: (midShot: CameraShot, endShot: CameraShot, durationSec?: number) => void;
  setAutoRotate: (on: boolean) => void;
  setCinematicTour: (on: boolean) => void;
  dispose: () => void;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach(disposeMaterial);
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const m = mat as THREE.MeshStandardMaterial;
  m.map?.dispose();
  m.bumpMap?.dispose();
  m.roughnessMap?.dispose();
  m.normalMap?.dispose();
  mat.dispose();
}

export type RenderTier = "high" | "mobile" | "low";

export interface RenderQuality {
  tier: RenderTier;
  maxDpr: number;
  antialias: boolean;
  shadowMapSize: number;
  softShadows: boolean;
  /** 투과 재질은 매 프레임 장면을 한 번 더 그리므로 휴대폰에서는 반투명으로 바꾼다. */
  transmission: boolean;
  maxFps: number;
}

export function detectRenderQuality(): RenderQuality {
  if (typeof window === "undefined") return { tier: "high", maxDpr: 2, antialias: true, shadowMapSize: 1024, softShadows: true, transmission: true, maxFps: 60 };
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const memory = nav.deviceMemory ?? 8;
  if (!coarse && cores > 4 && memory > 4) {
    return { tier: "high", maxDpr: 2, antialias: true, shadowMapSize: 1024, softShadows: true, transmission: true, maxFps: 60 };
  }
  if (cores <= 4 || memory <= 3) {
    return { tier: "low", maxDpr: 1, antialias: false, shadowMapSize: 512, softShadows: false, transmission: false, maxFps: 30 };
  }
  return { tier: "mobile", maxDpr: 1.5, antialias: true, shadowMapSize: 512, softShadows: false, transmission: false, maxFps: 60 };
}

function simplifyMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mats = (obj as THREE.Mesh).material;
    for (const mat of Array.isArray(mats) ? mats : mats ? [mats] : []) {
      const m = mat as THREE.MeshPhysicalMaterial;
      if (!m.isMeshPhysicalMaterial || m.transmission <= 0) continue;
      m.opacity = Math.min(m.opacity, Math.max(0.32, 1 - m.transmission * 0.62));
      m.transparent = true;
      m.depthWrite = false;
      m.transmission = 0;
      m.needsUpdate = true;
    }
  });
}

export function createStudioContext(container: HTMLElement, opts: StudioOptions = {}): StudioController | null {
  const quality = detectRenderQuality();
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: quality.antialias,
      alpha: true,
      powerPreference: quality.tier === "high" ? "high-performance" : "default",
    });
  } catch {
    return null;
  }

  const width = Math.max(240, container.clientWidth || 320);
  const height = Math.max(180, container.clientHeight || 240);
  let dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (opts.shadows !== false) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  }

  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "pan-y";
  container.innerHTML = "";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const onChildAdded = (e: { child: THREE.Object3D }) => simplifyMaterials(e.child);
  if (!quality.transmission) scene.addEventListener("childadded", onChildAdded);

  // Offline studio environment reflections (zero external HDR downloads)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.72;
  roomEnv.dispose();
  pmrem.dispose();

  // Soft studio 3-point lighting
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe7eef0, 0.95);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.45);
  keyLight.position.set(4.2, 6.8, 4.5);
  if (opts.shadows !== false) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    keyLight.shadow.radius = 4;
    const d = 4.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xd8f3ee, 0.65);
  rimLight.position.set(-4.5, 3.2, -3.5);
  scene.add(rimLight);

  const camera = new THREE.PerspectiveCamera(opts.fov ?? 34, width / height, 0.1, 60);
  const defaultShot: CameraShot = opts.initialShot ?? { position: [0, 2.2, 5.2], target: [0, 0.2, 0] };

  const targetPos = new THREE.Vector3(...defaultShot.position);
  const targetLook = new THREE.Vector3(...defaultShot.target);
  const curLook = targetLook.clone();
  camera.position.copy(targetPos);
  camera.lookAt(curLook);

  // Spherical orbit state around targetLook
  const spherical = new THREE.Spherical();
  const desiredSpherical = new THREE.Spherical();
  const offset = new THREE.Vector3().subVectors(targetPos, targetLook);
  spherical.setFromVector3(offset);
  desiredSpherical.copy(spherical);

  const minPolar = opts.minPolar ?? 0.25;
  const maxPolar = opts.maxPolar ?? Math.PI * 0.48;
  let autoRotate = opts.autoRotate ?? true;
  const autoRotateSpeed = opts.autoRotateSpeed ?? 0.26;
  let cinematicTour = false;
  let desiredFov = opts.fov ?? 34;

  // Pointer drag orbit + click-vs-drag tap detection
  let dragging = false;
  let downX = 0;
  let downY = 0;
  let downTime = 0;
  let totalTravel = 0;
  let lastX = 0;
  let lastY = 0;
  const el = renderer.domElement;

  // Bezier midpoint camera arc state for predicted intermediate framing
  let arcAnim: {
    startPos: THREE.Vector3;
    midPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startLook: THREE.Vector3;
    midLook: THREE.Vector3;
    endLook: THREE.Vector3;
    startFov: number;
    endFov: number;
    elapsed: number;
    duration: number;
  } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    dragging = true;
    cinematicTour = false;
    downX = e.clientX;
    downY = e.clientY;
    downTime = performance.now();
    totalTravel = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    el.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    totalTravel += Math.hypot(dx, dy);
    lastX = e.clientX;
    lastY = e.clientY;
    if (totalTravel > 5) {
      arcAnim = null;
      desiredSpherical.theta -= dx * 0.0085;
      desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi - dy * 0.0065, minPolar, maxPolar);
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const dtClick = performance.now() - downTime;
    const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
    const wasTap = dragging && totalTravel < 8 && dist < 8 && dtClick < 380;
    dragging = false;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (wasTap) opts.onTap?.();
  };
  const onWheel = (e: WheelEvent) => {
    if (!opts.enableZoom) return;
    e.preventDefault();
    arcAnim = null;
    desiredSpherical.radius = THREE.MathUtils.clamp(desiredSpherical.radius + e.deltaY * 0.003, 2.2, 9.5);
  };

  el.addEventListener("pointerdown", onPointerDown);
  el.addEventListener("pointermove", onPointerMove);
  el.addEventListener("pointerup", onPointerUp);
  el.addEventListener("pointercancel", onPointerUp);
  if (opts.enableZoom) el.addEventListener("wheel", onWheel, { passive: false });

  const ro = new ResizeObserver(() => {
    const w = Math.max(200, container.clientWidth || width);
    const h = Math.max(160, container.clientHeight || height);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  });
  ro.observe(container);

  const reduced = prefersReducedMotion();
  const clock = new THREE.Clock();
  let rafId = 0;
  let disposed = false;

  const setShot = (shot: CameraShot, immediate = false) => {
    arcAnim = null;
    targetLook.set(...shot.target);
    const nextOff = new THREE.Vector3(...shot.position).sub(targetLook);
    desiredSpherical.setFromVector3(nextOff);
    desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi, 0.14, Math.PI * 0.49);
    if (shot.fov) desiredFov = shot.fov;
    if (immediate) {
      curLook.copy(targetLook);
      spherical.copy(desiredSpherical);
      camera.fov = desiredFov;
      camera.updateProjectionMatrix();
    }
  };

  const setShotViaMidpoint = (midShot: CameraShot, endShot: CameraShot, durationSec = 1.05) => {
    if (reduced) {
      setShot(endShot, true);
      return;
    }
    arcAnim = {
      startPos: camera.position.clone(),
      midPos: new THREE.Vector3(...midShot.position),
      endPos: new THREE.Vector3(...endShot.position),
      startLook: curLook.clone(),
      midLook: new THREE.Vector3(...midShot.target),
      endLook: new THREE.Vector3(...endShot.target),
      startFov: camera.fov,
      endFov: endShot.fov ?? desiredFov,
      elapsed: 0,
      duration: Math.max(0.35, durationSec),
    };
    targetLook.set(...endShot.target);
    const nextOff = new THREE.Vector3(...endShot.position).sub(targetLook);
    desiredSpherical.setFromVector3(nextOff);
    desiredSpherical.phi = THREE.MathUtils.clamp(desiredSpherical.phi, 0.14, Math.PI * 0.49);
    if (endShot.fov) desiredFov = endShot.fov;
  };

  // 화면에 보이고 탭이 앞에 있을 때만 그린다.
  let onScreen = true;
  let running = false;
  const minFrameMs = 1000 / quality.maxFps - 2;
  let lastFrameAt = 0;
  let slowFrames = 0;
  let sampledFrames = 0;

  const shouldRun = () => !disposed && onScreen && !document.hidden;
  const resume = () => {
    if (running || !shouldRun()) return;
    running = true;
    clock.getDelta();
    rafId = window.requestAnimationFrame(renderLoop);
  };
  const io = new IntersectionObserver((entries) => {
    onScreen = entries.some((e) => e.isIntersecting);
    resume();
  });
  io.observe(container);
  const onVisibility = () => resume();
  document.addEventListener("visibilitychange", onVisibility);

  const adaptResolution = (frameMs: number) => {
    sampledFrames += 1;
    if (frameMs > 1000 / 40) slowFrames += 1;
    if (sampledFrames < 45) return;
    if (slowFrames > 30 && dpr > 1) {
      dpr = Math.max(1, dpr - 0.25);
      renderer.setPixelRatio(dpr);
    }
    sampledFrames = 0;
    slowFrames = 0;
  };

  const renderLoop = (now: number) => {
    if (!shouldRun()) {
      running = false;
      return;
    }
    rafId = window.requestAnimationFrame(renderLoop);
    if (!dragging && now - lastFrameAt < minFrameMs) return;
    if (lastFrameAt) adaptResolution(now - lastFrameAt);
    lastFrameAt = now;
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.elapsedTime;

    if (arcAnim && !dragging) {
      arcAnim.elapsed += dt;
      const rawT = Math.min(1, arcAnim.elapsed / arcAnim.duration);
      // Smooth cubic ease-in-out with gentle hover near midpoint (mean scene)
      const u = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      const inv = 1 - u;
      // Quadratic Bezier P(u) = (1-u)^2 P0 + 2(1-u)u P1 + u^2 P2
      camera.position
        .set(0, 0, 0)
        .addScaledVector(arcAnim.startPos, inv * inv)
        .addScaledVector(arcAnim.midPos, 2 * inv * u)
        .addScaledVector(arcAnim.endPos, u * u);
      curLook
        .set(0, 0, 0)
        .addScaledVector(arcAnim.startLook, inv * inv)
        .addScaledVector(arcAnim.midLook, 2 * inv * u)
        .addScaledVector(arcAnim.endLook, u * u);
      camera.fov = THREE.MathUtils.lerp(arcAnim.startFov, arcAnim.endFov, u);
      camera.updateProjectionMatrix();
      camera.lookAt(curLook);

      const curOff = new THREE.Vector3().subVectors(camera.position, curLook);
      spherical.setFromVector3(curOff);
      if (rawT >= 1) {
        desiredSpherical.copy(spherical);
        arcAnim = null;
      }
    } else {
      if (!reduced) {
        if (cinematicTour && !dragging) {
          desiredSpherical.theta += dt * 0.42;
          desiredSpherical.phi = 0.88 + Math.sin(elapsed * 0.72) * 0.34;
          desiredSpherical.radius = 4.6 + Math.cos(elapsed * 0.5) * 0.55;
        } else if (autoRotate && !dragging) {
          desiredSpherical.theta += dt * autoRotateSpeed;
        }
      }

      const damp = reduced ? 1 : 1 - Math.exp(-6.5 * dt);
      spherical.radius = THREE.MathUtils.lerp(spherical.radius, desiredSpherical.radius, damp);
      spherical.phi = THREE.MathUtils.lerp(spherical.phi, desiredSpherical.phi, damp);
      spherical.theta = THREE.MathUtils.lerp(spherical.theta, desiredSpherical.theta, damp);
      curLook.lerp(targetLook, damp);

      if (Math.abs(camera.fov - desiredFov) > 0.05) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, desiredFov, damp);
        camera.updateProjectionMatrix();
      }

      offset.setFromSpherical(spherical);
      camera.position.copy(curLook).add(offset);
      camera.lookAt(curLook);
    }

    opts.onFrame?.(elapsed, dt);
    renderer.render(scene, camera);
  };

  resume();

  return {
    scene,
    camera,
    renderer,
    setShot,
    setShotViaMidpoint,
    setAutoRotate: (on: boolean) => {
      autoRotate = on;
      if (on) cinematicTour = false;
    },
    setCinematicTour: (on: boolean) => {
      cinematicTour = on;
    },
    dispose: () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      scene.removeEventListener("childadded", onChildAdded);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      if (opts.enableZoom) el.removeEventListener("wheel", onWheel);
      disposeObject3D(scene);
      envRT.dispose();
      renderer.dispose();
      if (el.parentElement === container) container.removeChild(el);
    },
  };
}

/* ───────── Offline Procedural PBR Canvas Textures ───────── */

export function makePaperTexture(baseHex = "#fcfcf9", grainAlpha = 0.045): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle cotton paper grain & linen fibers
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 3600; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = rand() > 0.5 ? 255 : 150;
    ctx.fillStyle = `rgba(${v},${v},${v - 8},${grainAlpha * (0.4 + rand())})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }
  ctx.strokeStyle = "rgba(130, 145, 140, 0.05)";
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 90; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 18, y + (rand() - 0.5) * 6);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function makeKraftTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#cfa87c";
  ctx.fillRect(0, 0, 256, 256);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 256; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? "rgba(120,82,42,0.06)" : "rgba(255,244,225,0.05)";
    ctx.fillRect(0, y, 256, 2);
  }
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = rand() > 0.5 ? "rgba(92,58,28,0.12)" : "rgba(255,246,230,0.10)";
    ctx.fillRect(rand() * 256, rand() * 256, 2 + rand() * 4, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function makeBrushedMetalTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#dce3e8";
  ctx.fillRect(0, 0, 256, 256);
  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 256; y++) {
    const shade = 210 + Math.floor(rand() * 32);
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 8})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Deterministic organic crease & crinkle bump texture for PET squeeze folds,
 * vinyl pouches, crumpled foil, and folded paperboard.
 */
export function makeWrinkleBumpTexture(seedInit = 5150, density = 26): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 256, 256);

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < density; i++) {
    const x0 = rand() * 256;
    const y0 = rand() * 256;
    const angle = (rand() - 0.5) * Math.PI * 1.1;
    const len = 38 + rand() * 96;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const mx = (x0 + x1) * 0.5 + (rand() - 0.5) * 26;
    const my = (y0 + y1) * 0.5 + (rand() - 0.5) * 26;

    // Bright ridge + dark shadow valley pair mimics real folded crease
    ctx.strokeStyle = `rgba(236, 236, 236, ${0.22 + rand() * 0.24})`;
    ctx.lineWidth = 3 + rand() * 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(mx, my, x1, y1);
    ctx.stroke();

    ctx.strokeStyle = `rgba(38, 38, 38, ${0.22 + rand() * 0.24})`;
    ctx.lineWidth = 2 + rand() * 4;
    ctx.beginPath();
    ctx.moveTo(x0 + 3, y0 + 3);
    ctx.quadraticCurveTo(mx + 3, my + 3, x1 + 3, y1 + 3);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export interface BookPageDesign {
  side: "left" | "right";
  chapterNum: string;
  title: string;
  subtitle: string;
  accentHex: string;
  metrics: Array<{ label: string; pct: number }>;
  footer: string;
}

/**
 * Editorial Atlas spread texture inspired by "Atlas de México" (Information is Beautiful Awards):
 * Crisp off-white cotton paper, delicate hairlines, translucent teal elevation graphics, and clean micro-typography.
 */
export function makeBookPageTexture(design: BookPageDesign): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 680;
  const ctx = c.getContext("2d")!;

  // Matte cotton paper base
  ctx.fillStyle = "#fbfbf8";
  ctx.fillRect(0, 0, 512, 680);

  // Subtle grain
  let seed = design.side === "left" ? 701 : 907;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 4200; i++) {
    const v = rand() > 0.5 ? 255 : 185;
    ctx.fillStyle = `rgba(${v},${v},${v - 4},0.06)`;
    ctx.fillRect(rand() * 512, rand() * 680, 2, 2);
  }

  // Spine gutter gradient
  const gutterGrad =
    design.side === "left"
      ? ctx.createLinearGradient(420, 0, 512, 0)
      : ctx.createLinearGradient(0, 0, 92, 0);
  if (design.side === "left") {
    gutterGrad.addColorStop(0, "rgba(25,35,38,0)");
    gutterGrad.addColorStop(1, "rgba(25,35,38,0.16)");
    ctx.fillStyle = gutterGrad;
    ctx.fillRect(420, 0, 92, 680);
  } else {
    gutterGrad.addColorStop(0, "rgba(25,35,38,0.16)");
    gutterGrad.addColorStop(1, "rgba(25,35,38,0)");
    ctx.fillStyle = gutterGrad;
    ctx.fillRect(0, 0, 92, 680);
  }

  // Top hairline & chapter tag
  ctx.strokeStyle = "rgba(30, 46, 44, 0.16)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(46, 62);
  ctx.lineTo(466, 62);
  ctx.stroke();

  ctx.fillStyle = "#5a6b68";
  ctx.font = "600 16px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.fillText(`ATLAS · ${design.chapterNum}`, 48, 48);

  ctx.fillStyle = "#172624";
  ctx.font = "700 28px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.fillText(design.title, 48, 104);

  ctx.fillStyle = "#566865";
  ctx.font = "500 16px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.fillText(design.subtitle, 48, 132);

  if (design.side === "left") {
    // Layered translucent emerald elevation triangles (Atlas de México motif)
    const baseY = 470;
    const heights = [250, 215, 185, 160, 132, 108];
    heights.forEach((h, i) => {
      const cx = 135 + i * 44;
      const spread = 88 - i * 4;
      ctx.beginPath();
      ctx.moveTo(cx, baseY - h);
      ctx.lineTo(cx - spread, baseY);
      ctx.lineTo(cx + spread, baseY);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? "rgba(18, 132, 114, 0.16)" : "rgba(56, 178, 152, 0.14)";
      ctx.fill();
      ctx.strokeStyle = "rgba(18, 132, 114, 0.25)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Top circular node marker
      ctx.fillStyle = "#1c2d2a";
      ctx.beginPath();
      ctx.arc(cx, 182, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(28,45,42,0.18)";
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, 192);
      ctx.lineTo(cx, baseY - h);
      ctx.stroke();
      ctx.setLineDash([]);
    });

    // Bottom thin baseline
    ctx.strokeStyle = "#1c2d2a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(48, baseY);
    ctx.lineTo(464, baseY);
    ctx.stroke();

    // Mini legend bars
    design.metrics.slice(0, 3).forEach((m, idx) => {
      const y = 516 + idx * 34;
      ctx.fillStyle = "#334744";
      ctx.font = "600 15px -apple-system, 'Apple SD Gothic Neo', sans-serif";
      ctx.fillText(m.label, 48, y);
      ctx.fillStyle = "rgba(18,132,114,0.14)";
      ctx.fillRect(184, y - 12, 260, 10);
      ctx.fillStyle = design.accentHex;
      ctx.fillRect(184, y - 12, Math.max(16, (m.pct / 100) * 260), 10);
    });
  } else {
    // Right page: clean concentric pedestal ring where the floating 3D specimen levitates above!
    const cx = 256;
    const cy = 355;
    [152, 118, 82].forEach((r, i) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = i === 0 ? "rgba(18,132,114,0.22)" : "rgba(28,45,42,0.12)";
      ctx.lineWidth = i === 0 ? 12 : 1.5;
      ctx.stroke();
    });
    // Crosshair drafting lines
    ctx.strokeStyle = "rgba(28,45,42,0.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 175, cy);
    ctx.lineTo(cx + 175, cy);
    ctx.moveTo(cx, cy - 175);
    ctx.lineTo(cx, cy + 175);
    ctx.stroke();

    // Top mini horizontal bars (Atlas de México right-page style)
    design.metrics.slice(0, 3).forEach((m, idx) => {
      const y = 166 + idx * 24;
      ctx.fillStyle = "#485d5a";
      ctx.font = "600 13px -apple-system, 'Apple SD Gothic Neo', sans-serif";
      ctx.fillText(m.label, 52, y);
      ctx.fillStyle = design.accentHex;
      ctx.fillRect(170, y - 10, Math.max(14, (m.pct / 100) * 250), 8);
    });

    ctx.fillStyle = "#566865";
    ctx.font = "600 14px -apple-system, 'Apple SD Gothic Neo', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("3D SPECIMEN HOVER ZONE", cx, 558);
    ctx.textAlign = "left";
  }

  // Footer
  ctx.strokeStyle = "rgba(30, 46, 44, 0.14)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(46, 628);
  ctx.lineTo(466, 628);
  ctx.stroke();
  ctx.fillStyle = "#6b7c79";
  ctx.font = "500 13px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.fillText(design.footer, 48, 650);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
