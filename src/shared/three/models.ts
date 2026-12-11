import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { makeBrushedMetalTexture, makeKraftTexture, makePaperTexture, makeWrinkleBumpTexture } from "./studio";
import {
  applyWrinkleDeformation,
  buildSculpturalHand,
  buildWaterRinseStream,
  type HandPose,
} from "./handRig";

/* ───────── 1. Editorial Hardcover Open Book (Atlas de México style) ───────── */

function createCurvedPageGeometry(width: number, height: number, side: "left" | "right"): THREE.BufferGeometry {
  const segX = 28;
  const segY = 6;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // -w/2 .. +w/2
    // Distance from spine (0 at spine, 1 at outer page edge)
    const u = side === "left" ? (width / 2 - x) / width : (x + width / 2) / width;
    // Finite-slope arch so vertex normals stay smooth across the center gutter
    const arch = Math.sin(u * Math.PI) * 0.065 + (1 - Math.cos(Math.min(1, u * 1.4) * Math.PI * 0.5)) * 0.025;
    pos.setZ(i, arch);
  }
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export interface Book3DHandle {
  group: THREE.Group;
  leftPageMat: THREE.MeshStandardMaterial;
  rightPageMat: THREE.MeshStandardMaterial;
  flipLeaf: THREE.Mesh;
  setFlipProgress: (p: number, dir: 1 | -1) => void;
}

