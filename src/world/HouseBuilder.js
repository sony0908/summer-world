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
function makeSealedRoofSlope(x0, y0, x1, y1, depthZ, thick, overhang, color, woodMarginCol = 0x7b583e) {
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

  const startX = x0 - ux * 0.08;
  const startY = y0 - uy * 0.08;
  const endX = x1 + ux * overhang;
  const endY = y1 + uy * overhang;
  const totalLen = Math.hypot(endX - startX, endY - startY);

  const midX = (startX + endX) * 0.5;
  const midY = (startY + endY) * 0.5;
  const angleZ = Math.atan2(dy, dx);

  const slopeParts = [];
  const woodH = Math.max(0.08, thick * 0.55);

  // 1) Margen inferior continuo de madera debajo del techo (penetra 5cm en el muro para cero rendijas)
  const woodShift = woodH * 0.5 - 0.05;
  slopeParts.push(makeBox(
    totalLen - 0.04,
    woodH,
    depthZ - 0.04,
    midX + nx * woodShift,
    midY + ny * woodShift,
    0,
    woodMarginCol,
    0,
    0,
    angleZ
  ));

  // 2) Plancha superior acanalada sinusoidal delgada (como el cobertizo) apoyada sobre la madera
  const waveCount = Math.max(8, Math.round(depthZ * 4.0));
  const amp = 0.024;
  const sheetThick = 0.036;
  const steps = waveCount * 4;
  const shape = new THREE.Shape();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = -depthZ * 0.5 + t * depthZ;
    const sy = Math.sin(t * waveCount * Math.PI * 2) * amp;
    if (i === 0) shape.moveTo(sx, sy + sheetThick);
    else shape.lineTo(sx, sy + sheetThick);
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const sx = -depthZ * 0.5 + t * depthZ;
    const sy = Math.sin(t * waveCount * Math.PI * 2) * amp;
    shape.lineTo(sx, sy);
  }
  shape.closePath();

  const sheet = new THREE.ExtrudeGeometry(shape, { depth: totalLen + 0.04, bevelEnabled: false });
  sheet.translate(0, 0, -(totalLen + 0.04) * 0.5);
  sheet.rotateY(Math.PI * 0.5);
  sheet.rotateZ(angleZ);
  const sheetShift = woodH - 0.02;
  sheet.translate(midX + nx * sheetShift, midY + ny * sheetShift, 0);
  slopeParts.push(colorizeGeometry(sheet, color));
  sheet.dispose();

  const merged = mergeGeometries(slopeParts, false);
  slopeParts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Casa costera detallada estilo Summer Afternoon:
 * - Volumen pentagonal único + faldones acanalados con margen de madera debajo (cero rendijas)
 * - Vigas de madera (timber framing), puerta en arco, tapaventanas de madera con lamas,
 *   ventana superior en arco, jardinera con plantitas, porche y chimenea.
 */
