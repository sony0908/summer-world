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

  // Jardinera de madera con ménsulas y plantitas verdes
  const boxY = upperWinY - 0.14;
  const boxW = 2.05;
  parts.push(makeBox(boxW, 0.30, 0.38, 0, boxY, d * 0.5 + 0.19, woodCol));
  parts.push(makeBox(boxW + 0.06, 0.06, 0.42, 0, boxY + 0.15, d * 0.5 + 0.19, beamCol));
  for (const bx of [-0.72, 0.0, 0.72]) {
    parts.push(makeBox(0.08, 0.28, 0.24, bx, boxY - 0.22, d * 0.5 + 0.12, bracketCol));
  }
  // Hojitas verdes brotando de la jardinera
  for (let p = 0; p < 7; p++) {
    const px = -boxW * 0.38 + (p / 6) * (boxW * 0.76);
    parts.push(makeBox(0.14, 0.28, 0.06, px, boxY + 0.26, d * 0.5 + 0.18, plantCol, 0.15, (p % 2 ? 0.4 : -0.4), (p % 3 - 1) * 0.35));
    parts.push(makeBox(0.12, 0.22, 0.06, px + 0.06, boxY + 0.24, d * 0.5 + 0.24, 0x2b7d5b, -0.2, 0.5, 0.25));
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
 * Cobertizo rústico de madera con techo inclinado de zinc acanalado y puerta metálica gris
 * (orientación del techo 100% corregida y hermética, fiel a image_2.png).
 */
export function buildWoodenShedGeometry() {
  const parts = [];
  const woodMain = 0x9b7a58;
  const woodPlank = 0x826345;
  const zincMain = 0x5d7288;
  const zincHighlight = 0x7790a8;
  const doorCol = 0xa9b8c2;
  const frameCol = 0xc9d2d8;

  const w = 3.2;
  const d = 2.6;
  const hFront = 2.45; // Más alto al frente (+Z) o atrás según la pendiente natural
  const hBack = 1.95;

  // 1) Cuerpo trapezoidal construido directamente en el plano Z-Y para cero confusión de ejes
  // ExtrudeGeometry extruye en +Z a partir de un Shape en X-Y -> usamos X como profundidad Z y luego rotamos -90° en Y
  // Con rotateY(-PI/2): local x -> +z, local z -> -x
  const shape = new THREE.Shape();
  shape.moveTo(-d * 0.5, 0);
  shape.lineTo(d * 0.5, 0);
  shape.lineTo(d * 0.5, hFront);
  shape.lineTo(-d * 0.5, hBack);
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  bodyGeo.rotateY(-Math.PI * 0.5);
  bodyGeo.translate(w * 0.5, 0, 0);
  parts.push(colorizeGeometry(bodyGeo, woodMain));
  bodyGeo.dispose();

  // 2) Puerta metálica clara encastrada en el frente (+Z) con marco
  parts.push(makeBox(1.22, 1.88, 0.08, -0.32, 0.94, d * 0.5 + 0.01, frameCol));
  parts.push(makeBox(1.06, 1.78, 0.10, -0.32, 0.89, d * 0.5 + 0.02, doorCol));

  // 3) Tablas verticales de madera en el frente y laterales
  for (let i = -4; i <= 4; i++) {
    const px = i * 0.36;
    if (px > -0.96 && px < 0.32) continue; // Dejar espacio de la puerta
    parts.push(makeBox(0.05, hFront - 0.08, 0.05, px, (hFront - 0.08) * 0.5, d * 0.5 + 0.015, woodPlank));
  }

  // 4) Techo de zinc acanalado sellado exactamente sobre la arista (-d/2, hBack) -> (+d/2, hFront)
  const dz = d;
  const dy = hFront - hBack;
  const baseLen = Math.hypot(dz, dy);
  const uz = dz / baseLen;
  const uy = dy / baseLen;

  // Normal hacia arriba del techo
  const ny = uz;
  const nz = -uy;

  const overhang = 0.42;
  const startZ = -d * 0.5 - uz * overhang;
  const startY = hBack - uy * overhang;
  const endZ = d * 0.5 + uz * overhang;
  const endY = hFront + uy * overhang;
  const slopeLen = Math.hypot(endZ - startZ, endY - startY);

  const thick = 0.14;
  // Centro desplazado (thick*0.5 - 0.04) sobre la normal -> encastra 4cm dentro del cuerpo (cero rendija)
  const midZ = (startZ + endZ) * 0.5 + nz * (thick * 0.5 - 0.04);
  const midY = (startY + endY) * 0.5 + ny * (thick * 0.5 - 0.04);

  // Rotación en X: un vector +Z rotado por rotX tiene y' = -z*sin(rotX), z' = z*cos(rotX)
  // Queremos y'/z' = +dy/dz -> rotX = -atan2(dy, dz)
  const rotX = -Math.atan2(dy, dz);
  const roofW = w + 0.65;

  parts.push(makeBox(roofW, thick, slopeLen, 0, midY, midZ, zincMain, rotX, 0, 0));

  // Nervaduras / ondas del zinc acanalado perfectamente alineadas
  const ribCount = 13;
  for (let r = 0; r < ribCount; r++) {
    const rx = -roofW * 0.46 + (r / (ribCount - 1)) * (roofW * 0.92);
    const ribY = midY + ny * 0.07;
    const ribZ = midZ + nz * 0.07;
    parts.push(makeBox(0.11, 0.07, slopeLen, rx, ribY, ribZ, r % 2 === 0 ? zincHighlight : zincMain, rotX, 0, 0));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