export function buildEditorialBook(
  leftTexture: THREE.Texture,
  rightTexture: THREE.Texture
): Book3DHandle {
  const group = new THREE.Group();

  const pageW = 1.95;
  const pageH = 2.55;
  const paperTex = makePaperTexture("#f5f5f0", 0.03);

  // Hardcover board (crisp matte white linen with emerald spine binding)
  const coverMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f5,
    map: paperTex,
    roughness: 0.78,
    metalness: 0.02,
  });
  const spineMat = new THREE.MeshStandardMaterial({
    color: 0x168068,
    roughness: 0.52,
    metalness: 0.05,
  });

  const leftCover = new THREE.Mesh(new RoundedBoxGeometry(pageW + 0.12, 0.06, pageH + 0.14, 3, 0.015), coverMat);
  leftCover.position.set(-pageW / 2 - 0.04, -0.09, 0);
  leftCover.receiveShadow = true;
  leftCover.castShadow = true;
  group.add(leftCover);

  const rightCover = new THREE.Mesh(new RoundedBoxGeometry(pageW + 0.12, 0.06, pageH + 0.14, 3, 0.015), coverMat);
  rightCover.position.set(pageW / 2 + 0.04, -0.09, 0);
  rightCover.receiveShadow = true;
  rightCover.castShadow = true;
  group.add(rightCover);

  // Emerald fabric spine & subtle ribbon bookmark
  const spine = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.09, pageH + 0.15, 3, 0.025), spineMat);
  spine.position.set(0, -0.085, 0);
  spine.receiveShadow = true;
  group.add(spine);

  const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.01, 0.42), spineMat);
  ribbon.position.set(0.06, -0.045, pageH / 2 + 0.16);
  ribbon.rotation.y = 0.16;
  group.add(ribbon);

  // Thick paper stack blocks underneath curved top pages
  const stackMat = new THREE.MeshStandardMaterial({
    color: 0xf0f1ec,
    roughness: 0.9,
    metalness: 0,
  });
  const leftStack = new THREE.Mesh(new RoundedBoxGeometry(pageW - 0.02, 0.095, pageH - 0.02, 2, 0.008), stackMat);
  leftStack.position.set(-pageW / 2 - 0.01, -0.015, 0);
  leftStack.receiveShadow = true;
  leftStack.castShadow = true;
  group.add(leftStack);

  const rightStack = new THREE.Mesh(new RoundedBoxGeometry(pageW - 0.02, 0.095, pageH - 0.02, 2, 0.008), stackMat);
  rightStack.position.set(pageW / 2 + 0.01, -0.015, 0);
  rightStack.receiveShadow = true;
  rightStack.castShadow = true;
  group.add(rightStack);

  // Curved editorial printed pages seamlessly meeting at spine
  const leftPageMat = new THREE.MeshStandardMaterial({
    map: leftTexture,
    roughness: 0.88,
    metalness: 0.0,
  });
  const rightPageMat = new THREE.MeshStandardMaterial({
    map: rightTexture,
    roughness: 0.88,
    metalness: 0.0,
  });

  const leftPage = new THREE.Mesh(createCurvedPageGeometry(pageW, pageH, "left"), leftPageMat);
  leftPage.position.set(-pageW / 2 + 0.002, 0.048, 0);
  leftPage.receiveShadow = true;
  group.add(leftPage);

  const rightPage = new THREE.Mesh(createCurvedPageGeometry(pageW, pageH, "right"), rightPageMat);
  rightPage.position.set(pageW / 2 - 0.002, 0.048, 0);
  rightPage.receiveShadow = true;
  group.add(rightPage);

  // Subtle soft parchment gutter strip bridging spine crease cleanly
  const gutterBridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.012, pageH - 0.02),
    new THREE.MeshStandardMaterial({ color: 0xe9ecea, roughness: 0.92 })
  );
  gutterBridge.position.set(0, 0.044, 0);
  group.add(gutterBridge);

  // Dynamic turning leaf for smooth page-flip animation
  const flipGeo = new THREE.PlaneGeometry(pageW, pageH, 16, 4);
  flipGeo.translate(pageW / 2, 0, 0);
  flipGeo.rotateX(-Math.PI / 2);
  const flipMat = new THREE.MeshStandardMaterial({
    color: 0xfcfcf9,
    map: paperTex,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
  const flipLeaf = new THREE.Mesh(flipGeo, flipMat);
  flipLeaf.position.set(0, 0.06, 0);
  flipLeaf.visible = false;
  flipLeaf.castShadow = true;
  group.add(flipLeaf);

  // Soft floor contact shadow catcher
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.ShadowMaterial({ opacity: 0.14 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.14;
  shadowPlane.receiveShadow = true;
  group.add(shadowPlane);

  const setFlipProgress = (p: number, dir: 1 | -1) => {
    if (p <= 0.001 || p >= 0.999) {
      flipLeaf.visible = false;
      return;
    }
    flipLeaf.visible = true;
    const angle = dir === 1 ? p * Math.PI : (1 - p) * Math.PI;
    flipLeaf.rotation.z = angle;
    flipLeaf.position.y = 0.065 + Math.sin(p * Math.PI) * 0.08;
  };

  return { group, leftPageMat, rightPageMat, flipLeaf, setFlipProgress };
}

/* ───────── 2. High-Craft Floating Recycling Specimens (6+1 types with Hand, Water & Wrinkles) ───────── */

export type SpecimenKind = "pet" | "carton" | "can" | "glass" | "box" | "special" | "vinyl";

export interface SpecimenFlowParams {
  water: number;
  deform: number;
  detach: number;
  handPose?: HandPose;
}

export interface SpecimenHandle {
  group: THREE.Group;
  update: (t: number, stepIndex: number, exploded: boolean, flow?: SpecimenFlowParams) => void;
}

export function buildRecyclingSpecimen(kind: SpecimenKind, opts?: { complexScene?: boolean }): SpecimenHandle {
  const group = new THREE.Group();
  const hand = buildSculpturalHand(1, { complexScene: opts?.complexScene ?? kind === "special" });
  hand.group.scale.setScalar(0.84);
  group.add(hand.group);

  const waterRinse = buildWaterRinseStream();
  waterRinse.group.position.set(0, 0.05, 0);
  group.add(waterRinse.group);

  const wrinkleBump = makeWrinkleBumpTexture(kind.charCodeAt(0) * 97, 30);

  if (kind === "pet") {
    // High-resolution ribbed translucent PET bottle with live squeeze wrinkle deformation
    const pts = [
      new THREE.Vector2(0.01, -0.78),
      new THREE.Vector2(0.32, -0.78),
      new THREE.Vector2(0.37, -0.70),
      new THREE.Vector2(0.365, -0.52),
      new THREE.Vector2(0.34, -0.44),
      new THREE.Vector2(0.365, -0.36),
      new THREE.Vector2(0.335, -0.20),
      new THREE.Vector2(0.36, -0.06),
      new THREE.Vector2(0.335, 0.08),
      new THREE.Vector2(0.365, 0.24),
      new THREE.Vector2(0.33, 0.44),
      new THREE.Vector2(0.16, 0.64),
      new THREE.Vector2(0.145, 0.78),
    ];
    const bodyGeo = new THREE.LatheGeometry(pts, 44);
    const baseBodyPos = new Float32Array(bodyGeo.attributes.position.array);
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xdcf4ff,
      roughness: 0.09,
      metalness: 0.0,
      transmission: 0.84,
      thickness: 0.36,
      ior: 1.46,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      bumpMap: wrinkleBump,
      bumpScale: 0.004,
      transparent: true,
      opacity: 0.92,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    group.add(body);

    // Removable wrap label with natural peel curl
    const labelGeo = new THREE.CylinderGeometry(0.376, 0.376, 0.44, 36, 6, true);
    const labelBasePos = new Float32Array(labelGeo.attributes.position.array);
    const labelMat = new THREE.MeshStandardMaterial({
      color: 0x149a7c,
      roughness: 0.38,
      metalness: 0.04,
      bumpMap: wrinkleBump,
      bumpScale: 0.008,
      side: THREE.DoubleSide,
    });
    const label = new THREE.Mesh(labelGeo, labelMat);
    label.position.y = -0.02;
    label.castShadow = true;
    group.add(label);

    // Blue threaded cap & neck ring
    const capMat = new THREE.MeshStandardMaterial({ color: 0x1d70b8, roughness: 0.34, metalness: 0.05 });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.15, 28), capMat);
    cap.position.y = 0.85;
    cap.castShadow = true;
    group.add(cap);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.162, 0.024, 12, 28), capMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.74;
    group.add(ring);

    let lastDeform = -1;
    let lastPeel = -1;

    return {
      group,
      update: (t, step, exploded, flow) => {
        const exp = exploded ? 1 : 0;
        const waterVal = flow ? flow.water : step === 0 && !exploded ? 1 : 0;
        const peelVal = exploded ? 1 : flow ? flow.detach : step >= 1 ? 1 : 0;
        const deformVal = exploded ? 0 : flow ? flow.deform : step >= 2 ? 0.92 : 0.06;

        waterRinse.update(t, waterVal);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }

        // Real organic crush creases & wrinkles on bottle geometry
        if (Math.abs(deformVal - lastDeform) > 0.004) {
          applyWrinkleDeformation(bodyGeo, baseBodyPos, deformVal, {
            freqY: 11.5,
            freqA: 5,
            squashZ: 0.48,
            twist: 0.28,
          });
          bodyMat.bumpScale = 0.004 + deformVal * 0.032;
          lastDeform = deformVal;
        }

        // Smooth curved label peel with subtle paper/film crinkle
        if (Math.abs(peelVal - lastPeel) > 0.004) {
          const lp = labelGeo.attributes.position;
          for (let i = 0; i < lp.count; i++) {
            const bx = labelBasePos[i * 3];
            const by = labelBasePos[i * 3 + 1];
            const bz = labelBasePos[i * 3 + 2];
            const ang = Math.atan2(bz, bx);
            const curlOut = peelVal * (0.14 + Math.sin(by * 9 + ang * 2) * 0.035);
            lp.setXYZ(i, bx * (1 + curlOut * 0.5) + peelVal * 0.62, by + peelVal * 0.05, bz * (1 - peelVal * 0.18));
          }
          lp.needsUpdate = true;
          labelGeo.computeVertexNormals();
          lastPeel = peelVal;
        }

        const capLift = exp * 0.3 + waterVal * 0.28;
        cap.position.y = THREE.MathUtils.lerp(cap.position.y, 0.85 + capLift - deformVal * 0.11, 0.14);
        cap.rotation.y = waterVal * 2.2;
        ring.position.y = THREE.MathUtils.lerp(ring.position.y, 0.74 + exp * 0.14 - deformVal * 0.1, 0.14);
        label.rotation.z = THREE.MathUtils.lerp(label.rotation.z, peelVal * 0.24, 0.12);
      },
    };
  }

  if (kind === "carton") {
    const paperTex = makePaperTexture("#ffffff", 0.045);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: paperTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.005,
      roughness: 0.68,
    });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0x1d836a, roughness: 0.48 });

    const bodyGeo = new THREE.BoxGeometry(0.68, 1.02, 0.68, 8, 12, 8);
    const baseBodyPos = new Float32Array(bodyGeo.attributes.position.array);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    group.add(body);

    const band = new THREE.Mesh(new RoundedBoxGeometry(0.7, 0.28, 0.7, 2, 0.02), stripeMat);
    band.position.y = 0.05;
    group.add(band);

    // Gable roof prism
    const roofGeo = new THREE.CylinderGeometry(0.01, 0.48, 0.36, 4);
    roofGeo.rotateY(Math.PI / 4);
    const roof = new THREE.Mesh(roofGeo, bodyMat);
    roof.position.y = 0.68;
    roof.castShadow = true;
    group.add(roof);

    const fin = new THREE.Mesh(new RoundedBoxGeometry(0.66, 0.14, 0.06, 2, 0.015), stripeMat);
    fin.position.y = 0.88;
    group.add(fin);

    let lastDeform = -1;

    return {
      group,
      update: (t, step, exploded, flow) => {
        const waterVal = flow ? flow.water : step === 0 && !exploded ? 1 : 0;
        const deformVal = exploded ? 0 : flow ? flow.deform : step >= 1 ? 0.92 : 0.05;
        waterRinse.update(t, waterVal);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }

        if (Math.abs(deformVal - lastDeform) > 0.005) {
          // Fold crease compression along Z with realistic paperboard bulge at edges
          const pos = bodyGeo.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const bx = baseBodyPos[i * 3];
            const by = baseBodyPos[i * 3 + 1];
            const bz = baseBodyPos[i * 3 + 2];
            const creaseWave = Math.sin(by * 7.5 + bx * 5) * 0.018 * deformVal;
            const expandX = 1 + deformVal * 0.16 * (1 - Math.abs(bz) / 0.35);
            const flatZ = 1 - deformVal * 0.74;
            pos.setXYZ(i, bx * expandX, by, bz * flatZ + creaseWave);
          }
          pos.needsUpdate = true;
          bodyGeo.computeVertexNormals();
          bodyMat.bumpScale = 0.005 + deformVal * 0.025;
          lastDeform = deformVal;
        }

        const flat = 1 - deformVal * 0.74;
        band.scale.set(1 + deformVal * 0.14, 1, flat);
        roof.scale.set(1 + deformVal * 0.12, 1 - deformVal * 0.35, flat);
        roof.position.y = THREE.MathUtils.lerp(roof.position.y, 0.68 + (exploded ? 0.35 : 0) - deformVal * 0.08, 0.12);
        fin.position.y = THREE.MathUtils.lerp(fin.position.y, 0.88 + (exploded ? 0.5 : 0) - deformVal * 0.12, 0.12);
        fin.rotation.x = THREE.MathUtils.lerp(fin.rotation.x, waterVal * 0.35, 0.12);
      },
    };
  }

  if (kind === "can") {
    const metalTex = makeBrushedMetalTexture();
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      map: metalTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.004,
      metalness: 0.86,
      roughness: 0.22,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x0d9488,
      bumpMap: wrinkleBump,
      bumpScale: 0.005,
      metalness: 0.45,
      roughness: 0.28,
    });

    const bodyGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.05, 40, 20);
    const baseBodyPos = new Float32Array(bodyGeo.attributes.position.array);
    const body = new THREE.Mesh(bodyGeo, metalMat);
    body.castShadow = true;
    group.add(body);

    const stripeGeo = new THREE.CylinderGeometry(0.367, 0.367, 0.54, 40, 14, true);
    const baseStripePos = new Float32Array(stripeGeo.attributes.position.array);
    const stripe = new THREE.Mesh(stripeGeo, accentMat);
    group.add(stripe);

    const topRim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.03, 14, 32), metalMat);
    topRim.rotation.x = Math.PI / 2;
    topRim.position.y = 0.52;
    group.add(topRim);

    const tab = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.025, 0.24, 2, 0.008), metalMat);
    tab.position.set(0, 0.55, 0.04);
    group.add(tab);

    let lastDeform = -1;

    return {
      group,
      update: (t, step, exploded, flow) => {
        const waterVal = flow ? flow.water : step === 0 && !exploded ? 1 : 0;
        const deformVal = exploded ? 0 : flow ? flow.deform : step >= 1 ? 0.9 : 0.04;
        waterRinse.update(t, waterVal);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }

        if (Math.abs(deformVal - lastDeform) > 0.005) {
          applyWrinkleDeformation(bodyGeo, baseBodyPos, deformVal, {
            freqY: 8.5,
            freqA: 4,
            squashZ: 0.52,
            twist: 0.2,
          });
          applyWrinkleDeformation(stripeGeo, baseStripePos, deformVal, {
            freqY: 8.5,
            freqA: 4,
            squashZ: 0.52,
            twist: 0.2,
          });
          metalMat.bumpScale = 0.004 + deformVal * 0.036;
          accentMat.bumpScale = 0.005 + deformVal * 0.036;
          lastDeform = deformVal;
        }
        topRim.position.y = THREE.MathUtils.lerp(topRim.position.y, 0.52 - deformVal * 0.07, 0.12);
        tab.position.y = THREE.MathUtils.lerp(tab.position.y, 0.55 + (exploded ? 0.36 : 0) - deformVal * 0.07, 0.12);
        tab.rotation.x = THREE.MathUtils.lerp(tab.rotation.x, step >= 1 || exploded ? -0.45 : 0, 0.12);
      },
    };
  }

  if (kind === "glass") {
    const pts = [
      new THREE.Vector2(0.01, -0.76),
      new THREE.Vector2(0.34, -0.76),
      new THREE.Vector2(0.35, -0.68),
      new THREE.Vector2(0.35, 0.15),
      new THREE.Vector2(0.28, 0.35),
      new THREE.Vector2(0.14, 0.56),
      new THREE.Vector2(0.13, 0.82),
    ];
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x16805c,
      roughness: 0.07,
      metalness: 0.02,
      transmission: 0.78,
      thickness: 0.5,
      ior: 1.52,
      clearcoat: 1.0,
    });
    const bottle = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), glassMat);
    bottle.castShadow = true;
    group.add(bottle);

    const capMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.75, roughness: 0.28 });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.15, 0.12, 28), capMat);
    cap.position.y = 0.86;
    cap.castShadow = true;
    group.add(cap);

    return {
      group,
      update: (t, step, exploded, flow) => {
        const waterVal = flow ? flow.water : step === 1 && !exploded ? 1 : 0;
        const detachVal = exploded ? 1 : flow ? flow.detach : step >= 1 ? 1 : 0;
        waterRinse.update(t, waterVal);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }
        cap.position.y = THREE.MathUtils.lerp(cap.position.y, 0.86 + detachVal * 0.46, 0.12);
        cap.position.x = THREE.MathUtils.lerp(cap.position.x, detachVal * 0.24, 0.12);
        cap.rotation.y = detachVal * Math.PI * 1.5;
        cap.rotation.z = THREE.MathUtils.lerp(cap.rotation.z, detachVal * 0.34, 0.12);
      },
    };
  }

  if (kind === "box") {
    const kraftTex = makeKraftTexture();
    const boxMat = new THREE.MeshStandardMaterial({
      map: kraftTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.008,
      roughness: 0.88,
      metalness: 0,
    });
    const box = new THREE.Mesh(new RoundedBoxGeometry(1.05, 0.74, 0.86, 3, 0.02), boxMat);
    box.castShadow = true;
    group.add(box);

    const tapeMat = new THREE.MeshPhysicalMaterial({
      color: 0xfef3c7,
      roughness: 0.22,
      transparent: true,
      opacity: 0.78,
    });
    const tape = new THREE.Mesh(new THREE.BoxGeometry(1.07, 0.02, 0.18), tapeMat);
    tape.position.y = 0.38;
    group.add(tape);

    const invoice = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.015, 0.22),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 })
    );
    invoice.position.set(0.24, 0.385, 0.2);
    group.add(invoice);

    return {
      group,
      update: (t, step, exploded, flow) => {
        waterRinse.update(t, 0);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }
        const peel = exploded ? 1 : flow ? flow.detach : step >= 1 ? 1 : 0;
        const deformVal = exploded ? 0 : flow ? flow.deform : step >= 2 ? 0.92 : 0;
        const flat = 1 - deformVal * 0.78;
        tape.position.y = THREE.MathUtils.lerp(tape.position.y, 0.38 + peel * 0.45, 0.12);
        tape.rotation.z = THREE.MathUtils.lerp(tape.rotation.z, peel * 0.28, 0.12);
        invoice.position.y = THREE.MathUtils.lerp(invoice.position.y, 0.385 + peel * 0.34, 0.12);
        invoice.position.x = THREE.MathUtils.lerp(invoice.position.x, 0.24 + peel * 0.36, 0.12);
        box.scale.y = THREE.MathUtils.lerp(box.scale.y, flat, 0.12);
        box.scale.x = THREE.MathUtils.lerp(box.scale.x, 1 + deformVal * 0.18, 0.12);
        boxMat.bumpScale = 0.008 + deformVal * 0.022;
      },
    };
  }

  if (kind === "vinyl") {
    // Organic crinkled snack/coffee pouch
    const pouchGeo = new THREE.BoxGeometry(0.76, 1.04, 0.24, 16, 20, 6);
    const basePos = new Float32Array(pouchGeo.attributes.position.array);
    const pos = pouchGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = basePos[i * 3];
      const y = basePos[i * 3 + 1];
      const z = basePos[i * 3 + 2];
      // Pillow pinch at top & bottom heat seals + soft organic crinkles
      const ny = y / 0.52;
      const sealPinch = Math.max(0.08, 1 - Math.pow(Math.abs(ny), 2.4) * 0.92);
      const belly = Math.cos((x / 0.38) * Math.PI * 0.48) * sealPinch;
      const crinkle = Math.sin(x * 18 + y * 11) * 0.016 + Math.cos(y * 15 - x * 9) * 0.012;
      pos.setXYZ(i, x, y, z * (0.25 + belly * 0.95) + crinkle);
    }
    pos.needsUpdate = true;
    pouchGeo.computeVertexNormals();
    const restedPos = new Float32Array(pos.array);

    const pouchMat = new THREE.MeshPhysicalMaterial({
      color: 0xd1fae5,
      roughness: 0.28,
      metalness: 0.08,
      clearcoat: 0.65,
      bumpMap: wrinkleBump,
      bumpScale: 0.022,
    });
    const pouch = new THREE.Mesh(pouchGeo, pouchMat);
    pouch.castShadow = true;
    group.add(pouch);

    let lastDeform = -1;
    return {
      group,
      update: (t, step, exploded, flow) => {
        const waterVal = flow ? flow.water : step === 0 && !exploded ? 0.85 : 0;
        const deformVal = exploded ? 0 : flow ? flow.deform : step >= 1 ? 0.85 : 0.1;
        waterRinse.update(t, waterVal);
        if (flow?.handPose) {
          hand.group.visible = !exploded;
          hand.applyPose(flow.handPose, 0.16);
        } else {
          hand.group.visible = false;
        }
        if (Math.abs(deformVal - lastDeform) > 0.005) {
          applyWrinkleDeformation(pouchGeo, restedPos, deformVal * 0.7, {
            freqY: 13,
            freqA: 6,
            squashZ: 0.3,
            twist: 0.22,
          });
          lastDeform = deformVal;
        }
      },
    };
  }

  // "special": Matte metallic battery cluster
  const metalTex = makeBrushedMetalTexture();
  const darkBody = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.32, metalness: 0.65 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0xd97706, map: metalTex, roughness: 0.24, metalness: 0.85 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.9 });

  const cells: THREE.Group[] = [];
  for (let i = -1; i <= 1; i++) {
    const cell = new THREE.Group();
    const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.72, 28), darkBody);
    lower.position.y = -0.14;
    lower.castShadow = true;
    cell.add(lower);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.182, 0.182, 0.3, 28), copperMat);
    upper.position.y = 0.37;
    upper.castShadow = true;
    cell.add(upper);

    const nub = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.07, 20), silverMat);
    nub.position.y = 0.55;
    cell.add(nub);

    cell.position.set(i * 0.42, 0, Math.abs(i) * -0.12);
    cell.rotation.z = -i * 0.08;
    group.add(cell);
    cells.push(cell);
  }

  return {
    group,
    update: (t, step, exploded, flow) => {
      waterRinse.update(t, 0);
      if (flow?.handPose) {
        hand.group.visible = !exploded;
        hand.applyPose(flow.handPose, 0.16);
      } else {
        hand.group.visible = false;
      }
      const spread = step >= 1 || exploded ? 0.56 : 0.42;
      cells.forEach((c, idx) => {
        const i = idx - 1;
        c.position.x = THREE.MathUtils.lerp(c.position.x, i * spread, 0.1);
        c.position.y = Math.sin(t * 2 + idx) * 0.04;
      });
    },
  };
}

