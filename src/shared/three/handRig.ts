import * as THREE from "three";

export type HandGestureId =
  | "open"
  | "rinse_hold"
  | "pinch_peel"
  | "twist_cap"
  | "press_crush"
  | "fold_crease"
  | "snip_cut"
  | "place_drop";

export type HandDisplayMode = "auto" | "ghost" | "hidden";

export interface HandPose {
  position: [number, number, number];
  rotation: [number, number, number];
  /** Finger curl [thumb, index, middle, ring, pinky] in radians (0 = straight, 1.35 = curled) */
  curls: [number, number, number, number, number];
  spread: number;
  /** Target opacity 0..1 (auto-fades on resting/complex states so the object stays crystal clear) */
  opacity?: number;
  /** Gentle backward offset along Z when receding/ghosting */
  recedeZ?: number;
  /** Optional override for hand visibility mode */
  displayMode?: HandDisplayMode;
  /** Optional individual finger spread offsets for scissor/pinch motions */
  gesture?: HandGestureId;
}

export interface StepChoreography {
  gesture: HandGestureId;
  handPos: [number, number, number];
  handRot: [number, number, number];
  /** Water stream intensity 0..1 */
  water: number;
  /** Crush / wrinkle / fold progress 0..1 */
  deform: number;
  /** Label / cap / part detachment 0..1 */
  detach: number;
  /** Short Korean label describing what the hand is doing */
  actionLabel: string;
}

const GESTURE_CURLS: Record<HandGestureId, { curls: [number, number, number, number, number]; spread: number }> = {
  open: { curls: [0.18, 0.12, 0.14, 0.18, 0.22], spread: 0.11 },
  rinse_hold: { curls: [0.56, 0.64, 0.7, 0.74, 0.78], spread: 0.05 },
  pinch_peel: { curls: [0.84, 0.94, 0.32, 0.4, 0.46], spread: 0.07 },
  twist_cap: { curls: [0.76, 0.86, 0.8, 0.5, 0.54], spread: 0.08 },
  press_crush: { curls: [0.48, 0.62, 0.66, 0.68, 0.7], spread: 0.03 },
  fold_crease: { curls: [0.28, 0.2, 0.2, 0.24, 0.28], spread: 0.02 },
  snip_cut: { curls: [0.7, 0.32, 0.36, 0.94, 0.98], spread: 0.16 },
  place_drop: { curls: [0.3, 0.26, 0.28, 0.32, 0.36], spread: 0.09 },
};

export interface SculpturalHandOptions {
  /** When true (complex craft / dense retail twin), hand defaults to translucent recede mode */
  complexScene?: boolean;
}

export interface SculpturalHandHandle {
  group: THREE.Group;
  applyPose: (pose: HandPose, damp?: number) => void;
  setDisplayMode: (mode: HandDisplayMode) => void;
}

/** Builds a smooth, organic, zero-edge sculpted palm by softly deforming a high-res sphere */
function createSmoothPalmGeometry(handedness: 1 | -1): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 36, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    // Organic hand silhouette: wider at upper knuckles, gently tapered toward soft wrist heel
    const widthProfile = 0.162 * (1 + 0.14 * Math.sin(uy * 1.15) - 0.16 * Math.max(0, -uy));
    const heightScale = 0.188;
    // Slight soft flattening for realistic palm thickness + gentle palmar cup concavity
    const thicknessProfile = 0.064 * (1 - 0.18 * Math.abs(uy) + 0.15 * Math.max(0, -uy));

    let x = ux * widthProfile;
    const y = uy * heightScale;
    let z = uz * thicknessProfile;

    // Gentle anatomical arch: inner palm (+z) slightly cupped, back (-z) gently domed
    const cup = Math.exp(-(ux * ux * 1.8 + uy * uy * 1.4)) * 0.015;
    if (uz > 0) {
      z -= cup * uz;
    } else {
      z -= cup * 0.45 * uz;
    }

    // Soft rounded thenar eminence (thumb-side cushion on inner lower palm)
    const thumbSide = ux * -handedness;
    if (thumbSide > 0.15 && uy < 0.15 && uz > -0.2) {
      const pad = Math.exp(-Math.pow(thumbSide - 0.68, 2) * 3.5 - Math.pow(uy + 0.32, 2) * 3.0);
      z += pad * 0.026;
      x -= handedness * pad * 0.014;
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Builds a silky tapered organic phalanx or rounded fingertip segment using LatheGeometry */
function createSmoothSegmentGeometry(baseR: number, tipR: number, length: number, isTip: boolean): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let y: number;
    let r: number;
    if (isTip) {
      if (t < 0.72) {
        const u = t / 0.72;
        y = u * length * 0.76;
        const belly = Math.sin(u * Math.PI) * 0.08;
        r = THREE.MathUtils.lerp(baseR, tipR, u) * (1 + belly);
      } else {
        // Smooth hemispherical fingertip dome
        const u = (t - 0.72) / 0.28;
        const ang = u * (Math.PI / 2);
        y = length * 0.76 + Math.sin(ang) * tipR * 1.15;
        r = Math.max(0.001, Math.cos(ang) * tipR);
      }
    } else {
      // Smoothly pinched knuckle ends with subtle soft finger belly
      y = t * length;
      const belly = Math.sin(t * Math.PI) * 0.09;
      r = THREE.MathUtils.lerp(baseR, tipR, t) * (1 + belly);
    }
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.computeVertexNormals();
  return geo;
}

