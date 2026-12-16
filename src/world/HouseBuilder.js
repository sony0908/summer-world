import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

function makeBox(w, h, d, x, y, z, color, rotX = 0, rotY = 0, rotZ = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rotX || rotY || rotZ) {
    geo.rotateX(rotX);
    geo.rotateY(rotY);
    geo.rotateZ(rotZ);
  }
  geo.translate(x, y, z);
  const out = colorizeGeometry(geo, color);
  geo.dispose();
  return out;
}

/**
 * Construye un faldón de techo hermético que se apoya directamente sobre la arista
 * (x0, y0) -> (x1, y1), sobresaliendo `overhang` hacia afuera y penetrando ligeramente
 * en el muro para garantizar CERO rendijas desde cualquier ángulo.
 */
function makeSealedRoofSlope(x0, y0, x1, y1, depthZ, thick, overhang, color) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const baseLen = Math.hypot(dx, dy);
  const ux = dx / baseLen;
  const uy = dy / baseLen;

  // Normal hacia afuera/arriba del faldón
  let nx = -uy;
  let ny = ux;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
  }

  // Extender ligeramente en la cumbrera (+0.08) y hacia el alero (+overhang)
  const startX = x0 - ux * 0.08;
  const startY = y0 - uy * 0.08;
  const endX = x1 + ux * overhang;
  const endY = y1 + uy * overhang;
  const totalLen = Math.hypot(endX - startX, endY - startY);

  // Centro del bloque desplazado (thick*0.5 - 0.05) hacia afuera -> penetra 5cm dentro del muro
  const midX = (startX + endX) * 0.5 + nx * (thick * 0.5 - 0.05);
  const midY = (startY + endY) * 0.5 + ny * (thick * 0.5 - 0.05);
  const angleZ = Math.atan2(dy, dx);

  return makeBox(totalLen, thick, depthZ, midX, midY, 0, color, 0, 0, angleZ);
}

/**
 * Casa costera detallada estilo Summer Afternoon:
 * - Volumen pentagonal único + faldones de techo sellados (cero rendijas)
 * - Vigas de madera (timber framing), puerta en arco, persianas con lamas,
 *   ventana superior en arco, jardinera con plantitas, porche y chimenea.
 */