/* ───────── 3. Multi-Step 3D Upcycling Crafts (3 interactive models) ───────── */

export type CraftId = "pet_planter" | "carton_organizer" | "can_lantern";

export interface CraftHandle {
  group: THREE.Group;
  update: (t: number, stepIndex: number, handPose?: HandPose, waterIntensity?: number) => void;
}

export function buildUpcycleCraft(craftId: CraftId): CraftHandle {
  const group = new THREE.Group();
  // Upcycling craft assemblies have layered parts; render hand softly translucent & tucked back
  const hand = buildSculpturalHand(1, { complexScene: true });
  hand.group.scale.setScalar(0.88);
  group.add(hand.group);

  const waterRinse = buildWaterRinseStream();
  waterRinse.group.position.set(0, 0.18, 0);
  group.add(waterRinse.group);

  // Studio display plinth
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(1.35, 1.42, 0.14, 48),
    new THREE.MeshStandardMaterial({ color: 0xf4f6f7, roughness: 0.72, metalness: 0.04 })
  );
  plinth.position.y = -0.92;
  plinth.receiveShadow = true;
  group.add(plinth);

  if (craftId === "pet_planter") {
    const petMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff6ff,
      roughness: 0.08,
      transmission: 0.85,
      thickness: 0.35,
      ior: 1.46,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.9,
    });

    // Bottom reservoir cup
    const bottomCup = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.52, 0.78, 36, 1, true), petMat);
    bottomCup.position.y = -0.45;
    bottomCup.castShadow = true;
    group.add(bottomCup);

    const bottomBase = new THREE.Mesh(new THREE.CircleGeometry(0.52, 36), petMat);
    bottomBase.rotation.x = -Math.PI / 2;
    bottomBase.position.y = -0.84;
    group.add(bottomBase);

    // Translucent water inside bottom reservoir
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.48, 0.42, 32),
      new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        roughness: 0.06,
        transmission: 0.72,
        transparent: true,
        opacity: 0.65,
      })
    );
    water.position.y = -0.62;
    group.add(water);

    // Upper inverted funnel half
    const funnelPts = [
      new THREE.Vector2(0.14, -0.35),
      new THREE.Vector2(0.16, -0.15),
      new THREE.Vector2(0.55, 0.25),
      new THREE.Vector2(0.57, 0.52),
    ];
    const funnel = new THREE.Mesh(new THREE.LatheGeometry(funnelPts, 36), petMat);
    funnel.castShadow = true;
    group.add(funnel);

    // Cotton wick rope
    const wick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.85, 14),
      new THREE.MeshStandardMaterial({ color: 0xf8f3e6, roughness: 0.95 })
    );
    wick.position.y = -0.25;
    group.add(wick);

    // Soil & Sculpted Ceramic Succulent
    const plantGroup = new THREE.Group();
    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.22, 0.34, 28),
      new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 })
    );
    soil.position.y = 0.26;
    plantGroup.add(soil);

    const leafMat = new THREE.MeshStandardMaterial({ color: 0x1e9b6c, roughness: 0.42, metalness: 0.04 });
    for (let ring = 0; ring < 2; ring++) {
      const count = ring === 0 ? 7 : 5;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + ring * 0.4;
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(ring === 0 ? 0.16 : 0.11, 16, 14), leafMat);
        leaf.scale.set(0.65, 1.35, 0.45);
        const r = ring === 0 ? 0.24 : 0.12;
        leaf.position.set(Math.cos(a) * r, 0.48 + ring * 0.12, Math.sin(a) * r);
        leaf.rotation.set(Math.sin(a) * (ring === 0 ? 0.65 : 0.35), -a, Math.cos(a) * (ring === 0 ? -0.65 : -0.35));
        leaf.castShadow = true;
        plantGroup.add(leaf);
      }
    }
    group.add(plantGroup);

    // Cut guide ring (visible on step 0)
    const cutRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.59, 0.016, 10, 40),
      new THREE.MeshStandardMaterial({ color: 0x0d9488, emissive: 0x0d9488, emissiveIntensity: 0.4 })
    );
    cutRing.rotation.x = Math.PI / 2;
    cutRing.position.y = -0.05;
    group.add(cutRing);

    return {
      group,
      update: (t, step, handPose, waterIntensity = 0) => {
        if (handPose) {
          hand.group.visible = true;
          hand.applyPose(handPose, 0.15);
        } else {
          hand.group.visible = false;
        }
        waterRinse.update(t, waterIntensity);
        // Step 0: whole bottle preview with cut line
        // Step 1: cut & invert upper funnel
        // Step 2: insert cotton wick & add water
        // Step 3: fill soil & succulent complete
        cutRing.visible = step === 0;
        cutRing.scale.setScalar(1 + Math.sin(t * 4) * 0.03);

        const targetFunnelY = step === 0 ? 0.46 : step === 1 ? 0.36 : 0.1;
        const targetFunnelRotX = step === 0 ? Math.PI : 0;
        funnel.position.y = THREE.MathUtils.lerp(funnel.position.y, targetFunnelY, 0.09);
        funnel.rotation.x = THREE.MathUtils.lerp(funnel.rotation.x, targetFunnelRotX, 0.09);

        water.scale.y = THREE.MathUtils.lerp(water.scale.y, step >= 2 ? 1 : 0.01, 0.1);
        water.visible = step >= 2;
        wick.scale.y = THREE.MathUtils.lerp(wick.scale.y, step >= 2 ? 1 : 0.01, 0.1);
        wick.visible = step >= 2;

        plantGroup.position.y = THREE.MathUtils.lerp(plantGroup.position.y, step >= 3 ? 0 : 0.9, 0.1);
        plantGroup.scale.setScalar(THREE.MathUtils.lerp(plantGroup.scale.x, step >= 3 ? 1 : 0.01, 0.1));
        plantGroup.visible = step >= 3;
        if (step >= 3) plantGroup.rotation.y = Math.sin(t * 0.9) * 0.08;
      },
    };
  }

  if (craftId === "carton_organizer") {
    const kraftTex = makeKraftTexture();
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xfbfaf5, roughness: 0.72 });
    const wrapMat = new THREE.MeshStandardMaterial({ map: kraftTex, roughness: 0.82 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x137d6b, roughness: 0.48 });

    // Two modular compartments
    const tallBox = new THREE.Mesh(new RoundedBoxGeometry(0.66, 1.15, 0.66, 3, 0.03), baseMat);
    tallBox.position.set(-0.36, -0.26, 0);
    tallBox.castShadow = true;
    group.add(tallBox);

    const shortBox = new THREE.Mesh(new RoundedBoxGeometry(0.66, 0.74, 0.66, 3, 0.03), baseMat);
    shortBox.position.set(0.36, -0.46, 0);
    shortBox.castShadow = true;
    group.add(shortBox);

    // Kraft decorative outer wraps
    const wrap1 = new THREE.Mesh(new RoundedBoxGeometry(0.69, 0.85, 0.69, 3, 0.03), wrapMat);
    wrap1.position.set(-0.36, -0.34, 0);
    group.add(wrap1);

    const wrap2 = new THREE.Mesh(new RoundedBoxGeometry(0.69, 0.56, 0.69, 3, 0.03), wrapMat);
    wrap2.position.set(0.36, -0.5, 0);
    group.add(wrap2);

    const trim1 = new THREE.Mesh(new RoundedBoxGeometry(0.71, 0.08, 0.71, 2, 0.02), trimMat);
    trim1.position.set(-0.36, 0.28, 0);
    group.add(trim1);

    const trim2 = new THREE.Mesh(new RoundedBoxGeometry(0.71, 0.08, 0.71, 2, 0.02), trimMat);
    trim2.position.set(0.36, -0.1, 0);
    group.add(trim2);

    // Stationery props (pencils & ruler)
    const props = new THREE.Group();
    const pencil1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
    );
    pencil1.position.set(-0.44, 0.42, 0.08);
    pencil1.rotation.z = 0.12;
    pencil1.castShadow = true;
    props.add(pencil1);

    const pencil2 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1.28, 6),
      new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.4 })
    );
    pencil2.position.set(-0.26, 0.36, -0.06);
    pencil2.rotation.z = -0.14;
    pencil2.castShadow = true;
    props.add(pencil2);

    const ruler = new THREE.Mesh(
      new RoundedBoxGeometry(0.18, 1.12, 0.035, 2, 0.008),
      new THREE.MeshStandardMaterial({ color: 0xe6ccb2, roughness: 0.55 })
    );
    ruler.position.set(0.34, 0.14, 0.04);
    ruler.rotation.z = -0.08;
    ruler.castShadow = true;
    props.add(ruler);
    group.add(props);

    return {
      group,
      update: (t, step, handPose, waterIntensity = 0) => {
        if (handPose) {
          hand.group.visible = true;
          hand.applyPose(handPose, 0.15);
        } else {
          hand.group.visible = false;
        }
        waterRinse.update(t, waterIntensity);
        const splitX = step === 0 ? 0.52 : 0.35;
        tallBox.position.x = THREE.MathUtils.lerp(tallBox.position.x, -splitX, 0.1);
        shortBox.position.x = THREE.MathUtils.lerp(shortBox.position.x, splitX, 0.1);
        wrap1.position.x = tallBox.position.x;
        wrap2.position.x = shortBox.position.x;
        trim1.position.x = tallBox.position.x;
        trim2.position.x = shortBox.position.x;

        const showWrap = step >= 2;
        wrap1.visible = showWrap;
        wrap2.visible = showWrap;
        trim1.visible = step >= 1;
        trim2.visible = step >= 1;

        props.visible = step >= 3;
        props.position.y = THREE.MathUtils.lerp(props.position.y, step >= 3 ? 0 : 0.7, 0.1);
      },
    };
  }

  // "can_lantern": Brushed aluminum starlight lantern with warm LED core
  const metalTex = makeBrushedMetalTexture();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xdbe3ea,
    map: metalTex,
    metalness: 0.82,
    roughness: 0.25,
  });
  const canBody = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 1.24, 36), bodyMat);
  canBody.position.y = -0.22;
  canBody.castShadow = true;
  group.add(canBody);

  // Glowing star perforations around cylinder
  const holes = new THREE.Group();
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  for (let row = 0; row < 3; row++) {
    const count = 8;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + row * 0.38;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(row === 1 ? 0.052 : 0.036, 10, 10), glowMat);
      dot.position.set(Math.cos(a) * 0.485, -0.52 + row * 0.3, Math.sin(a) * 0.485);
      holes.add(dot);
    }
  }
  group.add(holes);

  // Warm interior LED core + top arch handle
  const ledCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 20, 20),
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfbbf24, emissiveIntensity: 2.5 })
  );
  ledCore.position.y = -0.35;
  group.add(ledCore);

  const warmLight = new THREE.PointLight(0xffb74d, 0, 5);
  warmLight.position.set(0, -0.1, 0);
  group.add(warmLight);

  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(0.5, 0.025, 12, 32, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.75, roughness: 0.3 })
  );
  handle.position.y = 0.4;
  group.add(handle);

  return {
    group,
    update: (t, step, handPose, waterIntensity = 0) => {
      if (handPose) {
        hand.group.visible = true;
        hand.applyPose(handPose, 0.15);
      } else {
        hand.group.visible = false;
      }
      waterRinse.update(t, waterIntensity);
      holes.visible = step >= 1;
      handle.visible = step >= 2;
      handle.position.y = THREE.MathUtils.lerp(handle.position.y, step >= 2 ? 0.4 : 0.85, 0.1);
      const lit = step >= 3;
      ledCore.visible = lit;
      glowMat.emissiveIntensity = lit ? 2.1 + Math.sin(t * 3.5) * 0.4 : 0.1;
      glowMat.color.setHex(lit ? 0xfef08a : 0x334155);
      warmLight.intensity = THREE.MathUtils.lerp(warmLight.intensity, lit ? 2.8 : 0, 0.1);
    },
  };
}