/** Smoothly tapered organic wrist that blends seamlessly into the palm with zero blocky cuff */
function createSmoothWristGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const profile: Array<[number, number]> = [
    [0.002, -0.34],
    [0.045, -0.332],
    [0.082, -0.305],
    [0.102, -0.25],
    [0.108, -0.17],
    [0.116, -0.09],
    [0.126, -0.02],
  ];
  for (const [r, y] of profile) {
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth, organic pastel yellow-apricot 3D hand rig (soft-sculpted, zero harsh edges)
 * with 3-segment articulated fingers, continuous knuckle spheres, natural gesture interaction,
 * and automatic translucency + backward recede when the scene is complex or resting.
 */
export function buildSculpturalHand(
  handedness: 1 | -1 = 1,
  opts: SculpturalHandOptions = {}
): SculpturalHandHandle {
  const group = new THREE.Group();
  const complexScene = Boolean(opts.complexScene);
  let displayMode: HandDisplayMode = "auto";
  let currentOpacity = complexScene ? 0.34 : 0.78;
  let currentRecedeZ = complexScene ? -0.14 : 0;

  // Warm soft pastel yellow-apricot satin skin (연노랑~살구색) — smooth, velvety, non-plastic
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: 0xffe4b8,
    emissive: new THREE.Color(0x522e12),
    emissiveIntensity: 0.065,
    roughness: 0.5,
    metalness: 0.0,
    clearcoat: 0.12,
    clearcoatRoughness: 0.62,
    sheen: 0.55,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0xfff5dc),
    transparent: true,
    opacity: currentOpacity,
    depthWrite: currentOpacity > 0.72,
  });

  // Subtle soft apricot-cream highlight for fingertips (gentle organic accent, never harsh)
  const tipTintMat = new THREE.MeshPhysicalMaterial({
    color: 0xffd7a8,
    emissive: new THREE.Color(0x5c2e14),
    emissiveIntensity: 0.06,
    roughness: 0.44,
    metalness: 0.0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.55,
    sheen: 0.45,
    sheenColor: new THREE.Color(0xfff4df),
    transparent: true,
    opacity: currentOpacity,
    depthWrite: currentOpacity > 0.72,
  });

  // Smooth tapered wrist blending into palm (no blocky dark cuff)
  const wrist = new THREE.Mesh(createSmoothWristGeometry(), skinMat);
  wrist.position.set(0, -0.09, -0.005);
  wrist.scale.set(1.06, 1.0, 0.68);
  wrist.castShadow = !complexScene;
  group.add(wrist);

  // Sculpted organic smooth palm
  const palm = new THREE.Mesh(createSmoothPalmGeometry(handedness), skinMat);
  palm.castShadow = !complexScene;
  palm.receiveShadow = true;
  group.add(palm);

  // Articulated 3-joint fingers + smooth opposable thumb
  interface FingerRig {
    base: THREE.Group;
    mid: THREE.Group;
    tip: THREE.Group;
    isThumb: boolean;
  }
  const fingerRigs: FingerRig[] = [];

  // Opposable thumb with smooth thenar joint sphere
  const thumbBase = new THREE.Group();
  thumbBase.position.set(-0.142 * handedness, -0.03, 0.036);
  thumbBase.rotation.set(0.18, -0.46 * handedness, 0.62 * handedness);

  const thumbKnuckle = new THREE.Mesh(new THREE.SphereGeometry(0.045, 18, 14), skinMat);
  thumbBase.add(thumbKnuckle);

  const thumbProx = new THREE.Mesh(createSmoothSegmentGeometry(0.043, 0.037, 0.115, false), skinMat);
  thumbProx.castShadow = !complexScene;
  thumbBase.add(thumbProx);

  const thumbMid = new THREE.Group();
  thumbMid.position.y = 0.112;
  const thumbJoint = new THREE.Mesh(new THREE.SphereGeometry(0.037, 16, 12), skinMat);
  thumbMid.add(thumbJoint);

  const thumbTip = new THREE.Group();
  const thumbDist = new THREE.Mesh(createSmoothSegmentGeometry(0.036, 0.029, 0.095, true), tipTintMat);
  thumbDist.castShadow = !complexScene;
  thumbTip.add(thumbDist);
  thumbMid.add(thumbTip);
  thumbBase.add(thumbMid);
  group.add(thumbBase);
  fingerRigs.push({ base: thumbBase, mid: thumbMid, tip: thumbTip, isThumb: true });

  // Index, Middle, Ring, Pinky — smooth knuckle arch + 3 smoothly joined tapered segments
  const specs = [
    { x: -0.102, y: 0.162, len1: 0.105, len2: 0.078, len3: 0.072, r: 0.034 },
    { x: -0.034, y: 0.176, len1: 0.118, len2: 0.088, len3: 0.078, r: 0.035 },
    { x: 0.036, y: 0.168, len1: 0.108, len2: 0.082, len3: 0.074, r: 0.033 },
    { x: 0.102, y: 0.146, len1: 0.086, len2: 0.066, len3: 0.062, r: 0.029 },
  ];

  for (const s of specs) {
    const base = new THREE.Group();
    base.position.set(s.x * handedness, s.y, 0.004);

    // Smooth knuckle dome seamlessly bridging palm to finger
    const mcp = new THREE.Mesh(new THREE.SphereGeometry(s.r * 1.04, 18, 14), skinMat);
    base.add(mcp);

    const seg1 = new THREE.Mesh(createSmoothSegmentGeometry(s.r, s.r * 0.9, s.len1, false), skinMat);
    seg1.castShadow = !complexScene;
    base.add(seg1);

    const mid = new THREE.Group();
    mid.position.y = s.len1;
    const pip = new THREE.Mesh(new THREE.SphereGeometry(s.r * 0.9, 16, 12), skinMat);
    mid.add(pip);

    const seg2 = new THREE.Mesh(createSmoothSegmentGeometry(s.r * 0.89, s.r * 0.8, s.len2, false), skinMat);
    seg2.castShadow = !complexScene;
    mid.add(seg2);

    const tip = new THREE.Group();
    tip.position.y = s.len2;
    const dip = new THREE.Mesh(new THREE.SphereGeometry(s.r * 0.8, 14, 12), skinMat);
    tip.add(dip);

    const seg3 = new THREE.Mesh(createSmoothSegmentGeometry(s.r * 0.79, s.r * 0.68, s.len3, true), tipTintMat);
    seg3.castShadow = !complexScene;
    tip.add(seg3);

    mid.add(tip);
    base.add(mid);
    group.add(base);
    fingerRigs.push({ base, mid, tip, isThumb: false });
  }

  const curPos = new THREE.Vector3();
  const curRot = new THREE.Euler();
  const targetPos = new THREE.Vector3();

  const setDisplayMode = (mode: HandDisplayMode) => {
    displayMode = mode;
    if (mode === "hidden") {
      group.visible = false;
    }
  };

  const applyPose = (pose: HandPose, damp = 0.14) => {
    const mode = pose.displayMode ?? displayMode;
    // Compute intelligent target opacity & Z-recede based on display mode and scene complexity
    let targetOpacity = pose.opacity ?? 0.82;
    let targetRecedeZ = pose.recedeZ ?? 0;

    if (mode === "hidden") {
      targetOpacity = 0;
      targetRecedeZ = -0.4;
    } else if (mode === "ghost") {
      targetOpacity = Math.min(targetOpacity, 0.28);
      targetRecedeZ -= 0.18;
    } else if (complexScene) {
      // Auto mode in complex scenes: softly translucent apricot veil tucked slightly back
      targetOpacity = Math.min(targetOpacity * 0.54, 0.44);
      targetRecedeZ -= 0.14;
    }

    const alphaDamp = damp >= 0.99 ? 1 : Math.min(0.18, damp * 1.1);
    currentOpacity = THREE.MathUtils.lerp(currentOpacity, targetOpacity, alphaDamp);
    currentRecedeZ = THREE.MathUtils.lerp(currentRecedeZ, targetRecedeZ, alphaDamp);

    const shouldRender = currentOpacity > 0.03;
    group.visible = shouldRender;
    if (!shouldRender) return;

    skinMat.opacity = currentOpacity;
    tipTintMat.opacity = currentOpacity;
    const solidEnough = currentOpacity > 0.72;
    if (skinMat.depthWrite !== solidEnough) {
      skinMat.depthWrite = solidEnough;
      tipTintMat.depthWrite = solidEnough;
    }

    targetPos.set(pose.position[0], pose.position[1], pose.position[2] + currentRecedeZ);
    if (damp >= 0.99) {
      curPos.copy(targetPos);
      curRot.set(...pose.rotation);
    } else {
      curPos.lerp(targetPos, damp);
      curRot.x = THREE.MathUtils.lerp(curRot.x, pose.rotation[0], damp);
      curRot.y = THREE.MathUtils.lerp(curRot.y, pose.rotation[1], damp);
      curRot.z = THREE.MathUtils.lerp(curRot.z, pose.rotation[2], damp);
    }
    group.position.copy(curPos);
    group.rotation.copy(curRot);

    // Thumb smooth opposition + natural flex
    const thumbCurl = pose.curls[0];
    fingerRigs[0].base.rotation.x = THREE.MathUtils.lerp(fingerRigs[0].base.rotation.x, 0.18 + thumbCurl * 0.56, damp);
    fingerRigs[0].base.rotation.y = THREE.MathUtils.lerp(
      fingerRigs[0].base.rotation.y,
      (-0.44 - thumbCurl * 0.32) * handedness,
      damp
    );
    fingerRigs[0].mid.rotation.x = THREE.MathUtils.lerp(fingerRigs[0].mid.rotation.x, thumbCurl * 0.54, damp);
    fingerRigs[0].tip.rotation.x = THREE.MathUtils.lerp(fingerRigs[0].tip.rotation.x, thumbCurl * 0.42, damp);

    // 4 fingers: smooth anatomical 3-joint curling curve (MCP -> PIP -> DIP)
    for (let i = 1; i < 5; i++) {
      const c = pose.curls[i];
      const spreadIdx = i - 2.5;
      fingerRigs[i].base.rotation.x = THREE.MathUtils.lerp(fingerRigs[i].base.rotation.x, c * 0.58, damp);
      fingerRigs[i].base.rotation.z = THREE.MathUtils.lerp(
        fingerRigs[i].base.rotation.z,
        -spreadIdx * pose.spread * handedness,
        damp
      );
      fingerRigs[i].mid.rotation.x = THREE.MathUtils.lerp(fingerRigs[i].mid.rotation.x, c * 0.66, damp);
      fingerRigs[i].tip.rotation.x = THREE.MathUtils.lerp(fingerRigs[i].tip.rotation.x, c * 0.46, damp);
    }
  };

  return { group, applyPose, setDisplayMode };
}