export function buildCoastalHouseGeometry(seed = 101) {
  const rand = mulberry32(seed);
  const parts = [];

  const wallPalettes = [0xece2ca, 0xe7d6c7, 0xede3c9, 0xe2d8cc];
  const roofPalettes = [0x677a91, 0xd16c55, 0xc36c75, 0x778d9f];
  const shutterPalettes = [0x8eb87c, 0x7da49a, 0xc98d6b, 0x8ea7b8];

  const wallCol = wallPalettes[Math.floor(rand() * wallPalettes.length)];
  const roofCol = roofPalettes[Math.floor(rand() * roofPalettes.length)];
  const shutterCol = shutterPalettes[Math.floor(rand() * shutterPalettes.length)];
  const beamCol = 0x9b8066;
  const woodCol = 0xa98562;
  const trimCol = 0xf4eee0;
  const glassCol = 0x7aa9c4;
  const plantCol = 0x206852;
  const bracketCol = 0x4f5f70;

  const isSteepCottage = rand() > 0.45;
  const w = isSteepCottage ? 4.8 + rand() * 0.8 : 5.2 + rand() * 1.0;
  const d = 4.6 + rand() * 1.0;
  const wallH = isSteepCottage ? 2.65 + rand() * 0.25 : 4.2 + rand() * 0.45;
  const roofH = isSteepCottage ? 3.05 + rand() * 0.45 : 1.75 + rand() * 0.35;

  // 1) Cuerpo sólido único (muro + hastial en un solo prisma pentagonal -> CERO grietas)
  const houseShape = new THREE.Shape();
  houseShape.moveTo(-w * 0.5, 0);
  houseShape.lineTo(w * 0.5, 0);
  houseShape.lineTo(w * 0.5, wallH);
  houseShape.lineTo(0, wallH + roofH);
  houseShape.lineTo(-w * 0.5, wallH);
  houseShape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(houseShape, { depth: d, bevelEnabled: false });
  bodyGeo.translate(0, 0, -d * 0.5);
  parts.push(colorizeGeometry(bodyGeo, wallCol));
  bodyGeo.dispose();

  // Zócalo inferior ligeramente hundido para asentarse en el terreno
  parts.push(makeBox(w + 0.16, 0.32, d + 0.16, 0, 0.08, 0, 0xc9beae));

  // 2) Faldones del techo sellados herméticamente contra las aristas del hastial
  const roofDepthZ = d + 0.78;
  const roofThick = 0.22;
  const overhang = 0.62;
  parts.push(makeSealedRoofSlope(0, wallH + roofH, -w * 0.5, wallH, roofDepthZ, roofThick, overhang, roofCol));
  parts.push(makeSealedRoofSlope(0, wallH + roofH, w * 0.5, wallH, roofDepthZ, roofThick, overhang, roofCol));
  // Cumbrera sellada en la cima
  parts.push(makeBox(0.28, 0.24, roofDepthZ + 0.04, 0, wallH + roofH + 0.06, 0, roofCol));

  // 3) Vigas de madera (timber framing estilo cabaña de image_2.png)
  const frontZ = d * 0.5 + 0.03;
  const backZ = -d * 0.5 - 0.03;
  // Pilares de esquina y viga horizontal media
  for (const sx of [-w * 0.5 + 0.08, w * 0.5 - 0.08]) {
    parts.push(makeBox(0.18, wallH, 0.12, sx, wallH * 0.5, frontZ, beamCol));
    parts.push(makeBox(0.18, wallH, 0.12, sx, wallH * 0.5, backZ, beamCol));
  }
  parts.push(makeBox(w + 0.06, 0.16, 0.12, 0, wallH, frontZ, beamCol));
  parts.push(makeBox(w + 0.06, 0.16, 0.12, 0, wallH, backZ, beamCol));

  // Vigas del hastial superior (vertical central + travesaño)
  parts.push(makeBox(0.14, roofH * 0.92, 0.10, 0, wallH + roofH * 0.46, frontZ, beamCol));
  parts.push(makeBox(w * 0.52, 0.13, 0.10, 0, wallH + roofH * 0.52, frontZ, beamCol));

  // 4) Puerta en arco con marco y manilla (fachada frontal)
  const doorX = -w * 0.23;
  const doorW = 1.04;
  const doorRectH = 1.48;
  const archR = doorW * 0.5;

  const doorShape = new THREE.Shape();
  doorShape.moveTo(-archR, 0);
  doorShape.lineTo(archR, 0);
  doorShape.lineTo(archR, doorRectH);
  doorShape.absarc(0, doorRectH, archR, 0, Math.PI, false);
  doorShape.closePath();

  const doorGeo = new THREE.ExtrudeGeometry(doorShape, { depth: 0.12, bevelEnabled: false, curveSegments: 14 });
  doorGeo.translate(doorX, 0.14, d * 0.5 - 0.02);
  parts.push(colorizeGeometry(doorGeo, woodCol));
  doorGeo.dispose();

  // Marco en arco ligeramente mayor
  const frameShape = new THREE.Shape();
  const fr = archR + 0.09;
  frameShape.moveTo(-fr, 0);
  frameShape.lineTo(fr, 0);
  frameShape.lineTo(fr, doorRectH);
  frameShape.absarc(0, doorRectH, fr, 0, Math.PI, false);
  frameShape.closePath();
  const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 0.08, bevelEnabled: false, curveSegments: 14 });
  frameGeo.translate(doorX, 0.12, d * 0.5 - 0.03);
  parts.push(colorizeGeometry(frameGeo, beamCol));
  frameGeo.dispose();

  // Manilla y línea horizontal de tabla en la puerta
  parts.push(makeBox(0.05, 0.18, 0.08, doorX - 0.32, 1.02, d * 0.5 + 0.11, trimCol));
  parts.push(makeBox(doorW * 0.94, 0.05, 0.04, doorX, 1.18, d * 0.5 + 0.10, beamCol));

  // 5) Ventana con persiana de lamas horizontales (como en image_2.png!)
  const addLouveredWindow = (x, y, z, ww, wh, rotY = 0) => {
    const winParts = [];
    winParts.push(makeBox(ww + 0.14, wh + 0.14, 0.10, 0, 0, 0, shutterCol));
    const slatCount = 7;
    for (let s = 0; s < slatCount; s++) {
      const sy = -wh * 0.42 + (s / (slatCount - 1)) * (wh * 0.84);
      winParts.push(makeBox(ww * 0.92, 0.055, 0.13, 0, sy, 0.02, 0x6f9462, 0.25, 0, 0));
    }
    const mergedWin = mergeGeometries(winParts, false);
    winParts.forEach((p) => p.dispose());
    if (rotY) mergedWin.rotateY(rotY);
    mergedWin.translate(x, y, z);
    parts.push(mergedWin);
  };

  addLouveredWindow(w * 0.23, 1.48, d * 0.5 + 0.01, 1.05, 1.05, 0);

  // 6) Ventana superior en arco + jardinera con plantitas verdes (detalle icónico de image_2.png)
  const upperWinY = isSteepCottage ? wallH + 0.42 : wallH - 1.15;
  const uwR = 0.46;
  const uwRectH = 0.92;
  const uwShape = new THREE.Shape();
  uwShape.moveTo(-uwR, 0);
  uwShape.lineTo(uwR, 0);
  uwShape.lineTo(uwR, uwRectH);
  uwShape.absarc(0, uwRectH, uwR, 0, Math.PI, false);
  uwShape.closePath();

  const uwFrameGeo = new THREE.ExtrudeGeometry(uwShape, { depth: 0.12, bevelEnabled: false, curveSegments: 14 });
  uwFrameGeo.translate(0, upperWinY, d * 0.5 - 0.01);
  parts.push(colorizeGeometry(uwFrameGeo, beamCol));
  uwFrameGeo.dispose();

  const uwGlassGeo = new THREE.ExtrudeGeometry(uwShape, { depth: 0.14, bevelEnabled: false, curveSegments: 14 });
  uwGlassGeo.scale(0.84, 0.90, 1.0);
  uwGlassGeo.translate(0, upperWinY + 0.05, d * 0.5 - 0.01);
  parts.push(colorizeGeometry(uwGlassGeo, glassCol));
  uwGlassGeo.dispose();
  // Parteluz central
  parts.push(makeBox(0.07, uwRectH + uwR * 0.9, 0.16, 0, upperWinY + (uwRectH + uwR * 0.9) * 0.5, d * 0.5 + 0.06, beamCol));

  // Jardinera estilo Summer Afternoon: repisa + 3 ménsulas triangulares huecas + 2 cajones + hojas botánicas curvas
  const shelfY = upperWinY - 0.28;
  const shelfW = 2.18;
  const shelfD = 0.44;
  const shelfZ = d * 0.5 + shelfD * 0.5;
  parts.push(makeBox(shelfW, 0.055, shelfD, 0, shelfY, shelfZ, woodCol));

  // 3 ménsulas triangulares huecas (marco en triángulo rectángulo)
  const makeHollowBracket = (bx) => {
    const bh = 0.30;
    const bd = 0.34;
    const t = 0.04;
    const bzWall = d * 0.5 + 0.02;
    const topY = shelfY - 0.03;
    const diagLen = Math.hypot(bh, bd);
    const diagAng = Math.atan2(bh, bd);
    return [
      // Brazo superior horizontal
      makeBox(t, t, bd, bx, topY - t * 0.5, bzWall + bd * 0.5, bracketCol),
      // Brazo vertical pegado al muro
      makeBox(t, bh, t, bx, topY - bh * 0.5, bzWall + t * 0.5, bracketCol),
      // Tirante diagonal
      makeBox(t, t, diagLen, bx, topY - bh * 0.5, bzWall + bd * 0.5, bracketCol, -diagAng, 0, 0),
    ];
  };
  for (const bx of [-0.76, 0.0, 0.76]) {
    parts.push(...makeHollowBracket(bx));
  }

  // Dos cajones de madera lado a lado sobre la repisa
  const planterH = 0.28;
  const planterW = 0.96;
  const planterD = 0.34;
  const planterY = shelfY + 0.025 + planterH * 0.5;
  const planterZ = d * 0.5 + 0.21;
  parts.push(makeBox(planterW, planterH, planterD, -0.50, planterY, planterZ, woodCol));
  parts.push(makeBox(planterW, planterH, planterD, 0.50, planterY, planterZ, 0xa27e5c));

  // Generador de hoja botánica esculpida (forma de llama curva con pliegue en V y punta afilada)
  const makeSculptedLeaf = (len, maxW, curl, x, y, z, rotY, leanZ, col) => {
    const rings = [
      { t: 0.0,  w: maxW * 0.32, z: 0.0,            fold: 0.015 },
      { t: 0.28, w: maxW * 0.95, z: curl * 0.12,    fold: 0.032 },
      { t: 0.58, w: maxW * 0.88, z: curl * 0.42,    fold: 0.028 },
      { t: 0.82, w: maxW * 0.42, z: curl * 0.78,    fold: 0.016 },
      { t: 1.0,  w: 0.002,       z: curl * 1.08,    fold: 0.0 },
    ];
    const verts = [];
    const idx = [];
    // 3 vértices por anillo: borde izq, nervio central (hundido/plegado), borde der
    for (const r of rings) {
      const py = r.t * len;
      const swayX = Math.sin(r.t * Math.PI) * leanZ * 0.16;
      verts.push(
        -r.w * 0.5 + swayX, py, r.z,
        swayX,              py, r.z - r.fold,
        r.w * 0.5 + swayX,  py, r.z
      );
    }
    for (let s = 0; s < rings.length - 1; s++) {
      const r0 = s * 3;
      const r1 = (s + 1) * 3;
      // Lado izquierdo y derecho (doble cara para verse desde cualquier ángulo)
      idx.push(
        r0, r0 + 1, r1,   r0 + 1, r1 + 1, r1,
        r0 + 1, r0 + 2, r1 + 1,  r0 + 2, r1 + 2, r1 + 1,
        r0, r1, r0 + 1,   r0 + 1, r1, r1 + 1,
        r0 + 1, r1 + 1, r0 + 2,  r0 + 2, r1 + 1, r1 + 2
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.rotateZ(leanZ * 0.35);
    geo.rotateY(rotY);
    geo.translate(x, y, z);
    const out = colorizeGeometry(geo, col);
    geo.dispose();
    return out;
  };

  // Hojas esculpidas brotando orgánicamente de ambos cajones
  const leafTopY = planterY + planterH * 0.42;
  const leafSpecs = [
    [-0.82, 0.38, 0.22, 0.16, -0.35, -0.65, plantCol],
    [-0.64, 0.42, 0.24, 0.14,  0.22, -0.25, 0x185c48],
    [-0.44, 0.36, 0.21, 0.18, -0.18,  0.30, 0x267559],
    [-0.22, 0.39, 0.23, 0.15,  0.32, -0.15, plantCol],
    [ 0.16, 0.37, 0.22, 0.17, -0.24,  0.25, 0x185c48],
    [ 0.38, 0.41, 0.23, 0.14,  0.15, -0.30, 0x267559],
    [ 0.60, 0.38, 0.22, 0.18, -0.30,  0.35, plantCol],
    [ 0.80, 0.35, 0.20, 0.16,  0.28,  0.55, 0x185c48],
  ];
  for (const [lx, len, lw, curl, ry, lz, col] of leafSpecs) {
    parts.push(makeSculptedLeaf(len, lw, curl, lx, leafTopY, planterZ + (ry > 0 ? 0.04 : -0.03), ry, lz, col));
  }

  // 7) Ventanas laterales con marco y alféizar
  const addSideWindow = (x, y, z, rotY) => {
    const wf = makeBox(1.18, 1.06, 0.10, 0, 0, 0, trimCol);
    const wg = makeBox(1.00, 0.88, 0.12, 0, 0, 0.01, glassCol);
    const wm = makeBox(0.06, 0.90, 0.14, 0, 0, 0.02, trimCol);
    const ws = makeBox(1.28, 0.09, 0.20, 0, -0.55, 0.04, trimCol);
    const win = mergeGeometries([wf, wg, wm, ws], false);
    wf.dispose(); wg.dispose(); wm.dispose(); ws.dispose();
    win.rotateY(rotY);
    win.translate(x, y, z);
    parts.push(win);
  };

  addSideWindow(w * 0.5 + 0.01, 1.52, 0.25, Math.PI * 0.5);
  addSideWindow(-w * 0.5 - 0.01, 1.52, -0.25, -Math.PI * 0.5);
  addSideWindow(0, 1.52, -d * 0.5 - 0.01, Math.PI);

  // 8) Chimenea encastrada en el techo
  const chimX = w * 0.25;
  const chimBaseY = wallH + roofH * 0.48;
  parts.push(makeBox(0.54, 1.55, 0.54, chimX, chimBaseY + 0.65, -d * 0.18, 0xd8cec0));
  parts.push(makeBox(0.66, 0.14, 0.66, chimX, chimBaseY + 1.46, -d * 0.18, 0xb8ad9e));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Cobertizo rústico de madera estilo Summer Afternoon (fiel a image_2.png):
 * - Lámina fina de techo de zinc sinusoidal real con pendiente pronunciada
 * - Tablas verticales individuales en las 4 paredes en tono madera miel cálida
 * - Puerta metálica gris-celeste rehundida con marco beige y manilla horizontal
 */
export function buildWoodenShedGeometry(seed = 202) {
  const rand = mulberry32(seed);
  const parts = [];

  const woodPalette = [0xc4a478, 0xbd9d71, 0xc9aa7e, 0xb8976b];
  const frameCol = 0xd6cab6;
  const doorCol = 0xa7b7c2;
  const handleCol = 0xe8dfd0;
  const zincCol = 0x7a92ab;

  const w = 3.15;
  const d = 2.65;
  const hFront = 2.65;
  const hBack = 1.42;

  const heightAtZ = (z) => {
    const t = (z + d * 0.5) / d; // 0 atrás (-d/2) -> 1 frente (+d/2)
    return hBack + (hFront - hBack) * t;
  };

  // 1) Núcleo interior sellado (evita ver huecos a través de las juntas entre tablas)
  const coreShape = new THREE.Shape();
  coreShape.moveTo(-d * 0.5 + 0.04, 0);
  coreShape.lineTo(d * 0.5 - 0.04, 0);
  coreShape.lineTo(d * 0.5 - 0.04, hFront - 0.04);
  coreShape.lineTo(-d * 0.5 + 0.04, hBack - 0.04);
  coreShape.closePath();

  const coreGeo = new THREE.ExtrudeGeometry(coreShape, { depth: w - 0.08, bevelEnabled: false });
  coreGeo.rotateY(-Math.PI * 0.5);
  coreGeo.translate((w - 0.08) * 0.5, 0, 0);
  parts.push(colorizeGeometry(coreGeo, 0x7c6347));
  coreGeo.dispose();

  // 2) Tablas verticales individuales en la pared FRONTAL (+Z) dejando vano de la puerta
  const doorX = -0.42;
  const doorW = 1.08;
  const doorH = 1.86;
  const doorLeft = doorX - doorW * 0.5 - 0.08;
  const doorRight = doorX + doorW * 0.5 + 0.08;

  const frontPlanks = 12;
  const plankW = w / frontPlanks;
  for (let i = 0; i < frontPlanks; i++) {
    const px = -w * 0.5 + (i + 0.5) * plankW;
    const col = woodPalette[Math.floor(rand() * woodPalette.length)];
    const zJitter = (rand() - 0.5) * 0.018;
    const pw = plankW - 0.018;

    if (px > doorLeft && px < doorRight) {
      // Tabla corta sobre el dintel de la puerta
      const topY = doorH + 0.12;
      const segH = hFront - topY;
      if (segH > 0.05) {
        parts.push(makeBox(pw, segH, 0.07, px, topY + segH * 0.5, d * 0.5 - 0.01 + zJitter, col));
      }
    } else {
      parts.push(makeBox(pw, hFront, 0.07, px, hFront * 0.5, d * 0.5 - 0.01 + zJitter, col));
    }
  }

  // 3) Tablas verticales en la pared TRASERA (-Z)
  for (let i = 0; i < frontPlanks; i++) {
    const px = -w * 0.5 + (i + 0.5) * plankW;
    const col = woodPalette[Math.floor(rand() * woodPalette.length)];
    const zJitter = (rand() - 0.5) * 0.016;
    parts.push(makeBox(plankW - 0.018, hBack, 0.07, px, hBack * 0.5, -d * 0.5 + 0.01 + zJitter, col));
  }

  // 4) Tablas verticales en AMBOS LATERALES (-X y +X) siguiendo la pendiente del techo
  const sidePlanks = 10;
  const sidePlankD = d / sidePlanks;
  for (const side of [-1, 1]) {
    const wx = side * (w * 0.5 - 0.01);
    for (let i = 0; i < sidePlanks; i++) {
      const pz = -d * 0.5 + (i + 0.5) * sidePlankD;
      const ph = heightAtZ(pz);
      const col = woodPalette[Math.floor(rand() * woodPalette.length)];
      const xJitter = (rand() - 0.5) * 0.016;
      parts.push(makeBox(0.07, ph, sidePlankD - 0.018, wx + xJitter, ph * 0.5, pz, col));
    }
  }

  // 5) Puerta metálica gris-celeste rehundida + marco beige + manilla horizontal
  const frameZ = d * 0.5 + 0.02;
  const frameThick = 0.09;
  const frameDepth = 0.11;
  // Jambas laterales y dintel superior del marco
  parts.push(makeBox(frameThick, doorH + frameThick, frameDepth, doorX - doorW * 0.5 - frameThick * 0.5, (doorH + frameThick) * 0.5, frameZ, frameCol));
  parts.push(makeBox(frameThick, doorH + frameThick, frameDepth, doorX + doorW * 0.5 + frameThick * 0.5, (doorH + frameThick) * 0.5, frameZ, frameCol));
  parts.push(makeBox(doorW + frameThick * 2, frameThick, frameDepth, doorX, doorH + frameThick * 0.5, frameZ, frameCol));

  // Hoja de la puerta rehundida dentro del marco (recibe sombra del dintel y jambas)
  const doorZ = d * 0.5 - 0.03;
  parts.push(makeBox(doorW + 0.02, doorH + 0.02, 0.06, doorX, doorH * 0.5, doorZ, doorCol));

  // Manilla horizontal clara sobresaliendo al frente para proyectar su pequeña sombra
  parts.push(makeBox(0.06, 0.07, 0.06, doorX - doorW * 0.34, 0.94, doorZ + 0.05, handleCol));
  parts.push(makeBox(0.18, 0.045, 0.04, doorX - doorW * 0.34 + 0.06, 0.94, doorZ + 0.08, handleCol));

  // 6) Techo de zinc acanalado FINO Y SINUSOIDAL REAL (ExtrudeGeometry de onda continua)
  const dz = d;
  const dy = hFront - hBack;
  const baseLen = Math.hypot(dz, dy);
  const uz = dz / baseLen;
  const uy = dy / baseLen;
  const ny = uz;
  const nz = -uy;

  const overhangFront = 0.44;
  const overhangBack = 0.48;
  const startZ = -d * 0.5 - uz * overhangBack;
  const startY = hBack - uy * overhangBack;
  const endZ = d * 0.5 + uz * overhangFront;
  const endY = hFront + uy * overhangFront;
  const slopeLen = Math.hypot(endZ - startZ, endY - startY);

  const roofW = w + 0.72;
  const waveCount = 12;
  const waveAmp = 0.052;
  const sheetThick = 0.036;
  const samples = waveCount * 6;

  // Perfil de lámina fina ondulada en el plano X-Y
  const waveShape = new THREE.Shape();
  for (let s = 0; s <= samples; s++) {
    const t = s / samples;
    const x = -roofW * 0.5 + t * roofW;
    const y = Math.sin(t * waveCount * Math.PI * 2) * waveAmp + sheetThick * 0.5;
    if (s === 0) waveShape.moveTo(x, y);
    else waveShape.lineTo(x, y);
  }
  for (let s = samples; s >= 0; s--) {
    const t = s / samples;
    const x = -roofW * 0.5 + t * roofW;
    const y = Math.sin(t * waveCount * Math.PI * 2) * waveAmp - sheetThick * 0.5;
    waveShape.lineTo(x, y);
  }
  waveShape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(waveShape, { depth: slopeLen, bevelEnabled: false });
  roofGeo.translate(0, 0, -slopeLen * 0.5);

  const rotX = -Math.atan2(dy, dz);
  roofGeo.rotateX(rotX);

  // Encastrar el valle inferior de la onda justo apoyado sobre la pared (cero rendijas)
  const midZ = (startZ + endZ) * 0.5 + nz * 0.04;
  const midY = (startY + endY) * 0.5 + ny * 0.04;
  roofGeo.translate(0, midY, midZ);
  parts.push(colorizeGeometry(roofGeo, zincCol));
  roofGeo.dispose();

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