/* ───────── 4. Uncommon 3D Protein Character: "아미노 두부 큐브 (Tofu-Helix)" ───────── */

export interface TofuHelixHandle {
  group: THREE.Group;
  update: (t: number, proteinDvPct: number) => void;
}

export function buildTofuHelixCharacter(): TofuHelixHandle {
  const group = new THREE.Group();

  // Glossy chamfered ivory porcelain tofu cube
  const tofuMat = new THREE.MeshPhysicalMaterial({
    color: 0xfffdf7,
    roughness: 0.18,
    metalness: 0.0,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
    sheen: 0.35,
    sheenColor: new THREE.Color(0xe6f7f1),
  });
  const bodyGroup = new THREE.Group();
  const cube = new THREE.Mesh(new RoundedBoxGeometry(1.06, 0.96, 0.96, 6, 0.18), tofuMat);
  cube.castShadow = true;
  cube.receiveShadow = true;
  bodyGroup.add(cube);

  // Subtle ceramic silk ribbon belt
  const belt = new THREE.Mesh(
    new RoundedBoxGeometry(1.09, 0.11, 0.99, 4, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.35, metalness: 0.08 })
  );
  belt.position.y = -0.24;
  bodyGroup.add(belt);

  // Cute expressive dark-ink eyes + rosy ceramic cheeks + small smile
  const inkMat = new THREE.MeshStandardMaterial({ color: 0x182226, roughness: 0.2 });
  const blushMat = new THREE.MeshStandardMaterial({ color: 0xf9a8b8, roughness: 0.55 });
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 16), inkMat);
  leftEye.position.set(-0.22, 0.08, 0.47);
  const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 16), inkMat);
  rightEye.position.set(0.22, 0.08, 0.47);
  bodyGroup.add(leftEye, rightEye);

  const eyeShineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const lShine = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 10), eyeShineMat);
  lShine.position.set(-0.2, 0.1, 0.525);
  const rShine = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 10), eyeShineMat);
  rShine.position.set(0.24, 0.1, 0.525);
  bodyGroup.add(lShine, rShine);

  const lBlush = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 14), blushMat);
  lBlush.scale.set(1.2, 0.65, 0.35);
  lBlush.position.set(-0.34, -0.04, 0.46);
  const rBlush = lBlush.clone();
  rBlush.position.x = 0.34;
  bodyGroup.add(lBlush, rBlush);

  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 10, 20, Math.PI), inkMat);
  smile.rotation.z = Math.PI;
  smile.position.set(0, -0.02, 0.48);
  bodyGroup.add(smile);
  group.add(bodyGroup);

  // Floating emerald crystalline amino-acid double-helix halo above the cube
  const helixGroup = new THREE.Group();
  helixGroup.position.y = 0.92;
  const strandMatA = new THREE.MeshPhysicalMaterial({
    color: 0x0d9488,
    roughness: 0.15,
    metalness: 0.1,
    clearcoat: 1.0,
    emissive: 0x0d9488,
    emissiveIntensity: 0.18,
  });
  const strandMatB = new THREE.MeshPhysicalMaterial({
    color: 0x34d399,
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.9,
  });

  const nodes = 12;
  for (let i = 0; i < nodes; i++) {
    const a = (i / nodes) * Math.PI * 2;
    const r = 0.44;
    const wave = Math.sin(a * 2) * 0.11;
    const bA = new THREE.Mesh(new THREE.OctahedronGeometry(0.068, 1), strandMatA);
    bA.position.set(Math.cos(a) * r, wave, Math.sin(a) * r);
    const bB = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 1), strandMatB);
    bB.position.set(Math.cos(a) * (r * 0.72), -wave, Math.sin(a) * (r * 0.72));
    helixGroup.add(bA, bB);
  }
  group.add(helixGroup);

  // Orbiting translucent edamame crystal satellites
  const satellites = new THREE.Group();
  const podMat = new THREE.MeshPhysicalMaterial({
    color: 0x6ee7b7,
    roughness: 0.14,
    transmission: 0.55,
    thickness: 0.25,
    clearcoat: 1.0,
  });
  for (let i = 0; i < 2; i++) {
    const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.18, 8, 16), podMat);
    pod.position.set(i === 0 ? 0.92 : -0.92, 0.12, 0);
    pod.rotation.z = i === 0 ? -0.45 : 0.45;
    pod.castShadow = true;
    satellites.add(pod);
  }
  group.add(satellites);

  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 32),
    new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.08 })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = -0.68;
  group.add(shadowDisc);

  return {
    group,
    update: (t, proteinDvPct) => {
      const energy = THREE.MathUtils.clamp(proteinDvPct / 40, 0.15, 1.35);
      bodyGroup.position.y = Math.sin(t * (1.8 + energy * 1.4)) * (0.04 + energy * 0.05);
      bodyGroup.rotation.y = Math.sin(t * 0.85) * 0.22;
      helixGroup.rotation.y = t * (0.65 + energy * 1.35);
      helixGroup.scale.setScalar(0.75 + Math.min(0.45, energy * 0.35));
      strandMatA.emissiveIntensity = 0.1 + energy * 0.35;
      satellites.rotation.y = -t * (0.55 + energy * 0.9);
      satellites.position.y = Math.cos(t * 2) * 0.07;
      // Squish gently on high protein
      const bounce = 1 + Math.sin(t * (3.6 + energy * 2)) * 0.025 * energy;
      cube.scale.set(1 / Math.sqrt(bounce), bounce, 1 / Math.sqrt(bounce));
    },
  };
}