export interface PredictedFrameState {
  pose: HandPose;
  water: number;
  deform: number;
  detach: number;
  isPredictingMid: boolean;
  midProgress: number;
  statusLabel: string;
}

/**
 * Computes genuine tactile micro-interaction offsets per gesture so the hand visibly interacts
 * with the container (rinsing swirl, peeling pull, twisting cap, pressing crush, scissoring cut)
 * rather than stiffly sliding between static points.
 */
function computeGestureInteraction(
  gesture: HandGestureId,
  elapsed: number,
  engageWeight: number
): {
  dPos: [number, number, number];
  dRot: [number, number, number];
  dCurls: [number, number, number, number, number];
  dSpread: number;
  opacity: number;
  recedeZ: number;
} {
  const w = THREE.MathUtils.clamp(engageWeight, 0, 1);
  const s1 = Math.sin(elapsed * 2.6);
  const c1 = Math.cos(elapsed * 2.6);
  const s2 = Math.sin(elapsed * 3.8);

  switch (gesture) {
    case "rinse_hold":
      // Gentle swirling tilt under running water + cradling grip rhythm
      return {
        dPos: [c1 * 0.035 * w, s1 * 0.025 * w, Math.sin(elapsed * 1.9) * 0.028 * w],
        dRot: [s1 * 0.1 * w, c1 * 0.14 * w, s1 * 0.08 * w],
        dCurls: [0.05 * s1 * w, 0.06 * s1 * w, 0.06 * s1 * w, 0.05 * s1 * w, 0.04 * s1 * w],
        dSpread: 0,
        opacity: 0.72,
        recedeZ: -0.04,
      };
    case "pinch_peel": {
      // Rhythmic pinch -> peel-pull outward arc -> gentle release
      const cycle = (elapsed * 0.62) % 1;
      const pull = Math.sin(cycle * Math.PI);
      const grip = cycle < 0.7 ? 1 : 1 - (cycle - 0.7) / 0.3;
      return {
        dPos: [pull * 0.12 * w, pull * 0.055 * w, pull * 0.04 * w],
        dRot: [-pull * 0.12 * w, -pull * 0.24 * w, pull * 0.14 * w],
        dCurls: [grip * 0.18 * w, grip * 0.2 * w, -0.05 * w, -0.04 * w, -0.04 * w],
        dSpread: -grip * 0.025 * w,
        opacity: 0.78,
        recedeZ: 0,
      };
    }
    case "twist_cap": {
      // Authentic wrist twist back-and-forth around bottle cap
      const twist = Math.sin(elapsed * 3.1);
      const squeeze = Math.max(0, twist);
      return {
        dPos: [0, squeeze * 0.032 * w, 0],
        dRot: [0.06 * twist * w, twist * 0.42 * w, -twist * 0.16 * w],
        dCurls: [squeeze * 0.14 * w, squeeze * 0.16 * w, squeeze * 0.14 * w, 0, 0],
        dSpread: -squeeze * 0.02 * w,
        opacity: 0.76,
        recedeZ: 0,
      };
    }
    case "press_crush": {
      // Inward pressing squeeze stroke toward container core
      const press = 0.5 - 0.5 * Math.cos(elapsed * 2.8);
      return {
        dPos: [-press * 0.11 * w, -press * 0.03 * w, -press * 0.095 * w],
        dRot: [press * 0.14 * w, press * 0.12 * w, -press * 0.12 * w],
        dCurls: [press * 0.16 * w, press * 0.22 * w, press * 0.24 * w, press * 0.22 * w, press * 0.2 * w],
        dSpread: -press * 0.02 * w,
        opacity: 0.74,
        recedeZ: -0.03,
      };
    }
    case "fold_crease": {
      // Smooth palm-flat sweeping iron stroke along fold seam
      const sweep = Math.sin(elapsed * 2.4);
      const down = 0.5 + 0.5 * Math.cos(elapsed * 2.4);
      return {
        dPos: [sweep * 0.095 * w, -down * 0.045 * w, -down * 0.055 * w],
        dRot: [-0.14 * down * w, sweep * 0.14 * w, sweep * 0.08 * w],
        dCurls: [-0.04 * w, -0.06 * w, -0.06 * w, -0.04 * w, -0.04 * w],
        dSpread: -0.015 * w,
        opacity: 0.7,
        recedeZ: -0.05,
      };
    }
    case "snip_cut": {
      // Scissoring index + middle finger motion gliding along cut line
      const snip = 0.5 + 0.5 * s2;
      return {
        dPos: [-Math.cos(elapsed * 1.9) * 0.075 * w, Math.sin(elapsed * 1.9) * 0.018 * w, -0.02 * w],
        dRot: [0, -0.1 * Math.sin(elapsed * 1.9) * w, 0.08 * snip * w],
        dCurls: [0.06 * snip * w, 0.28 * snip * w, -0.18 * snip * w, 0.06 * w, 0.06 * w],
        dSpread: (0.09 - snip * 0.11) * w,
        opacity: 0.72,
        recedeZ: -0.04,
      };
    }
    case "place_drop":
      // Gentle release then softly fades and tucks back so the finished result shines
      return {
        dPos: [0.06 * w, 0.06 * w + s1 * 0.015 * w, 0],
        dRot: [0.06 * w, -0.08 * w, 0.04 * w],
        dCurls: [-0.1 * w, -0.12 * w, -0.12 * w, -0.1 * w, -0.08 * w],
        dSpread: 0.04 * w,
        opacity: 0.24,
        recedeZ: -0.26,
      };
    case "open":
    default:
      // Idle/presentation: smoothly ghosts behind so the 3D object has full visual clarity
      return {
        dPos: [0.08 * w, 0.04 * w + s1 * 0.012 * w, 0],
        dRot: [0, 0, s1 * 0.025 * w],
        dCurls: [0, 0, 0, 0, 0],
        dSpread: 0.02 * w,
        opacity: 0.16,
        recedeZ: -0.32,
      };
  }
}

