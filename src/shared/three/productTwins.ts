import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { CuratedProduct } from "@/domain/curatedCatalog";
import { makeBrushedMetalTexture, makePaperTexture, makeWrinkleBumpTexture } from "./studio";
import { applyWrinkleDeformation, buildSculpturalHand, type HandPose } from "./handRig";

export interface ProductTwinHandle {
  group: THREE.Group;
  update: (t: number, inspectPhase: 0 | 1 | 2) => void;
}

/**
 * Generates an editorial high-DPI product label texture directly wrapped onto the 3D twin
 * so the package visually matches the exact product name, brand, packaging form, and macros.
 */
function makeProductLabelTexture(p: CuratedProduct): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  const { primaryHex, secondaryHex, accentHex, textHex, formBadge, packSubtext } = p.twin;

  // Base packaging surface
  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, 512, 512);

  // Clean architectural band + diagonal tactile accent
  ctx.fillStyle = secondaryHex;
  ctx.fillRect(0, 0, 512, 92);
  ctx.fillRect(0, 442, 512, 70);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 92, 512, 12);

  // Subtle paper/foil micro-texture
  let seed = p.id.split("").reduce((s, ch) => s + ch.charCodeAt(0) * 31, 101);
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.035)";
    ctx.fillRect(rand() * 512, rand() * 512, 2, 2);
  }

  // Brand header
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 26px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(p.brand.toUpperCase(), 256, 58);

  // Packaging form pill in center-top
  ctx.fillStyle = "rgba(15, 23, 42, 0.12)";
  ctx.beginPath();
  ctx.roundRect(146, 132, 220, 42, 21);
  ctx.fill();
  ctx.fillStyle = textHex;
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(formBadge, 256, 160);

  // Product title (wrapped cleanly to 2 lines max)
  ctx.fillStyle = textHex;
  ctx.font = "800 34px system-ui, -apple-system, sans-serif";
  const words = p.name.split(" ");
  let l1 = "";
  let l2 = "";
  for (const w of words) {
    if ((l1 + " " + w).trim().length <= 11) l1 = (l1 + " " + w).trim();
    else l2 = (l2 + " " + w).trim();
  }
  ctx.fillText(l1, 256, 236);
  if (l2) ctx.fillText(l2, 256, 280);

  // Subtitle & Nutrition micro-badge strip
  ctx.fillStyle = textHex;
  ctx.globalAlpha = 0.72;
  ctx.font = "600 18px system-ui, -apple-system, sans-serif";
  ctx.fillText(packSubtext, 256, 330);
  ctx.globalAlpha = 1;

  // Crisp macro callout chips (kcal · protein · sugar)
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.beginPath();
  ctx.roundRect(62, 360, 388, 56, 16);
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    `${p.nutrition.kcal}kcal · 단백질 ${p.nutrition.protein_g}g · 당 ${p.nutrition.sugar_g}g`,
    256,
    395
  );

  // Footer
  ctx.fillStyle = "#ffffff";
  ctx.font = "600 18px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${p.servingLabel} · Nutri ${p.nutriGrade}`, 256, 484);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds an authentic, high-craft 3D exact packaging twin for any of the 49 curated products:
 * pouches (stand/pillow/retort with natural crinkles), translucent PET bottles, gable/brick cartons,
 * crisp paper boxes/곽, aluminum beer/coffee/tuna cans, plastic cups/trays, and glass bottles.
 */