/* ───────── 5. 3-Layer Public Rule Architectural Stack ───────── */

export interface PublicRuleStackHandle {
  group: THREE.Group;
  update: (t: number, activeLayer: 0 | 1 | 2, hasSigungu: boolean, hasHome: boolean) => void;
}

export function buildPublicRuleStack(): PublicRuleStackHandle {
  const group = new THREE.Group();

  const slabGeo = new RoundedBoxGeometry(2.35, 0.24, 1.65, 5, 0.06);

  // Layer 0: National (Frosted Mineral Alabaster)
  const mat0 = new THREE.MeshPhysicalMaterial({
    color: 0xe6eff0,
    roughness: 0.35,
    metalness: 0.05,
    clearcoat: 0.6,
  });
  const slab0 = new THREE.Mesh(slabGeo, mat0);
  slab0.position.y = -0.56;
  slab0.castShadow = true;
  slab0.receiveShadow = true;

  // Layer 1: Sigungu Public Rule (Translucent Emerald-Teal Glass)
  const mat1 = new THREE.MeshPhysicalMaterial({
    color: 0x3ba89a,
    roughness: 0.14,
    metalness: 0.02,
    transmission: 0.56,
    thickness: 0.45,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.9,
  });
  const slab1 = new THREE.Mesh(slabGeo, mat1);
  slab1.position.y = 0.04;
  slab1.castShadow = true;

  // Layer 2: Home Schedule (Crisp Porcelain Cap with Emerald Top Rim)
  const mat2 = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 1.0,
  });
  const slab2 = new THREE.Mesh(slabGeo, mat2);
  slab2.position.y = 0.64;
  slab2.castShadow = true;

  const capRing = new THREE.Mesh(
    new RoundedBoxGeometry(2.12, 0.05, 1.42, 3, 0.02),
    new THREE.MeshStandardMaterial({ color: 0x0d7377, roughness: 0.3, metalness: 0.12 })
  );
  capRing.position.y = 0.13;
  slab2.add(capRing);

  // Four vertical ceramic pins uniting the 3-layer stack
  const pinMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.25 });
  const pinCoords: Array<[number, number]> = [
    [-0.95, -0.62],
    [0.95, -0.62],
    [-0.95, 0.62],
    [0.95, 0.62],
  ];
  pinCoords.forEach(([x, z]) => {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.4, 12), pinMat);
    pin.position.set(x, 0.04, z);
    group.add(pin);
  });

  group.add(slab0, slab1, slab2);

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 6),
    new THREE.ShadowMaterial({ opacity: 0.12 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.95;
  shadowPlane.receiveShadow = true;
  group.add(shadowPlane);

  const slabs = [slab0, slab1, slab2];
  const baseY = [-0.56, 0.04, 0.64];

  return {
    group,
    update: (t, activeLayer, hasSigungu, hasHome) => {
      slabs.forEach((s, i) => {
        const focused = i === activeLayer;
        const targetY = baseY[i] + (focused ? 0.14 : 0) + Math.sin(t * 1.6 + i * 1.1) * 0.025;
        const targetZ = focused ? 0.22 : 0;
        const targetScale = focused ? 1.04 : 0.98;
        s.position.y = THREE.MathUtils.lerp(s.position.y, targetY, 0.1);
        s.position.z = THREE.MathUtils.lerp(s.position.z, targetZ, 0.1);
        s.scale.x = THREE.MathUtils.lerp(s.scale.x, targetScale, 0.1);
        s.scale.z = THREE.MathUtils.lerp(s.scale.z, targetScale, 0.1);
      });
      mat1.opacity = hasSigungu ? 0.92 : 0.45;
      mat2.opacity = hasHome ? 1.0 : 0.62;
      mat2.transparent = !hasHome;
    },
  };
}