export function buildCoastalHouseGeometry(seed = 101) {
  const rand = mulberry32(seed);
  const parts = [];

  const wallPalettes = [0xece2ca, 0xe7d6c7, 0xede3c9, 0xe2d8cc];
  const roofPalettes = [0x677a91, 0xd16c55, 0xc36c75, 0x778d9f];
  const shutterPalettes = [0x956c4c, 0x8b6244, 0xa37855, 0x805a3e];

  const wallCol = wallPalettes[Math.floor(rand() * wallPalettes.length)];
  const roofCol = roofPalettes[Math.floor(rand() * roofPalettes.length)];
  const shutterCol = shutterPalettes[Math.floor(rand() * shutterPalettes.length)];
  const beamCol = 0x9b8066;
  const woodCol = 0xa98562;
  const trimCol = 0xf4eee0;
  const glassCol = 0xbde1ff;
  const blindCol = 0xdfd3bc;
  const frameSageCol = 0x9cb9ae;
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

  // 5) Ventana con tapaventana de madera con lamas horizontales
  const addLouveredWindow = (x, y, z, ww, wh, rotY = 0) => {
    const winParts = [];
    const slatDark = new THREE.Color(shutterCol).multiplyScalar(0.72).getHex();
    winParts.push(makeBox(ww + 0.14, wh + 0.14, 0.10, 0, 0, 0, shutterCol));
    const slatCount = 8;
    for (let s = 0; s < slatCount; s++) {
      const sy = -wh * 0.42 + (s / (slatCount - 1)) * (wh * 0.84);
      winParts.push(makeBox(ww * 0.90, 0.052, 0.13, 0, sy, 0.02, slatDark, 0.26, 0, 0));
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

  // 7) Ventanas laterales con marco rehundido, cristal azul cielo y persianas enrollables
  const addSideWindow = (x, y, z, rotY) => {
    addFramedWindow(parts, x, y, z, 1.32, 0.96, rotY, glassCol, frameSageCol, blindCol, rand);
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

// =========================================================================
// HELPERS COMPARTIDOS PARA ARQUETIPOS DE ALDEA (TODOS HERMÉTICOS)
// =========================================================================
function addPentagonBody(parts, w, wallH, roofH, d, wallCol, baseCol = 0xc9beae) {
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, 0);
  shape.lineTo(w * 0.5, 0);
  shape.lineTo(w * 0.5, wallH);
  shape.lineTo(0, wallH + roofH);
  shape.lineTo(-w * 0.5, wallH);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -d * 0.5);
  parts.push(colorizeGeometry(geo, wallCol));
  geo.dispose();

  parts.push(makeBox(w + 0.14, 0.24, d + 0.14, 0, 0.08, 0, baseCol));
}

/**
 * Ventana estilo Summer Afternoon (fiel a la referencia):
 * - Marco sobresaliente de 4 lados + parteluz central (proyecta sombra sobre el cristal)
 * - Cristal azul cielo luminoso rehundido
 * - Persianas enrollables bajadas a distinta altura en cada hoja
 */
function addFramedWindow(
  parts,
  x,
  y,
  z,
  ww,
  wh,
  rotY = 0,
  glassCol = 0xbde1ff,
  frameCol = 0x9cb9ae,
  blindCol = 0x86a69e,
  rand = null
) {
  const winParts = [];
  const ft = 0.075; // Grosor del marco
  const fd = 0.14;  // Profundidad del marco sobresaliendo del muro
  const innerW = ww;
  const innerH = wh;

  // 4 lados del marco exterior sobresaliendo hacia +Z
  winParts.push(makeBox(innerW + ft * 2, ft, fd, 0, innerH * 0.5 + ft * 0.5, fd * 0.5 - 0.02, frameCol));
  winParts.push(makeBox(innerW + ft * 2, ft, fd, 0, -innerH * 0.5 - ft * 0.5, fd * 0.5 - 0.02, frameCol));
  winParts.push(makeBox(ft, innerH, fd, -innerW * 0.5 - ft * 0.5, 0, fd * 0.5 - 0.02, frameCol));
  winParts.push(makeBox(ft, innerH, fd,  innerW * 0.5 + ft * 0.5, 0, fd * 0.5 - 0.02, frameCol));

  // Cristal luminoso azul cielo rehundido en el fondo del marco
  winParts.push(makeBox(innerW + 0.02, innerH + 0.02, 0.04, 0, 0, 0.01, glassCol));

  // Parteluz central y persianas enrollables si la ventana es suficientemente ancha
  const split = innerW >= 0.85;
  const r1 = rand ? rand() : 0.35;
  const r2 = rand ? rand() : 0.65;

  // Helper para persiana con lamas horizontales en relieve (textura real de persiana)
  const addSlattedBlind = (bx, topY, bw, dropH) => {
    const grooveCol = new THREE.Color(blindCol).multiplyScalar(0.76).getHex();
    const slatPitch = 0.055;
    const slatCount = Math.max(3, Math.round(dropH / slatPitch));
    const actualPitch = dropH / slatCount;

    // Fondo ligeramente más oscuro entre lamas para marcar las líneas horizontales
    winParts.push(makeBox(bw, dropH, 0.024, bx, topY - dropH * 0.5, 0.036, grooveCol));

    // Lamas horizontales individuales levemente inclinadas que atrapan la luz y sombra
    for (let s = 0; s < slatCount; s++) {
      const sy = topY - (s + 0.5) * actualPitch;
      winParts.push(makeBox(bw - 0.006, actualPitch * 0.68, 0.028, bx, sy, 0.054, blindCol, 0.24, 0, 0));
    }

    // Remate inferior (varilla de peso de la persiana)
    winParts.push(makeBox(bw + 0.01, 0.028, 0.042, bx, topY - dropH, 0.058, grooveCol));
  };

  if (split) {
    winParts.push(makeBox(ft * 0.72, innerH, fd * 0.92, 0, 0, fd * 0.46 - 0.02, frameCol));

    const paneW = innerW * 0.5 - ft * 0.32;
    const dropL = innerH * (0.22 + r1 * 0.26);
    const dropR = innerH * (0.26 + r2 * 0.28);

    // Persiana hoja izquierda con lamas horizontales
    addSlattedBlind(-innerW * 0.25 - ft * 0.16, innerH * 0.5, paneW, dropL);
    // Persiana hoja derecha a distinta altura con lamas horizontales
    addSlattedBlind(innerW * 0.25 + ft * 0.16, innerH * 0.5, paneW, dropR);
  } else {
    const drop = innerH * (0.24 + r1 * 0.24);
    addSlattedBlind(0, innerH * 0.5, innerW, drop);
  }

  const win = mergeGeometries(winParts, false);
  winParts.forEach((p) => p.dispose());
  if (rotY) win.rotateY(rotY);
  win.translate(x, y, z);
  parts.push(win);
}

function addSimpleDoor(parts, x, z, rotY = 0, doorCol = 0x7c5d46, trimCol = 0xf0e7d6) {
  const df = makeBox(1.06, 1.88, 0.08, 0, 0.94, 0, trimCol);
  const dp = makeBox(0.90, 1.78, 0.10, 0, 0.89, 0.01, doorCol);
  const dh = makeBox(0.06, 0.14, 0.08, -0.30, 0.92, 0.06, 0xe8dfd0);
  const door = mergeGeometries([df, dp, dh], false);
  df.dispose(); dp.dispose(); dh.dispose();
  if (rotY) door.rotateY(rotY);
  door.translate(x, 0.10, z);
  parts.push(door);
}

function addAwningPorch(parts, x, yTop, zCenter, width, depth, roofCol, postCol = 0x8f7256, rotY = 0) {
  const groupParts = [];
  const slope = 0.22;
  groupParts.push(makeBox(width, 0.11, depth, 0, yTop, 0, roofCol, slope, 0, 0));
  const postH = yTop - 0.14;
  groupParts.push(makeBox(0.11, postH, 0.11, -width * 0.43, postH * 0.5, depth * 0.38, postCol));
  groupParts.push(makeBox(0.11, postH, 0.11,  width * 0.43, postH * 0.5, depth * 0.38, postCol));
  const merged = mergeGeometries(groupParts, false);
  groupParts.forEach((p) => p.dispose());
  if (rotY) merged.rotateY(rotY);
  merged.translate(x, 0, zCenter);
  parts.push(merged);
}

function pickVillageColors(rand) {
  const walls = [0xefe4cf, 0xead8c6, 0xf2e7d3, 0xe5d9c8];
  const roofs = [0x5d748f, 0x677e96, 0xc86b58, 0x71859c];
  const frames = [0x9cb9ae, 0xa2bdb0, 0x95b2a8, 0xb2c2b6];
  return {
    wall: walls[Math.floor(rand() * walls.length)],
    roof: roofs[Math.floor(rand() * roofs.length)],
    glass: 0xbde1ff,
    trim: frames[Math.floor(rand() * frames.length)],
  };
}

/**
 * 2) Casa alta de 2 pisos con buhardillas/lucarnas en el techo y porche lateral
 */
export function buildDormerHouseGeometry(seed = 301) {
  const rand = mulberry32(seed);
  const c = pickVillageColors(rand);
  const parts = [];

  const w = 4.6;
  const d = 5.4;
  const wallH = 4.5;
  const roofH = 1.85;

  addPentagonBody(parts, w, wallH, roofH, d, c.wall);

  const roofDepth = d + 0.65;
  parts.push(makeSealedRoofSlope(0, wallH + roofH, -w * 0.5, wallH, roofDepth, 0.20, 0.45, c.roof));
  parts.push(makeSealedRoofSlope(0, wallH + roofH,  w * 0.5, wallH, roofDepth, 0.20, 0.45, c.roof));
  parts.push(makeBox(0.24, 0.20, roofDepth + 0.04, 0, wallH + roofH + 0.05, 0, c.roof));

  for (const dz of [-1.2, 1.2]) {
    parts.push(makeBox(0.85, 0.85, 0.95, w * 0.24, wallH + roofH * 0.48, dz, c.wall));
    parts.push(makeBox(0.98, 0.11, 1.08, w * 0.27, wallH + roofH * 0.48 + 0.45, dz, c.roof, 0, 0, -0.18));
    parts.push(makeBox(0.10, 0.52, 0.58, w * 0.24 + 0.42, wallH + roofH * 0.48 - 0.04, dz, c.glass));
  }

  parts.push(makeBox(0.46, 1.35, 0.46, -w * 0.24, wallH + roofH * 0.72, -1.4, 0xd8cec0));

  addAwningPorch(parts, 0, 2.25, d * 0.5 + 0.68, w * 0.72, 1.45, c.roof);
  addSimpleDoor(parts, -0.5, d * 0.5 + 0.02, 0);
  addFramedWindow(parts, 1.15, 1.45, d * 0.5 + 0.02, 0.92, 0.90, 0, c.glass, c.trim);
  addFramedWindow(parts, -1.0, 3.45, d * 0.5 + 0.02, 0.95, 0.95, 0, c.glass, c.trim);
  addFramedWindow(parts,  1.0, 3.45, d * 0.5 + 0.02, 0.95, 0.95, 0, c.glass, c.trim);

  addFramedWindow(parts, w * 0.5 + 0.02, 1.45, -1.1, 1.0, 0.92, Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, w * 0.5 + 0.02, 1.45,  1.2, 1.0, 0.92, Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, w * 0.5 + 0.02, 3.45,  0.0, 1.0, 0.92, Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, -w * 0.5 - 0.02, 3.45, 0.8, 0.95, 0.90, -Math.PI * 0.5, c.glass, c.trim);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 3) Casita baja de 1 piso con porche delantero inclinado
 */
export function buildLowPorchHouseGeometry(seed = 302) {
  const rand = mulberry32(seed);
  const c = pickVillageColors(rand);
  const parts = [];

  const w = 4.2;
  const d = 3.8;
  const wallH = 2.65;
  const roofH = 1.55;

  addPentagonBody(parts, w, wallH, roofH, d, c.wall);

  const roofDepth = d + 0.58;
  parts.push(makeSealedRoofSlope(0, wallH + roofH, -w * 0.5, wallH, roofDepth, 0.18, 0.42, c.roof));
  parts.push(makeSealedRoofSlope(0, wallH + roofH,  w * 0.5, wallH, roofDepth, 0.18, 0.42, c.roof));
  parts.push(makeBox(0.22, 0.18, roofDepth + 0.04, 0, wallH + roofH + 0.05, 0, c.roof));

  addAwningPorch(parts, -0.35, 2.25, d * 0.5 + 0.72, 2.85, 1.50, c.roof);
  addSimpleDoor(parts, -0.55, d * 0.5 + 0.02, 0);
  addFramedWindow(parts, 1.15, 1.38, d * 0.5 + 0.02, 0.92, 0.86, 0, c.glass, c.trim);
  addFramedWindow(parts, w * 0.5 + 0.02, 1.38, 0, 0.96, 0.86, Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, -w * 0.5 - 0.02, 1.38, 0, 0.96, 0.86, -Math.PI * 0.5, c.glass, c.trim);
  parts.push(makeBox(0.42, 1.05, 0.42, 0.95, wallH + roofH * 0.65, -0.9, 0xd8cec0));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 4) Casa en L / Doble volumen (cuerpo principal de 2 pisos + anexo lateral de 1 piso y cajas)
 */
export function buildLShapedHouseGeometry(seed = 303) {
  const rand = mulberry32(seed);
  const c = pickVillageColors(rand);
  const parts = [];

  const w1 = 4.6, d1 = 4.4, h1 = 4.4, r1 = 1.65;
  const mainParts = [];
  addPentagonBody(mainParts, w1, h1, r1, d1, c.wall);
  mainParts.push(makeSealedRoofSlope(0, h1 + r1, -w1 * 0.5, h1, d1 + 0.62, 0.20, 0.44, c.roof));
  mainParts.push(makeSealedRoofSlope(0, h1 + r1,  w1 * 0.5, h1, d1 + 0.62, 0.20, 0.44, c.roof));
  mainParts.push(makeBox(0.24, 0.20, d1 + 0.66, 0, h1 + r1 + 0.05, 0, c.roof));
  mainParts.push(makeBox(0.48, 1.4, 0.48, w1 * 0.26, h1 + r1 * 0.72, -0.8, 0xd8cec0));
  addSimpleDoor(mainParts, -0.85, d1 * 0.5 + 0.02, 0);
  addFramedWindow(mainParts,  0.95, 1.48, d1 * 0.5 + 0.02, 0.96, 0.92, 0, c.glass, c.trim);
  addFramedWindow(mainParts, -0.95, 3.40, d1 * 0.5 + 0.02, 0.96, 0.92, 0, c.glass, c.trim);
  addFramedWindow(mainParts,  0.95, 3.40, d1 * 0.5 + 0.02, 0.96, 0.92, 0, c.glass, c.trim);
  addFramedWindow(mainParts, -w1 * 0.5 - 0.02, 3.40, 0, 1.0, 0.92, -Math.PI * 0.5, c.glass, c.trim);

  const mainMerged = mergeGeometries(mainParts, false);
  mainParts.forEach((p) => p.dispose());
  mainMerged.translate(-1.35, 0, 0);
  parts.push(mainMerged);

  const w2 = 3.2, d2 = 3.4, h2 = 2.45, r2 = 1.15;
  const annexParts = [];
  addPentagonBody(annexParts, w2, h2, r2, d2, c.wall);
  annexParts.push(makeSealedRoofSlope(0, h2 + r2, -w2 * 0.5, h2, d2 + 0.48, 0.16, 0.34, c.roof));
  annexParts.push(makeSealedRoofSlope(0, h2 + r2,  w2 * 0.5, h2, d2 + 0.48, 0.16, 0.34, c.roof));
  annexParts.push(makeBox(0.20, 0.16, d2 + 0.52, 0, h2 + r2 + 0.04, 0, c.roof));
  addSimpleDoor(annexParts, 0.35, d2 * 0.5 + 0.02, 0);
  addFramedWindow(annexParts, w2 * 0.5 + 0.02, 1.32, 0, 0.88, 0.82, Math.PI * 0.5, c.glass, c.trim);
  annexParts.push(makeBox(1.45, 0.10, 0.85, 0.35, 2.22, d2 * 0.5 + 0.42, c.roof, 0.22, 0, 0));

  const annexMerged = mergeGeometries(annexParts, false);
  annexParts.forEach((p) => p.dispose());
  annexMerged.translate(2.35, 0, 0.45);
  parts.push(annexMerged);

  parts.push(makeBox(0.62, 0.58, 0.62, 0.38, 0.29, 2.65, 0xb8936a, 0, 0.15, 0));
  parts.push(makeBox(0.48, 0.46, 0.48, 0.96, 0.23, 2.55, 0xc7a379, 0, -0.22, 0));
  parts.push(makeBox(0.42, 0.40, 0.42, 0.42, 0.78, 2.62, 0xaa855e, 0, 0.35, 0));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 5) Torre / Casa mirador de 3 pisos con techo plano y parapeto
 */
export function buildFlatTowerHouseGeometry(seed = 304) {
  const rand = mulberry32(seed);
  const c = pickVillageColors(rand);
  const parts = [];

  const w = 3.4;
  const d = 3.4;
  const h = 6.8;

  parts.push(makeBox(w + 0.16, 0.28, d + 0.16, 0, 0.10, 0, 0xc9beae));
  parts.push(makeBox(w, h, d, 0, h * 0.5, 0, c.wall));

  const pH = 0.42;
  const pT = 0.24;
  parts.push(makeBox(w - 0.1, 0.18, d - 0.1, 0, h + 0.04, 0, c.roof));
  parts.push(makeBox(w + 0.14, pH, pT, 0, h + pH * 0.5, d * 0.5 - pT * 0.5 + 0.05, c.wall));
  parts.push(makeBox(w + 0.14, pH, pT, 0, h + pH * 0.5, -d * 0.5 + pT * 0.5 - 0.05, c.wall));
  parts.push(makeBox(pT, pH, d + 0.14, w * 0.5 - pT * 0.5 + 0.05, h + pH * 0.5, 0, c.wall));
  parts.push(makeBox(pT, pH, d + 0.14, -w * 0.5 + pT * 0.5 - 0.05, h + pH * 0.5, 0, c.wall));
  parts.push(makeBox(w + 0.22, 0.08, d + 0.22, 0, h + pH + 0.03, 0, c.roof));

  addSimpleDoor(parts, 0, d * 0.5 + 0.02, 0);
  addFramedWindow(parts, 0, 3.6, d * 0.5 + 0.02, 0.88, 1.08, 0, c.glass, c.trim);
  addFramedWindow(parts, 0, 5.5, d * 0.5 + 0.02, 0.82, 0.92, 0, c.glass, c.trim);
  addFramedWindow(parts, w * 0.5 + 0.02, 5.1, 0, 0.88, 1.05, Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, -w * 0.5 - 0.02, 3.8, 0, 0.82, 0.95, -Math.PI * 0.5, c.glass, c.trim);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 6) Casa estrecha de 2 pisos con chimenea exterior alta pegada al muro
 */
export function buildNarrowChimneyHouseGeometry(seed = 305) {
  const rand = mulberry32(seed);
  const c = pickVillageColors(rand);
  const parts = [];

  const w = 3.5;
  const d = 4.6;
  const wallH = 4.2;
  const roofH = 1.65;

  addPentagonBody(parts, w, wallH, roofH, d, c.wall);

  const roofDepth = d + 0.58;
  parts.push(makeSealedRoofSlope(0, wallH + roofH, -w * 0.5, wallH, roofDepth, 0.18, 0.40, c.roof));
  parts.push(makeSealedRoofSlope(0, wallH + roofH,  w * 0.5, wallH, roofDepth, 0.18, 0.40, c.roof));
  parts.push(makeBox(0.22, 0.18, roofDepth + 0.04, 0, wallH + roofH + 0.05, 0, c.roof));

  const chimH = wallH + roofH + 0.65;
  parts.push(makeBox(0.55, 2.2, 0.92, w * 0.5 + 0.22, 1.1, 0.35, 0xd4c7b4));
  parts.push(makeBox(0.42, chimH - 2.0, 0.58, w * 0.5 + 0.18, 2.0 + (chimH - 2.0) * 0.5, 0.35, 0xddd1bf));
  parts.push(makeBox(0.54, 0.14, 0.70, w * 0.5 + 0.18, chimH + 0.05, 0.35, c.roof));

  addSimpleDoor(parts, -0.55, d * 0.5 + 0.02, 0);
  addFramedWindow(parts, 0.68, 3.15, d * 0.5 + 0.02, 0.90, 0.95, 0, c.glass, c.trim);
  addFramedWindow(parts, 0, wallH + roofH * 0.48, d * 0.5 + 0.02, 0.58, 0.58, 0, c.glass, c.trim);
  addFramedWindow(parts, -w * 0.5 - 0.02, 1.48, -0.6, 0.92, 0.90, -Math.PI * 0.5, c.glass, c.trim);
  addFramedWindow(parts, -w * 0.5 - 0.02, 3.25,  0.8, 0.92, 0.90, -Math.PI * 0.5, c.glass, c.trim);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
