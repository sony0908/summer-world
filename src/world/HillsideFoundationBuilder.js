import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';
import { mulberry32 } from '../core/noise.js';

const STONE_MAIN = 0x8e8980;
const STONE_LIGHT = 0xa39d92;
const STONE_DARK = 0x736e66;
const STONE_CAP = 0xb4ada0;
const WOOD_DECK = 0xa97a50;
const WOOD_PLANK_ALT = 0x9b6e46;
const WOOD_BEAM = 0x6f4a2e;
const WOOD_POST = 0x5c3c24;
const WOOD_RAIL = 0x835a38;

function makeBox(w, h, d, x, y, z, hex) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return colorizeGeometry(g, hex);
}

/**
 * Muestrea la huella rotada de una casa sobre el terreno (9 puntos) para cumplir
 * la REGLA DE ORO: floorY = maxY + clearance (las paredes NUNCA se entierran).
 */
export function sampleFootprintHeights(cx, cz, width, depth, angle, getHeight, clearance = 0.14) {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  const offsets = [
    [0, 0],
    [-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd],
    [0, -hd], [0, hd], [-hw, 0], [hw, 0],
  ];

  let minY = Infinity;
  let maxY = -Infinity;
  const cornerH = {};

  for (let i = 0; i < offsets.length; i++) {
    const [lx, lz] = offsets[i];
    const wx = cx + lx * c + lz * s;
    const wz = cz - lx * s + lz * c;
    const h = getHeight(wx, wz);
    if (h < minY) minY = h;
    if (h > maxY) maxY = h;
    if (i === 5) cornerH.back = h;
    if (i === 6) cornerH.front = h;
    if (i === 7) cornerH.left = h;
    if (i === 8) cornerH.right = h;
  }

  // Altura del terreno justo frente a la puerta (+Z local, 1.8m fuera de la fachada)
  const frontDist = hd + 1.8;
  const doorGroundY = getHeight(cx + frontDist * s, cz + frontDist * c);

  const floorY = maxY + clearance;
  const slopeDrop = Math.max(0, maxY - minY);
  const foundationDepth = Math.max(0.85, (floorY - minY) + 1.15);

  return {
    floorY,
    minY,
    maxY,
    slopeDrop,
    foundationDepth,
    doorGroundY,
    sideHeights: cornerH,
  };
}

/**
 * Construye una base niveladora de piedra mampostería + balcón/pasadizo de madera
 * con pilares, barandas y escalera automática hacia el terreno.
 * Se devuelve en coordenadas LOCALES de la casa (y = 0 es el nivel del piso de la casa,
 * la cimentación baja hacia -Y).
 */