/**
 * Predicts the brief intermediate mean scene between two sequential recycling/crafting steps.
 * Computes a smooth anticipation lift arc during transitions, then blends seamlessly into
 * gesture-specific tactile interaction motion (pinch-peel, twist, rinse swirl, press crush)
 * with automatic ghost-recede during resting or complex states.
 */
export function predictMeanTransition(
  from: StepChoreography,
  to: StepChoreography,
  rawU: number,
  elapsed: number
): PredictedFrameState {
  const clamped = THREE.MathUtils.clamp(rawU, 0, 1);
  // Smooth S-curve with gentle dwell around u=0.5 (the predicted mean scene)
  const u = clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
  const midBell = Math.sin(u * Math.PI); // peaks at 1.0 at exact midpoint

  const fSpec = GESTURE_CURLS[from.gesture];
  const tSpec = GESTURE_CURLS[to.gesture];

  // Engage gesture interaction smoothly as the hand arrives at the target step
  const engage = Math.max(0, (u - 0.35) / 0.65);
  const fx = computeGestureInteraction(to.gesture, elapsed, engage);

  // Predicted mean position lifts along a natural ergonomic arc so hand doesn't clip the object
  const pos: [number, number, number] = [
    THREE.MathUtils.lerp(from.handPos[0], to.handPos[0], u) + midBell * 0.16 + fx.dPos[0],
    THREE.MathUtils.lerp(from.handPos[1], to.handPos[1], u) + midBell * 0.24 + fx.dPos[1],
    THREE.MathUtils.lerp(from.handPos[2], to.handPos[2], u) + midBell * 0.18 + fx.dPos[2],
  ];
  const rot: [number, number, number] = [
    THREE.MathUtils.lerp(from.handRot[0], to.handRot[0], u) - midBell * 0.18 + fx.dRot[0],
    THREE.MathUtils.lerp(from.handRot[1], to.handRot[1], u) + midBell * 0.22 + fx.dRot[1],
    THREE.MathUtils.lerp(from.handRot[2], to.handRot[2], u) + fx.dRot[2],
  ];

  // During midpoint transition, fingers relax slightly toward open transitional posture, then execute gesture
  const curls: [number, number, number, number, number] = [0, 1, 2, 3, 4].map((idx) => {
    const base = THREE.MathUtils.lerp(fSpec.curls[idx], tSpec.curls[idx], u);
    const relaxed = base * (1 - midBell * 0.32);
    return THREE.MathUtils.clamp(relaxed + fx.dCurls[idx], 0.06, 1.32);
  }) as [number, number, number, number, number];

  const spread = THREE.MathUtils.clamp(
    THREE.MathUtils.lerp(fSpec.spread, tSpec.spread, u) + midBell * 0.05 + fx.dSpread,
    0.01,
    0.26
  );

  // Gently lower opacity during transition swing & resting states so the object never feels cluttered
  const fromOp = computeGestureInteraction(from.gesture, elapsed, 1).opacity;
  const opacity = THREE.MathUtils.clamp(
    THREE.MathUtils.lerp(fromOp, fx.opacity, u) * (1 - midBell * 0.22),
    0.08,
    0.84
  );
  const fromRecede = computeGestureInteraction(from.gesture, elapsed, 1).recedeZ;
  const recedeZ = THREE.MathUtils.lerp(fromRecede, fx.recedeZ, u) - midBell * 0.05;

  // Water ramps cleanly; deform/detach interpolate continuously through predicted midpoint
  const water = THREE.MathUtils.lerp(from.water, to.water, u);
  const deform = THREE.MathUtils.lerp(from.deform, to.deform, u);
  const detach = THREE.MathUtils.lerp(from.detach, to.detach, u);

  const isPredictingMid = clamped > 0.06 && clamped < 0.94;
  const statusLabel = isPredictingMid
    ? `중간 동작 예측 · ${from.actionLabel} → ${to.actionLabel}`
    : to.actionLabel;

  return {
    pose: { position: pos, rotation: rot, curls, spread, opacity, recedeZ, gesture: to.gesture },
    water,
    deform,
    detach,
    isPredictingMid,
    midProgress: clamped,
    statusLabel,
  };
}

