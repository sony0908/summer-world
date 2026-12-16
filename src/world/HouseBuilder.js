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
 * Casa costera procedural estilo Summer Afternoon (1 o 2 pisos, paredes pastel,
 * techo terracota/rosa a dos aguas, ventanas con marco, porche y chimenea).
 */
export function buildCoastalHouseGeometry(seed = 101) {
  const rand = mulberry32(seed);
  const parts = [];

  const wallPalettes = [0xe8dcc8, 0xe4cfc6, 0xeadfc4, 0xdcd3c8];
  const roofPalettes = [0xd96e55, 0xc76b74, 0xcf7858, 0x7b95ad];
  const wallCol = wallPalettes[Math.floor(rand() * wallPalettes.length)];
  const roofCol = roofPalettes[Math.floor(rand() * roofPalettes.length)];
  const trimCol = 0xf4eee0;
  const glassCol = 0x5c7785;
  const doorCol = 0x8f6750;

  const twoStory = rand() > 0.35;
  const w = 4.6 + rand() * 1.4;
  const d = 4.2 + rand() * 1.2;
  const h = twoStory ? 4.6 + rand() * 0.6 : 2.8 + rand() * 0.4;

  // Base / cimiento ligeramente hundido
  parts.push(makeBox(w + 0.25, 0.55, d + 0.25, 0, 0.12, 0, 0xc9beae));

  // Cuerpo principal
  parts.push(makeBox(w, h, d, 0, h * 0.5 + 0.25, 0, wallCol));

  // Techo a dos aguas con alero generoso
  const roofH = 1.45 + rand() * 0.45;
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-w * 0.5, 0);
  roofShape.lineTo(w * 0.5, 0);
  roofShape.lineTo(0, roofH);
  roofShape.closePath();

  const gableGeo = new THREE.ExtrudeGeometry(roofShape, { depth: d, bevelEnabled: false });
  gableGeo.translate(0, h + 0.25, -d * 0.5);
  parts.push(colorizeGeometry(gableGeo, wallCol));
  gableGeo.dispose();

  const slopeLen = Math.hypot(w * 0.5 + 0.45, roofH + 0.12);
  const slopeAng = Math.atan2(roofH, w * 0.5);
  const roofThick = 0.16;
  const roofLenZ = d + 0.7;
  const roofMidY = h + 0.25 + roofH * 0.5 + 0.08;

  parts.push(makeBox(slopeLen, roofThick, roofLenZ, -w * 0.25 - 0.12, roofMidY, 0, roofCol, 0, 0, slopeAng));
  parts.push(makeBox(slopeLen, roofThick, roofLenZ, w * 0.25 + 0.12, roofMidY, 0, roofCol, 0, 0, -slopeAng));
  // Cumbrera superior
  parts.push(makeBox(0.24, 0.22, roofLenZ + 0.05, 0, h + 0.25 + roofH + 0.10, 0, roofCol));

  // Chimenea
  const chimX = (rand() > 0.5 ? 1 : -1) * w * 0.24;
  parts.push(makeBox(0.52, 1.35, 0.52, chimX, h + roofH * 0.85, -d * 0.18, 0xd8cec0));
  parts.push(makeBox(0.64, 0.14, 0.64, chimX, h + roofH * 0.85 + 0.72, -d * 0.18, 0xb8ad9e));

  // Puerta principal y porche delantero
  const doorX = -w * 0.22;
  parts.push(makeBox(0.95, 1.85, 0.12, doorX, 1.25, d * 0.5 + 0.02, doorCol));
  parts.push(makeBox(1.12, 2.0, 0.08, doorX, 1.28, d * 0.5 - 0.01, trimCol));

  // Tejadillo de porche + columnas
  const porchW = w * 0.55;
  const porchD = 1.15;
  const porchX = doorX + 0.25;
  parts.push(makeBox(porchW, 0.12, porchD, porchX, 2.38, d * 0.5 + porchD * 0.45, roofCol, 0.14, 0, 0));
  parts.push(makeBox(0.14, 2.15, 0.14, porchX - porchW * 0.44, 1.25, d * 0.5 + porchD * 0.84, trimCol));
  parts.push(makeBox(0.14, 2.15, 0.14, porchX + porchW * 0.44, 1.25, d * 0.5 + porchD * 0.84, trimCol));

  // Ventanas planta baja
  const addWindow = (x, y, z, ww, wh, rotY = 0) => {
    const frame = makeBox(ww + 0.16, wh + 0.16, 0.10, 0, 0, 0, trimCol);
    const pane = makeBox(ww, wh, 0.12, 0, 0, 0.01, glassCol);
    const sill = makeBox(ww + 0.24, 0.09, 0.20, 0, -wh * 0.5 - 0.06, 0.04, trimCol);
    const win = mergeGeometries([frame, pane, sill], false);
    frame.dispose(); pane.dispose(); sill.dispose();
    if (rotY) win.rotateY(rotY);
    win.translate(x, y, z);
    parts.push(win);
  };

  addWindow(w * 0.24, 1.55, d * 0.5 + 0.02, 1.15, 0.95, 0);
  addWindow(-w * 0.22, 1.55, -d * 0.5 - 0.02, 1.05, 0.95, Math.PI);
  addWindow(w * 0.5 + 0.02, 1.55, 0, 1.15, 0.95, Math.PI * 0.5);
  addWindow(-w * 0.5 - 0.02, 1.55, 0.3, 1.0, 0.95, -Math.PI * 0.5);

  if (twoStory) {
    addWindow(-w * 0.22, 3.65, d * 0.5 + 0.02, 1.15, 0.95, 0);
    addWindow(w * 0.24, 3.65, d * 0.5 + 0.02, 1.15, 0.95, 0);
    addWindow(w * 0.5 + 0.02, 3.65, -0.35, 1.05, 0.95, Math.PI * 0.5);
    addWindow(-w * 0.5 - 0.02, 3.65, 0.25, 1.05, 0.95, -Math.PI * 0.5);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Cobertizo rústico de madera con techo inclinado de zinc acanalado celeste-gris
 * (exactamente como el cobertizo que aparece en la captura de Summer Afternoon).
 */
export function buildWoodenShedGeometry() {
  const parts = [];
  const woodMain = 0x9b7a58;
  const woodDark = 0x826345;
  const zincLight = 0x89a0b8;
  const zincAlt = 0x7a90a8;

  const w = 3.1;
  const d = 2.6;
  const hFront = 1.95;
  const hBack = 2.85;

  // Cuerpo de madera con techo inclinado (perfil trapezoidal extruido)
  const shape = new THREE.Shape();
  shape.moveTo(-d * 0.5, 0);
  shape.lineTo(d * 0.5, 0);
  shape.lineTo(d * 0.5, hFront);
  shape.lineTo(-d * 0.5, hBack);
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  bodyGeo.rotateY(Math.PI * 0.5);
  bodyGeo.translate(-w * 0.5, 0, 0);
  parts.push(colorizeGeometry(bodyGeo, woodMain));
  bodyGeo.dispose();

  // Listones verticales sutiles de madera en el frente
  for (let i = -3; i <= 3; i++) {
    parts.push(makeBox(0.05, hFront - 0.1, 0.04, i * 0.42, (hFront - 0.1) * 0.5, d * 0.5 + 0.01, woodDark));
  }

  // Techo de zinc acanalado inclinado con alero
  const slopeLen = Math.hypot(d + 0.65, hBack - hFront);
  const slopeAng = Math.atan2(hBack - hFront, d);
  const midY = (hFront + hBack) * 0.5 + 0.08;
  const roofW = w + 0.55;

  parts.push(makeBox(roofW, 0.09, slopeLen, 0, midY, 0.02, zincLight, slopeAng, 0, 0));

  // Ondas/nervaduras del zinc acanalado
  const ribCount = 11;
  for (let r = 0; r < ribCount; r++) {
    const rx = -roofW * 0.46 + (r / (ribCount - 1)) * roofW * 0.92;
    parts.push(makeBox(0.10, 0.06, slopeLen, rx, midY + 0.055, 0.02, r % 2 === 0 ? zincAlt : zincLight, slopeAng, 0, 0));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