export function buildHillsideFoundationGeometry({
  width,
  depth,
  foundationDepth,
  slopeDrop,
  doorDrop = 0.35,
  sideHeights = null,
  floorY = 0,
  seed = 101,
}) {
  const rand = mulberry32(seed);
  const parts = [];

  const baseW = width + 0.32;
  const baseD = depth + 0.32;
  const h = Math.max(0.75, foundationDepth);

  // 1) Bloque principal hermético de piedra niveladora (baja de y=0 hasta y=-h)
  parts.push(makeBox(baseW, h, baseD, 0, -h * 0.5, 0, STONE_MAIN));

  // Cornisa superior de piedra pulida bordeando la casa (evita cualquier grieta con los muros)
  parts.push(makeBox(baseW + 0.16, 0.16, baseD + 0.16, 0, -0.06, 0, STONE_CAP));

  // 2) Sillares de piedra en relieve en las 4 caras visibles (estilo Ghibli limpio, sin ruido sucio)
  const visibleH = Math.min(h - 0.15, Math.max(0.55, slopeDrop + 0.95));
  const rows = Math.max(1, Math.min(6, Math.floor(visibleH / 0.42)));
  const rowH = visibleH / rows;

  for (let r = 0; r < rows; r++) {
    const cy = -0.18 - (r + 0.5) * rowH;
    const stagger = (r % 2) * 0.42;

    // Caras frontal (+Z) y trasera (-Z)
    const countX = Math.max(2, Math.floor(baseW / 0.95));
    const blockW = baseW / countX;
    for (let i = 0; i < countX; i++) {
      const bx = -baseW * 0.5 + (i + 0.5) * blockW + (i === 0 ? 0 : stagger * 0.15);
      if (Math.abs(bx) + blockW * 0.42 > baseW * 0.52) continue;
      const col = rand() > 0.55 ? STONE_LIGHT : (rand() > 0.5 ? STONE_DARK : STONE_MAIN);
      const colB = rand() > 0.55 ? STONE_LIGHT : STONE_DARK;
      parts.push(makeBox(blockW * 0.88, rowH * 0.82, 0.08, bx, cy, baseD * 0.5 + 0.02, col));
      parts.push(makeBox(blockW * 0.88, rowH * 0.82, 0.08, bx, cy, -baseD * 0.5 - 0.02, colB));
    }

    // Caras laterales (-X y +X)
    const countZ = Math.max(2, Math.floor(baseD / 0.95));
    const blockD = baseD / countZ;
    for (let i = 0; i < countZ; i++) {
      const bz = -baseD * 0.5 + (i + 0.5) * blockD;
      const col = rand() > 0.5 ? STONE_LIGHT : STONE_DARK;
      const colB = rand() > 0.5 ? STONE_DARK : STONE_LIGHT;
      parts.push(makeBox(0.08, rowH * 0.82, blockD * 0.88, -baseW * 0.5 - 0.02, cy, bz, col));
      parts.push(makeBox(0.08, rowH * 0.82, blockD * 0.88, baseW * 0.5 + 0.02, cy, bz, colB));
    }
  }

  // 3) Sistema de balcón / pasadizo de madera cuando el terreno tiene pendiente (>= 0.25m)
  const hasDeck = slopeDrop >= 0.24 || doorDrop >= 0.36;
  const deckW = 1.45;
  const deckY = -0.05;
  const deckZ = baseD * 0.5 + deckW * 0.5;

  if (hasDeck) {
    // Elegir si el pasadizo también envuelve el costado más bajo (izquierdo o derecho)
    const leftDrop = sideHeights ? (floorY - sideHeights.left) : 0;
    const rightDrop = sideHeights ? (floorY - sideHeights.right) : 0;
    const wrapLeft = leftDrop > 0.42;
    const wrapRight = rightDrop > 0.42;

    const frontSpanW = baseW + (wrapLeft ? deckW : 0.16) + (wrapRight ? deckW : 0.16);
    const frontOffsetX = ((wrapRight ? deckW : 0.16) - (wrapLeft ? deckW : 0.16)) * 0.5;

    // Tablones de madera del pasadizo frontal
    const plankCount = 5;
    const plankD = deckW / plankCount;
    for (let p = 0; p < plankCount; p++) {
      const pz = baseD * 0.5 + (p + 0.5) * plankD;
      const col = p % 2 === 0 ? WOOD_DECK : WOOD_PLANK_ALT;
      parts.push(makeBox(frontSpanW, 0.10, plankD * 0.90, frontOffsetX, deckY, pz, col));
    }
    // Vigas portantes bajo el pasadizo frontal
    parts.push(makeBox(frontSpanW, 0.18, 0.16, frontOffsetX, deckY - 0.14, baseD * 0.5 + deckW - 0.16, WOOD_BEAM));
    parts.push(makeBox(frontSpanW, 0.18, 0.16, frontOffsetX, deckY - 0.14, baseD * 0.5 + 0.18, WOOD_BEAM));

    // Pilares de madera bajando hasta enterrarse en la pendiente
    const postH = h + 0.15;
    const postCount = Math.max(3, Math.round(frontSpanW / 2.2) + 1);
    const outerZ = baseD * 0.5 + deckW - 0.14;
    for (let i = 0; i < postCount; i++) {
      const px = frontOffsetX - frontSpanW * 0.5 + 0.16 + (i / (postCount - 1)) * (frontSpanW - 0.32);
      parts.push(makeBox(0.18, postH, 0.18, px, deckY - 0.14 - postH * 0.5, outerZ, WOOD_POST));

      // Travesaño diagonal de refuerzo hacia la base de piedra
      const braceH = Math.min(1.1, postH * 0.45);
      const brace = new THREE.BoxGeometry(0.11, 0.11, deckW * 0.88);
      brace.rotateX(0.45);
      brace.translate(px, deckY - 0.25 - braceH * 0.35, baseD * 0.5 + deckW * 0.45);
      parts.push(colorizeGeometry(brace, WOOD_BEAM));
    }

    // Baranda frontal con abertura central de 1.55m para la escalera
    const railH = 0.88;
    const gapHalf = 0.78;
    const leftRailStart = frontOffsetX - frontSpanW * 0.5 + 0.12;
    const leftRailEnd = -gapHalf;
    if (leftRailEnd - leftRailStart > 0.45) {
      const len = leftRailEnd - leftRailStart;
      const cx = (leftRailStart + leftRailEnd) * 0.5;
      parts.push(makeBox(len, 0.09, 0.10, cx, deckY + railH, outerZ, WOOD_RAIL));
      parts.push(makeBox(len, 0.06, 0.07, cx, deckY + railH * 0.52, outerZ, WOOD_RAIL));
      parts.push(makeBox(0.11, railH, 0.11, leftRailStart, deckY + railH * 0.5, outerZ, WOOD_POST));
      parts.push(makeBox(0.11, railH, 0.11, leftRailEnd, deckY + railH * 0.5, outerZ, WOOD_POST));
    }
    const rightRailStart = gapHalf;
    const rightRailEnd = frontOffsetX + frontSpanW * 0.5 - 0.12;
    if (rightRailEnd - rightRailStart > 0.45) {
      const len = rightRailEnd - rightRailStart;
      const cx = (rightRailStart + rightRailEnd) * 0.5;
      parts.push(makeBox(len, 0.09, 0.10, cx, deckY + railH, outerZ, WOOD_RAIL));
      parts.push(makeBox(len, 0.06, 0.07, cx, deckY + railH * 0.52, outerZ, WOOD_RAIL));
      parts.push(makeBox(0.11, railH, 0.11, rightRailStart, deckY + railH * 0.5, outerZ, WOOD_POST));
      parts.push(makeBox(0.11, railH, 0.11, rightRailEnd, deckY + railH * 0.5, outerZ, WOOD_POST));
    }

    // Pasadizo envolvente en costado izquierdo o derecho si la bajada es fuerte
    const addSideDeck = (sideSign) => {
      const sx = sideSign * (baseW * 0.5 + deckW * 0.5);
      const outerX = sideSign * (baseW * 0.5 + deckW - 0.14);
      const sideLen = baseD;
      for (let p = 0; p < 4; p++) {
        const px = sideSign * (baseW * 0.5 + (p + 0.5) * (deckW / 4));
        parts.push(makeBox((deckW / 4) * 0.90, 0.10, sideLen, px, deckY, 0, p % 2 === 0 ? WOOD_DECK : WOOD_PLANK_ALT));
      }
      parts.push(makeBox(0.16, 0.18, sideLen, outerX, deckY - 0.14, 0, WOOD_BEAM));
      const sidePosts = Math.max(2, Math.round(sideLen / 2.4) + 1);
      for (let i = 0; i < sidePosts; i++) {
        const pz = -sideLen * 0.5 + 0.18 + (i / (sidePosts - 1)) * (sideLen - 0.36);
        parts.push(makeBox(0.18, postH, 0.18, outerX, deckY - 0.14 - postH * 0.5, pz, WOOD_POST));
        parts.push(makeBox(0.11, railH, 0.11, outerX, deckY + railH * 0.5, pz, WOOD_POST));
      }
      parts.push(makeBox(0.10, 0.09, sideLen + deckW, outerX, deckY + railH, deckW * 0.5, WOOD_RAIL));
      parts.push(makeBox(0.07, 0.06, sideLen + deckW, outerX, deckY + railH * 0.52, deckW * 0.5, WOOD_RAIL));
      // Baranda trasera del pasadizo lateral
      parts.push(makeBox(deckW, 0.09, 0.10, sx, deckY + railH, -sideLen * 0.5 + 0.12, WOOD_RAIL));
      parts.push(makeBox(deckW, 0.06, 0.07, sx, deckY + railH * 0.52, -sideLen * 0.5 + 0.12, WOOD_RAIL));
    };

    if (wrapLeft) addSideDeck(-1);
    if (wrapRight) addSideDeck(1);

    // 4) Escalera de madera bajando desde la abertura frontal hasta el suelo
    const stairDrop = Math.max(0.28, Math.min(3.8, doorDrop + 0.25));
    const stepCount = Math.max(2, Math.min(14, Math.ceil(stairDrop / 0.24)));
    const stepH = stairDrop / stepCount;
    const stepD = 0.32;
    const stairW = 1.44;
    const startZ = baseD * 0.5 + deckW;

    for (let s = 0; s < stepCount; s++) {
      const sy = deckY - (s + 0.5) * stepH;
      const sz = startZ + (s + 0.5) * stepD;
      parts.push(makeBox(stairW, 0.09, stepD * 0.96, 0, sy, sz, s % 2 === 0 ? WOOD_DECK : WOOD_PLANK_ALT));
      // Soporte lateral de cada peldaño hasta abajo
      parts.push(makeBox(0.12, stepH + 0.14, stepD, -stairW * 0.45, sy - stepH * 0.45, sz, WOOD_BEAM));
      parts.push(makeBox(0.12, stepH + 0.14, stepD, stairW * 0.45, sy - stepH * 0.45, sz, WOOD_BEAM));
    }

    // Pasamanos inclinados de la escalera
    const totalRun = stepCount * stepD;
    const railLen = Math.hypot(totalRun, stairDrop);
    const railAngle = Math.atan2(stairDrop, totalRun);
    for (const side of [-1, 1]) {
      const rx = side * (stairW * 0.48);
      const handrail = new THREE.BoxGeometry(0.08, 0.08, railLen);
      handrail.rotateX(railAngle);
      handrail.translate(rx, deckY + 0.78 - stairDrop * 0.5, startZ + totalRun * 0.5);
      parts.push(colorizeGeometry(handrail, WOOD_RAIL));
      // Poste al pie de la escalera
      parts.push(makeBox(0.12, 0.95, 0.12, rx, deckY - stairDrop + 0.35, startZ + totalRun, WOOD_POST));
    }
  } else {
    // En terreno casi plano: pequeño escalón de piedra limpia frente a la puerta
    parts.push(makeBox(1.5, 0.18, 0.55, 0, -0.09, baseD * 0.5 + 0.28, STONE_CAP));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return merged;
}

/**
 * Pasadizo / pasarela de madera independiente con pilares profundos y barandas
 * para conectar casas o miradores en laderas dentro del Estudio 3D.
 */
export function buildWoodenWalkwayGeometry(length = 6.0, width = 1.65, pillarDepth = 3.2) {
  const parts = [];
  const plankCount = Math.max(6, Math.round(length / 0.32));
  const plankL = length / plankCount;

  for (let i = 0; i < plankCount; i++) {
    const px = -length * 0.5 + (i + 0.5) * plankL;
    parts.push(makeBox(plankL * 0.90, 0.10, width, px, 0, 0, i % 2 === 0 ? WOOD_DECK : WOOD_PLANK_ALT));
  }

  // Vigas longitudinales inferiores
  parts.push(makeBox(length, 0.18, 0.15, 0, -0.14, -width * 0.40, WOOD_BEAM));
  parts.push(makeBox(length, 0.18, 0.15, 0, -0.14, width * 0.40, WOOD_BEAM));

  // Pilares de apoyo profundos + barandas a ambos lados
  const railH = 0.88;
  const postPairs = Math.max(3, Math.round(length / 2.2) + 1);
  for (let i = 0; i < postPairs; i++) {
    const px = -length * 0.5 + 0.16 + (i / (postPairs - 1)) * (length - 0.32);
    for (const side of [-1, 1]) {
      const pz = side * (width * 0.44);
      parts.push(makeBox(0.16, pillarDepth, 0.16, px, -0.14 - pillarDepth * 0.5, pz, WOOD_POST));
      parts.push(makeBox(0.10, railH, 0.10, px, railH * 0.5, pz, WOOD_POST));
    }
    // Travesaño entre pilares
    parts.push(makeBox(0.12, 0.14, width * 0.86, px, -0.85, 0, WOOD_BEAM));
  }

  for (const side of [-1, 1]) {
    const pz = side * (width * 0.44);
    parts.push(makeBox(length, 0.09, 0.09, 0, railH, pz, WOOD_RAIL));
    parts.push(makeBox(length, 0.06, 0.06, 0, railH * 0.52, pz, WOOD_RAIL));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return merged;
}