/* ───────── Animated Water Rinse Stream & Splash Physics ───────── */

export interface WaterRinseHandle {
  group: THREE.Group;
  update: (t: number, intensity: number) => void;
}

export function buildWaterRinseStream(): WaterRinseHandle {
  const group = new THREE.Group();

  // Minimal ceramic-chrome studio spout arc hovering gracefully above
  const spoutMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf2f4,
    roughness: 0.2,
    metalness: 0.35,
    clearcoat: 1.0,
  });
  const spoutCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.78, 1.48, -0.15),
    new THREE.Vector3(-0.34, 1.56, -0.05),
    new THREE.Vector3(-0.04, 1.38, 0.0),
    new THREE.Vector3(0.0, 1.18, 0.0),
  ]);
  const spoutMesh = new THREE.Mesh(new THREE.TubeGeometry(spoutCurve, 24, 0.055, 14, false), spoutMat);
  spoutMesh.castShadow = true;
  group.add(spoutMesh);

  const aerator = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.062, 0.06, 18),
    new THREE.MeshStandardMaterial({ color: 0x0d7377, roughness: 0.3, metalness: 0.4 })
  );
  aerator.position.set(0, 1.17, 0);
  group.add(aerator);

  // Flowing translucent water column with dynamic ripple vertices
  const streamGeo = new THREE.CylinderGeometry(0.036, 0.068, 1.25, 18, 22, true);
  const baseStreamPos = new Float32Array(streamGeo.attributes.position.array);
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x7dd3fc,
    roughness: 0.05,
    metalness: 0.0,
    transmission: 0.88,
    thickness: 0.32,
    ior: 1.33,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
  });
  const stream = new THREE.Mesh(streamGeo, waterMat);
  stream.position.set(0, 0.56, 0);
  group.add(stream);

  // Animated splash droplets & rinsing micro-bubbles
  const drops: Array<{ mesh: THREE.Mesh; phase: number; radius: number; speed: number }> = [];
  const dropGeo = new THREE.SphereGeometry(0.038, 12, 12);
  const dropMat = new THREE.MeshPhysicalMaterial({
    color: 0xbae6fd,
    roughness: 0.04,
    transmission: 0.82,
    ior: 1.33,
    transparent: true,
    opacity: 0.9,
  });
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(dropGeo, dropMat);
    const scale = 0.55 + ((i * 37) % 10) * 0.08;
    m.scale.set(scale * 0.85, scale * 1.25, scale * 0.85);
    group.add(m);
    drops.push({
      mesh: m,
      phase: (i / 14) * Math.PI * 2,
      radius: 0.12 + ((i * 19) % 10) * 0.035,
      speed: 2.2 + ((i * 13) % 7) * 0.25,
    });
  }

  // Concentric rinse ripple ring at base
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
  });
  const ripple = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.38, 32), rippleMat);
  ripple.rotation.x = -Math.PI / 2;
  ripple.position.y = -0.62;
  group.add(ripple);

  return {
    group,
    update: (t, intensity) => {
      const active = intensity > 0.02;
      group.visible = active;
      if (!active) return;

      const s = THREE.MathUtils.clamp(intensity, 0, 1);
      spoutMesh.scale.setScalar(0.65 + s * 0.35);
      aerator.scale.setScalar(0.65 + s * 0.35);
      stream.scale.set(0.35 + s * 0.65, Math.max(0.05, s), 0.35 + s * 0.65);

      // Wave ripples travelling down the water stream
      const pos = streamGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const bx = baseStreamPos[i * 3];
        const by = baseStreamPos[i * 3 + 1];
        const bz = baseStreamPos[i * 3 + 2];
        const wave = 1 + Math.sin(by * 14 + t * 13) * 0.16 * s;
        pos.setXYZ(i, bx * wave, by, bz * wave);
      }
      pos.needsUpdate = true;

      // Falling & bouncing droplets
      drops.forEach((d, idx) => {
        const cycle = (t * d.speed * 0.42 + d.phase / (Math.PI * 2)) % 1;
        const angle = d.phase + t * 1.6;
        const spreadR = d.radius * (0.4 + cycle * 1.45) * s;
        d.mesh.position.set(
          Math.cos(angle) * spreadR,
          1.12 - cycle * 1.72,
          Math.sin(angle) * spreadR
        );
        d.mesh.scale.setScalar(Math.max(0.01, (1 - Math.abs(cycle - 0.5) * 1.4) * (0.65 + (idx % 3) * 0.25) * s));
      });

      const ripPulse = (t * 1.4) % 1;
      ripple.scale.setScalar(0.6 + ripPulse * 1.45);
      rippleMat.opacity = (1 - ripPulse) * 0.42 * s;
    },
  };
}

