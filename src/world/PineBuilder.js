import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Hoja/rama estilizada de pino con pliegue central en V y punta afilada
 * (mismo lenguaje geométrico que las palmeras estilizadas, adaptado a ramas de conífera).
 */
function makePineBoughBlade(len, width, arch, droop, crease, color) {
  const x1 = len * 0.34;
  const x2 = len * 0.68;
  const y1 = arch * 0.68;
  const y2 = arch * 0.48 - droop * 0.35;
  const yTip = arch * 0.10 - droop;

  const w0 = width * 0.22;
  const w1 = width * 0.52;
  const w2 = width * 0.36;

  const verts = [
    // Base (0, 1, 2)
    0, 0, -w0,
    0, crease * 0.45, 0,
    0, 0, w0,
    // Sección media ancha (3, 4, 5)
    x1, y1 - crease * 0.5, -w1,
    x1, y1 + crease, 0,
    x1, y1 - crease * 0.5, w1,
    // Sección superior ahusada (6, 7, 8)
    x2, y2 - crease * 0.35, -w2,
    x2, y2 + crease * 0.7, 0,
    x2, y2 - crease * 0.35, w2,
    // Punta afilada (9)
    len, yTip, 0,
  ];

  const idx = [
    // Cara superior
    0, 3, 1,  1, 3, 4,
    1, 4, 2,  2, 4, 5,
    3, 6, 4,  4, 6, 7,
    4, 7, 5,  5, 7, 8,
    6, 9, 7,  7, 9, 8,
    // Cara inferior
    0, 1, 3,  1, 4, 3,
    1, 2, 4,  2, 5, 4,
    3, 4, 6,  4, 7, 6,
    4, 5, 7,  5, 8, 7,
    6, 7, 9,  7, 8, 9,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const out = colorizeGeometry(geo, color);
  geo.dispose();
  return out;
}

/**
 * Construye un pino cónico frondoso con el mismo estilo de hojas puntiagudas estilizadas
 * que las palmeras, distribuidas en 11 niveles cónicos escalonados con tonos verde bosque oscuro.
 */
export function buildConicalPineGeometry(seed = 404) {
  const rand = mulberry32(seed);
  const parts = [];

  const totalHeight = 6.8 + rand() * 1.1;
  const trunkH = totalHeight * 0.95;
  const trunkBaseR = 0.23 + rand() * 0.04;
  const leanX = (rand() - 0.5) * 0.16;
  const leanZ = (rand() - 0.5) * 0.16;

  const trunkColor = 0x6f533f;
  // Paleta verde pino/abeto oscuro legible en espacio lineal (más oscura que robles y palmeras, sin verse negra)
  const pineUpper = [0x3e824c, 0x357442, 0x2d683b];
  const pineMid = [0x2a6239, 0x235632, 0x1f4d2d];
  const pineDeep = [0x1b4428, 0x173a23];

  // -----------------------------------------------------------------------
  // 1) TRONCO ORGÁNICO AHUSADO CON RAÍCES ACAMPANADAS
  // -----------------------------------------------------------------------
  const tSegs = 8;
  const tRings = 8;
  const tPos = [];
  const tIdx = [];
  const rootPhase = rand() * Math.PI * 2;

  for (let r = 0; r <= tRings; r++) {
    const rt = r / tRings;
    const y = -0.18 + rt * (trunkH + 0.18);
    const cx = leanX * rt * rt;
    const cz = leanZ * rt * rt;
    const flare = 1.0 + 0.42 * Math.pow(1.0 - rt, 3.0);
    const radBase = trunkBaseR * (1.0 - rt * 0.84) * flare;

    for (let s = 0; s < tSegs; s++) {
      const ang = (s / tSegs) * Math.PI * 2;
      const rootLobe = 1.0 + 0.14 * Math.pow(1.0 - rt, 2.5) * Math.sin(ang * 4.0 + rootPhase);
      const rad = radBase * rootLobe;
      tPos.push(cx + Math.cos(ang) * rad, y, cz + Math.sin(ang) * rad);
    }
  }

  for (let r = 0; r < tRings; r++) {
    for (let s = 0; s < tSegs; s++) {
      const sn = (s + 1) % tSegs;
      const a = r * tSegs + s;
      const b = r * tSegs + sn;
      const c = (r + 1) * tSegs + s;
      const d = (r + 1) * tSegs + sn;
      tIdx.push(a, c, b, b, c, d);
    }
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setIndex(tIdx);
  trunkGeo.computeVertexNormals();
  parts.push(colorizeGeometry(trunkGeo, trunkColor));
  trunkGeo.dispose();

  // -----------------------------------------------------------------------
  // 2) 15 NIVELES CÓNICOS DENSOS DE HOJAS PUNTIAGUDAS SUPERPUESTAS (SIN HUECOS)
  // -----------------------------------------------------------------------
  const tierCount = 15;
  const startY = totalHeight * 0.21;
  const endY = totalHeight * 0.94;

  for (let t = 0; t < tierCount; t++) {
    const frac = t / (tierCount - 1); // 0 base ancha -> 1 punta del pino
    const tierY = startY + frac * (endY - startY);
    const rtTrunk = Math.min(1, tierY / trunkH);
    const cx = leanX * rtTrunk * rtTrunk;
    const cz = leanZ * rtTrunk * rtTrunk;

    // Perfil cónico lleno y natural
    const coneFactor = Math.pow(1.0 - frac, 0.82);
    const bladeCount = Math.max(9, Math.round(18 - frac * 9));
    const phase = rand() * Math.PI * 2;

    // Anillo principal de hojas/ramas del nivel
    for (let i = 0; i < bladeCount; i++) {
      const yaw = phase + (i / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.30;
      const len = (0.46 + coneFactor * 1.72) * (0.85 + rand() * 0.28);
      const width = (0.26 + coneFactor * 0.36) * (0.88 + rand() * 0.24);

      // Abajo salen ligeramente inclinadas hacia abajo; arriba se cierran hacia la punta
      const pitchBase = -0.24 + frac * 0.84;
      const pitch = pitchBase + (rand() - 0.5) * 0.28;
      const arch = 0.08 + coneFactor * 0.14;
      const droop = (0.24 * coneFactor + 0.05) * (0.8 + rand() * 0.4);
      const crease = 0.06 + coneFactor * 0.035;

      const pal = frac > 0.55
        ? (rand() < 0.72 ? pineUpper : pineMid)
        : (frac > 0.22 ? (rand() < 0.52 ? pineUpper : pineMid) : (rand() < 0.62 ? pineMid : pineDeep));
      const color = pal[Math.floor(rand() * pal.length)];

      const blade = makePineBoughBlade(len, width, arch, droop, crease, color);
      blade.rotateX((rand() - 0.5) * 0.46);
      blade.rotateZ(pitch);
      blade.rotateY(yaw);

      blade.translate(
        cx,
        tierY + (rand() - 0.5) * 0.16,
        cz,
      );
      parts.push(blade);
    }

    // Sub-anillo intermedio denso para rellenar todo el volumen interior (incluyendo parte alta)
    const innerCount = Math.max(6, Math.round(bladeCount * 0.65));
    const innerPhase = phase + Math.PI / bladeCount;
    for (let i = 0; i < innerCount; i++) {
      const yaw = innerPhase + (i / innerCount) * Math.PI * 2 + (rand() - 0.5) * 0.34;
      const len = (0.36 + coneFactor * 1.32) * (0.85 + rand() * 0.26);
      const width = (0.24 + coneFactor * 0.32) * (0.86 + rand() * 0.26);
      const pitch = -0.05 + frac * 0.78 + (rand() - 0.5) * 0.26;
      const pal = frac > 0.5 ? pineMid : pineDeep;
      const color = pal[Math.floor(rand() * pal.length)];

      const blade = makePineBoughBlade(len, width, 0.08, 0.16 * coneFactor, 0.055, color);
      blade.rotateX((rand() - 0.5) * 0.42);
      blade.rotateZ(pitch);
      blade.rotateY(yaw);
      blade.translate(cx, tierY - 0.10 + (rand() - 0.5) * 0.12, cz);
      parts.push(blade);
    }
  }

  // -----------------------------------------------------------------------
  // 3) PENACHO CÓNICO COMPACTO EN LA CÚSPIDE (SIN FLOTAR)
  // -----------------------------------------------------------------------
  const tipX = leanX;
  const tipZ = leanZ;
  const tipY = totalHeight * 0.91;
  const crownCount = 8;
  for (let i = 0; i < crownCount; i++) {
    const yaw = (i / crownCount) * Math.PI * 2 + rand() * 0.4;
    const len = 0.56 + rand() * 0.28;
    const width = 0.22 + rand() * 0.08;
    const pitch = 0.92 + rand() * 0.40;
    const color = pineUpper[Math.floor(rand() * pineUpper.length)];

    const blade = makePineBoughBlade(len, width, 0.05, 0.03, 0.045, color);
    blade.rotateX((rand() - 0.5) * 0.3);
    blade.rotateZ(pitch);
    blade.rotateY(yaw);
    blade.translate(tipX, tipY, tipZ);
    parts.push(blade);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