export function buildCuratedProductTwin(p: CuratedProduct): ProductTwinHandle {
  const group = new THREE.Group();
  const bodyRoot = new THREE.Group();
  group.add(bodyRoot);

  const labelTex = makeProductLabelTexture(p);
  const wrinkleBump = makeWrinkleBumpTexture(p.id.length * 173, 24);
  const paperTex = makePaperTexture(p.twin.primaryHex, 0.04);
  const metalTex = makeBrushedMetalTexture();

  const [sx, sy, sz] = p.twin.scale;
  const form = p.twin.form;

  // Smooth apricot-yellow studio hand — softly translucent & tucked behind complex packaging
  const hand = buildSculpturalHand(1, { complexScene: true });
  hand.group.scale.setScalar(0.74);
  group.add(hand.group);

  let deformableGeo: THREE.BufferGeometry | null = null;
  let deformableBase: Float32Array | null = null;
  let lidMesh: THREE.Object3D | null = null;

  if (form === "pouch_stand" || form === "pouch_pillow" || form === "retort_pouch") {
    const geo = new THREE.BoxGeometry(0.86 * sx, 1.12 * sy, 0.34 * sz, 18, 22, 6);
    const pos = geo.attributes.position;
    const raw = new Float32Array(pos.array);
    const halfH = 0.56 * sy;
    const halfW = 0.43 * sx;
    for (let i = 0; i < pos.count; i++) {
      const x = raw[i * 3];
      const y = raw[i * 3 + 1];
      const z = raw[i * 3 + 2];
      const ny = y / halfH;
      // Stand-up pouch has wider gusset bottom; pillow/retort pinches both ends cleanly
      const topPinch = Math.max(0.08, 1 - Math.pow(Math.max(0, ny), 2.2) * 0.92);
      const botPinch =
        form === "pouch_stand"
          ? 0.65 + (1 - Math.abs(Math.min(0, ny))) * 0.35
          : Math.max(0.08, 1 - Math.pow(Math.abs(Math.min(0, ny)), 2.2) * 0.92);
      const pinch = ny >= 0 ? topPinch : botPinch;
      const belly = Math.cos((x / halfW) * Math.PI * 0.46) * pinch;
      const crinkle =
        (Math.sin(x * 16 + y * 10) * 0.014 + Math.cos(y * 14 - x * 11) * 0.01) * p.twin.wrinkle;
      pos.setXYZ(i, x, y, z * (0.2 + belly * 0.92) + crinkle);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    deformableGeo = geo;
    deformableBase = new Float32Array(pos.array);

    const mat = new THREE.MeshPhysicalMaterial({
      map: labelTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.014 + p.twin.wrinkle * 0.016,
      roughness: form === "retort_pouch" ? 0.24 : 0.34,
      metalness: form === "retort_pouch" ? 0.52 : 0.06,
      clearcoat: 0.55,
    });
    const pouch = new THREE.Mesh(geo, mat);
    pouch.castShadow = true;
    bodyRoot.add(pouch);

    // Cheerpack spout cap if it's a spouted retort pouch
    if (p.id === "gen_cheerpack") {
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 0.16, 20),
        new THREE.MeshStandardMaterial({ color: p.twin.capHex, roughness: 0.3 })
      );
      cap.position.y = halfH + 0.08;
      bodyRoot.add(cap);
      lidMesh = cap;
    }
  } else if (form === "pet_bottle") {
    const pts = [
      new THREE.Vector2(0.01, -0.72),
      new THREE.Vector2(0.32 * sx, -0.72),
      new THREE.Vector2(0.36 * sx, -0.62),
      new THREE.Vector2(0.35 * sx, -0.34),
      new THREE.Vector2(0.32 * sx, -0.18),
      new THREE.Vector2(0.35 * sx, 0.06),
      new THREE.Vector2(0.35 * sx, 0.26),
      new THREE.Vector2(0.31 * sx, 0.44),
      new THREE.Vector2(0.15 * sx, 0.62),
      new THREE.Vector2(0.135 * sx, 0.76),
    ];
    const geo = new THREE.LatheGeometry(pts, 40);
    deformableGeo = geo;
    deformableBase = new Float32Array(geo.attributes.position.array);
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: p.twin.primaryHex,
      roughness: 0.07,
      transmission: 0.82,
      thickness: 0.35,
      ior: 1.46,
      clearcoat: 1.0,
      bumpMap: wrinkleBump,
      bumpScale: 0.004,
      transparent: true,
      opacity: 0.92,
    });
    const bottle = new THREE.Mesh(geo, bodyMat);
    bottle.scale.y = sy * 0.85;
    bottle.castShadow = true;
    bodyRoot.add(bottle);

    // Wrap label band
    const lbl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.362 * sx, 0.362 * sx, 0.48 * sy * 0.85, 36, 1, true),
      new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.38, side: THREE.DoubleSide })
    );
    lbl.position.y = -0.04;
    bodyRoot.add(lbl);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.155 * sx, 0.155 * sx, 0.14, 24),
      new THREE.MeshStandardMaterial({ color: p.twin.capHex, roughness: 0.32 })
    );
    cap.position.y = 0.82 * sy * 0.85;
    cap.castShadow = true;
    bodyRoot.add(cap);
    lidMesh = cap;
  } else if (form === "paper_box") {
    const sideMat = new THREE.MeshStandardMaterial({
      color: p.twin.primaryHex,
      map: paperTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.006,
      roughness: 0.82,
    });
    const frontMat = new THREE.MeshStandardMaterial({
      map: labelTex,
      bumpMap: wrinkleBump,
      bumpScale: 0.005,
      roughness: 0.72,
    });
    const mats = [sideMat, sideMat, sideMat, sideMat, frontMat, frontMat];
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.86 * sx, 1.08 * sy, 0.62 * sz), mats);
    box.castShadow = true;
    bodyRoot.add(box);

    // Crisp top crease seam strip
    const seam = new THREE.Mesh(
      new THREE.BoxGeometry(0.84 * sx, 0.015, 0.04),
      new THREE.MeshStandardMaterial({ color: p.twin.secondaryHex, roughness: 0.6 })
    );
    seam.position.y = 0.545 * sy;
    bodyRoot.add(seam);
  } else if (form === "carton_gable" || form === "carton_brick") {
    const sideMat = new THREE.MeshStandardMaterial({ color: p.twin.primaryHex, map: paperTex, roughness: 0.68 });
    const frontMat = new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.6 });
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.74 * sx, 0.96 * sy, 0.72 * sz),
      [sideMat, sideMat, sideMat, sideMat, frontMat, frontMat]
    );
    body.castShadow = true;
    bodyRoot.add(body);

    if (form === "carton_gable") {
      const roofGeo = new THREE.CylinderGeometry(0.01, 0.52 * sx, 0.34, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, sideMat);
      roof.position.y = 0.48 * sy + 0.17;
      roof.scale.set(1, 1, sz / sx);
      bodyRoot.add(roof);

      const fin = new THREE.Mesh(
        new RoundedBoxGeometry(0.72 * sx, 0.11, 0.055, 2, 0.015),
        new THREE.MeshStandardMaterial({ color: p.twin.secondaryHex, roughness: 0.5 })
      );
      fin.position.y = 0.48 * sy + 0.34;
      bodyRoot.add(fin);
    } else {
      // Sterilized brick pack folded corner ears + optional cap/straw
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 0.08, 18),
        new THREE.MeshStandardMaterial({ color: p.twin.capHex, roughness: 0.34 })
      );
      cap.position.set(0.12 * sx, 0.48 * sy + 0.04, 0);
      bodyRoot.add(cap);
      lidMesh = cap;
    }
  } else if (form === "alu_can" || form === "tuna_can") {
    const r = form === "tuna_can" ? 0.46 * sx : 0.34 * sx;
    const h = form === "tuna_can" ? 0.52 * sy : 1.04 * sy;
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      map: metalTex,
      metalness: 0.86,
      roughness: 0.22,
    });
    const wrapMat = new THREE.MeshStandardMaterial({
      map: labelTex,
      metalness: 0.36,
      roughness: 0.28,
    });
    const geo = new THREE.CylinderGeometry(r, r, h, 38, 14);
    deformableGeo = geo;
    deformableBase = new Float32Array(geo.attributes.position.array);
    const can = new THREE.Mesh(geo, [wrapMat, metalMat, metalMat]);
    can.castShadow = true;
    bodyRoot.add(can);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.96, 0.025, 12, 32), metalMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = h * 0.5;
    bodyRoot.add(rim);

    const tab = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.02, 0.22, 2, 0.006), metalMat);
    tab.position.set(0, h * 0.5 + 0.025, 0.04);
    bodyRoot.add(tab);
    lidMesh = tab;
  } else if (form === "glass_bottle") {
    const pts = [
      new THREE.Vector2(0.01, -0.72),
      new THREE.Vector2(0.34 * sx, -0.72),
      new THREE.Vector2(0.36 * sx, -0.58),
      new THREE.Vector2(0.35 * sx, 0.12),
      new THREE.Vector2(0.28 * sx, 0.36),
      new THREE.Vector2(0.14 * sx, 0.58),
      new THREE.Vector2(0.13 * sx, 0.8),
    ];
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: p.twin.primaryHex,
      roughness: 0.06,
      metalness: 0.02,
      transmission: 0.78,
      thickness: 0.45,
      ior: 1.52,
      clearcoat: 1.0,
    });
    const bottle = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), glassMat);
    bottle.scale.y = sy * 0.85;
    bottle.castShadow = true;
    bodyRoot.add(bottle);

    const lbl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.362 * sx, 0.362 * sx, 0.44 * sy * 0.85, 36, 1, true),
      new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.42 })
    );
    lbl.position.y = -0.14;
    bodyRoot.add(lbl);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15 * sx, 0.15 * sx, 0.12, 24),
      new THREE.MeshStandardMaterial({ color: p.twin.capHex, metalness: 0.72, roughness: 0.28 })
    );
    cap.position.y = 0.84 * sy * 0.85;
    bodyRoot.add(cap);
    lidMesh = cap;
  } else if (form === "plastic_cup" || form === "composite_cup") {
    const topR = 0.4 * sx;
    const botR = 0.28 * sx;
    const h = 0.94 * sy;
    const cupMat = new THREE.MeshPhysicalMaterial({
      map: labelTex,
      roughness: form === "composite_cup" ? 0.65 : 0.24,
      clearcoat: form === "composite_cup" ? 0.25 : 0.8,
    });
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(topR, botR, h, 36), cupMat);
    cup.castShadow = true;
    bodyRoot.add(cup);

    const lid = new THREE.Mesh(
      new THREE.CylinderGeometry(topR * 1.04, topR * 1.05, 0.1, 36),
      new THREE.MeshPhysicalMaterial({
        color: p.twin.capHex,
        roughness: 0.18,
        clearcoat: 0.9,
        transparent: true,
        opacity: 0.88,
      })
    );
    lid.position.y = h * 0.5 + 0.04;
    bodyRoot.add(lid);
    lidMesh = lid;
  } else {
    // plastic_tray (tofu / natto / cherry tomato / instant rice)
    const trayMat = new THREE.MeshPhysicalMaterial({
      color: p.twin.primaryHex,
      roughness: 0.22,
      clearcoat: 0.75,
    });
    const tray = new THREE.Mesh(new RoundedBoxGeometry(0.94 * sx, 0.56 * sy, 0.84 * sz, 4, 0.06), trayMat);
    tray.castShadow = true;
    bodyRoot.add(tray);

    const topSeal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92 * sx, 0.82 * sz),
      new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.35 })
    );
    topSeal.rotation.x = -Math.PI / 2;
    topSeal.position.y = 0.285 * sy;
    bodyRoot.add(topSeal);
    lidMesh = topSeal;
  }

  // Contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.75, 32),
    new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.08 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.82;
  group.add(shadow);

  let curDeform = 0;

  return {
    group,
    update: (t, inspectPhase) => {
      // Phase 0: Hero product showcase (gentle float & rotation)
      // Phase 1: Sculptural hand peels/opens lid/film
      // Phase 2: Sculptural hand compresses/folds package for recycling
      bodyRoot.position.y = Math.sin(t * 1.7) * 0.035;
      bodyRoot.rotation.y = inspectPhase === 0 ? t * 0.42 : THREE.MathUtils.lerp(bodyRoot.rotation.y, 0.28, 0.08);

      const targetDeform = inspectPhase === 2 ? 0.65 : 0;
      if (deformableGeo && deformableBase && Math.abs(curDeform - targetDeform) > 0.005) {
        curDeform = THREE.MathUtils.lerp(curDeform, targetDeform, 0.1);
        applyWrinkleDeformation(deformableGeo, deformableBase, curDeform, {
          freqY: 10,
          freqA: 5,
          squashZ: 0.35,
          twist: 0.18,
        });
      }

      if (lidMesh) {
        const lift = inspectPhase >= 1 ? 0.32 : 0;
        lidMesh.position.y = THREE.MathUtils.lerp(
          lidMesh.position.y,
          (lidMesh.userData.baseY ?? (lidMesh.userData.baseY = lidMesh.position.y)) + lift,
          0.12
        );
      }

      if (inspectPhase === 0) {
        // Smoothly fade and tuck hand away during clean hero showcase
        hand.applyPose(
          {
            position: [0.56, 0.22, 0.2],
            rotation: [-0.15, -0.35, 0.2],
            curls: [0.2, 0.16, 0.18, 0.22, 0.26],
            spread: 0.1,
            opacity: 0,
            recedeZ: -0.35,
          },
          0.14
        );
      } else {
        const pull = Math.sin(((t * 0.65) % 1) * Math.PI);
        const press = 0.5 - 0.5 * Math.cos(t * 2.8);
        const pose: HandPose =
          inspectPhase === 1
            ? {
                position: [0.46 + pull * 0.1, 0.44 + pull * 0.08, 0.28 + pull * 0.04],
                rotation: [-0.28 - pull * 0.1, -0.45 - pull * 0.2, 0.34 + pull * 0.12],
                curls: [0.82 + pull * 0.12, 0.9 + pull * 0.12, 0.34, 0.42, 0.48],
                spread: 0.06,
                opacity: 0.68,
                recedeZ: -0.06,
              }
            : {
                position: [0.44 - press * 0.1, 0.02 - press * 0.02, 0.38 - press * 0.08],
                rotation: [-0.2 + press * 0.12, -0.32 + press * 0.1, 0.26 - press * 0.1],
                curls: [0.52 + press * 0.16, 0.64 + press * 0.2, 0.66 + press * 0.2, 0.68 + press * 0.18, 0.7 + press * 0.16],
                spread: 0.03,
                opacity: 0.62,
                recedeZ: -0.08,
              };
        hand.applyPose(pose, 0.15);
      }
    },
  };
}