/**
 * Applies deterministic natural wrinkles / diagonal pinch creases onto a mesh geometry
 * without allocating per frame.
 */
export function applyWrinkleDeformation(
  geo: THREE.BufferGeometry,
  basePos: Float32Array,
  amount: number,
  opts: { freqY?: number; freqA?: number; squashZ?: number; twist?: number } = {}
): void {
  const pos = geo.attributes.position;
  const freqY = opts.freqY ?? 9.5;
  const freqA = opts.freqA ?? 5.0;
  const squashZ = opts.squashZ ?? 0.44;
  const twist = opts.twist ?? 0.35;
  const k = THREE.MathUtils.clamp(amount, 0, 1);

  for (let i = 0; i < pos.count; i++) {
    const bx = basePos[i * 3];
    const by = basePos[i * 3 + 1];
    const bz = basePos[i * 3 + 2];
    const angle = Math.atan2(bz, bx);
    const r = Math.hypot(bx, bz);
    // Keep neck/very bottom structurally coherent, wrinkle the mid-body organically
    const midMask = Math.exp(-Math.pow(by * 1.35, 2));
    // Diagonal crush crease + subtle micro-crinkle harmonics
    const crease =
      Math.sin(by * freqY + angle * 2.0) * 0.048 +
      Math.cos(angle * freqA - by * 6.5) * 0.026 +
      Math.sin(by * 18 + angle * 3.0) * 0.012;
    const radialScale = r > 0.001 ? Math.max(0.35, 1 + crease * k * midMask * 3.2) : 1;

    let nx = bx * radialScale;
    let nz = bz * radialScale * (1 - squashZ * k * midMask);
    // Slight ergonomic hand-squeeze twist
    const tw = twist * k * midMask * by;
    const cosT = Math.cos(tw);
    const sinT = Math.sin(tw);
    const rx = nx * cosT - nz * sinT;
    const rz = nx * sinT + nz * cosT;
    const ny = by * (1 - 0.14 * k);

    pos.setXYZ(i, rx, ny, rz);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}
