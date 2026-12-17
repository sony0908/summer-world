import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Especificación geométrica estricta del Kit Modular 3D (estilo Summer Afternoon / Ghibli).
 * Todas las piezas respetan exactamente esta grilla y sus márgenes de solapamiento (OVERLAP)
 * para garantizar 0 rendijas, 0 partes flotantes y uniones 100% herméticas.
 */
export const KIT_SPEC = {
  U: 2.0,          // Ancho/profundidad de 1 módulo horizontal (metros)
  H: 2.6,          // Altura de 1 piso (metros)
  T: 0.24,         // Espesor de muro (metros)
  OVERLAP: 0.04,   // Solapamiento estructural en uniones para eliminar grietas de luz
  EAVE: 0.36,      // Alero del techo hacia afuera
  EMBED: 0.14,     // Profundidad de encastre de anexos (porche, balcón, buhardilla, chimenea)
  FOUNDATION_DEPTH: 1.0, // Profundidad bajo y=0 para que nunca flote en colinas inclinadas
};

export const DEFAULT_KIT_PALETTE = {
  wall: 0xede4d0,      // Estuco crema cálido
  plinth: 0xaca393,    // Zócalo de piedra
  wood: 0x7b583e,      // Madera cálida de vigas y puertas
  woodDark: 0x583d2b,  // Madera oscura de detalle
  plank: 0x9b7556,     // Tablones de madera rústica (cobertizos/anexos)
  roof: 0xc86b4b,      // Teja terracota veraniega
  roofTrim: 0x6b4b35,  // Remate de alero
  zinc: 0x7d8c98,      // Zinc acanalado estilo cobertizo
  glass: 0xbde1ff,     // Cristal celeste luminoso
  frame: 0xf4efe4,     // Marco blanco cálido
  shutter: 0x956c4c,   // Postigos/tapaventanas color madera cálida
  blind: 0xe0d5bf,     // Cortina enrollable lino
  foliage: 0x2f6e49,   // Hojas de jardinera
  flower: 0xe68872,    // Flores cálidas
};

// -------------------------------------------------------------------------
// Helpers geométricos internos
// -------------------------------------------------------------------------
function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const out = colorizeGeometry(g, color);
  g.dispose();
  return out;
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Construye una ventana empotrada hermética (marco, cristal celeste, persiana enrollable
 * y parteluces) lista para incrustarse sobre la cara +Z de cualquier muro.
 */
function appendWindowAssembly(parts, cx, cy, zFace, w, h, pal, {
  blindDrop = 0.34,
  withShutters = false,
  withFlowerbox = false,
} = {}) {
  const frameT = 0.065;
  const frameD = 0.09;

  // Respaldo interior de cristal celeste (#BDE1FF) levemente hundido en el muro
  parts.push(box(w - frameT, h - frameT, 0.04, cx, cy, zFace + 0.01, pal.glass));

  // Persiana enrollable con lamas horizontales en relieve (textura real de persiana)
  if (blindDrop > 0.05) {
    const bw = w - frameT - 0.02;
    const bh = (h - frameT) * Math.min(0.72, blindDrop);
    const topY = cy + (h - frameT) * 0.5;
    const grooveCol = new THREE.Color(pal.blind).multiplyScalar(0.74).getHex();
    const slatPitch = 0.052;
    const slatCount = Math.max(4, Math.round(bh / slatPitch));
    const actualPitch = bh / slatCount;

    // Fondo sombreado entre lamas
    parts.push(box(bw, bh, 0.022, cx, topY - bh * 0.5, zFace + 0.026, grooveCol));
    // Lamas horizontales individuales levemente inclinadas
    for (let s = 0; s < slatCount; s++) {
      const sy = topY - (s + 0.5) * actualPitch;
      const slat = new THREE.BoxGeometry(bw - 0.008, actualPitch * 0.68, 0.026);
      slat.rotateX(0.24);
      slat.translate(cx, sy, zFace + 0.042);
      parts.push(colorizeGeometry(slat, pal.blind));
      slat.dispose();
    }
    // Varilla inferior de la persiana
    parts.push(box(bw + 0.01, 0.03, 0.04, cx, topY - bh, zFace + 0.046, pal.wood));
  }

  // Marco perimetral completo (solapa el estuco por los 4 lados -> cero rendijas)
  parts.push(box(w + 0.04, frameT, frameD, cx, cy + h * 0.5, zFace + 0.03, pal.frame));
  parts.push(box(w + 0.08, frameT * 1.15, frameD + 0.04, cx, cy - h * 0.5, zFace + 0.045, pal.frame));
  parts.push(box(frameT, h, frameD, cx - w * 0.5, cy, zFace + 0.03, pal.frame));
  parts.push(box(frameT, h, frameD, cx + w * 0.5, cy, zFace + 0.03, pal.frame));

  // Parteluces en cruz
  parts.push(box(0.036, h - frameT, 0.04, cx, cy, zFace + 0.042, pal.frame));
  parts.push(box(w - frameT, 0.036, 0.04, cx, cy - 0.02, zFace + 0.042, pal.frame));

  // Postigos/persianas verdes laterales con marco rehundido y 8 lamas horizontales inclinadas
  if (withShutters) {
    const sw = w * 0.46;
    const sh = h + 0.02;
    const shutterDark = new THREE.Color(pal.shutter).multiplyScalar(0.68).getHex();
    const slatCount = 8;

    for (const side of [-1, 1]) {
      const sx = cx + side * (w * 0.5 + sw * 0.5 + 0.035);
      // Fondo oscuro interior del postigo para marcar las líneas entre lamas
      parts.push(box(sw - 0.07, sh - 0.09, 0.032, sx, cy, zFace + 0.038, shutterDark));
      // Marco perimetral del postigo (4 listones)
      parts.push(box(sw, 0.055, 0.052, sx, cy + sh * 0.5 - 0.027, zFace + 0.048, pal.shutter));
      parts.push(box(sw, 0.055, 0.052, sx, cy - sh * 0.5 + 0.027, zFace + 0.048, pal.shutter));
      parts.push(box(0.05, sh, 0.052, sx - sw * 0.5 + 0.025, cy, zFace + 0.048, pal.shutter));
      parts.push(box(0.05, sh, 0.052, sx + sw * 0.5 - 0.025, cy, zFace + 0.048, pal.shutter));
      // 8 lamas horizontales inclinadas en relieve
      for (let l = 0; l < slatCount; l++) {
        const ly = cy - sh * 0.40 + (l / (slatCount - 1)) * (sh * 0.80);
        const slat = new THREE.BoxGeometry(sw - 0.09, 0.052, 0.038);
        slat.rotateX(0.28);
        slat.translate(sx, ly, zFace + 0.058);
        parts.push(colorizeGeometry(slat, pal.shutter));
        slat.dispose();
      }
    }
  }

  // Jardinera bajo la ventana con follaje esculpido y ménsulas
  if (withFlowerbox) {
    const boxY = cy - h * 0.5 - 0.14;
    const bw = w + 0.14;
    parts.push(box(bw, 0.20, 0.22, cx, boxY, zFace + 0.11, pal.wood));
    // Dos ménsulas de soporte bajo la jardinera
    for (const side of [-1, 1]) {
      parts.push(box(0.07, 0.16, 0.16, cx + side * (bw * 0.34), boxY - 0.15, zFace + 0.08, pal.woodDark));
    }
    // 5 racimos de follaje + flores sobre la jardinera
    for (let f = 0; f < 5; f++) {
      const fx = cx - bw * 0.36 + (f / 4) * (bw * 0.72);
      const leaf = new THREE.IcosahedronGeometry(0.11 + (f % 2) * 0.025, 0);
      leaf.scale(1.15, 0.85, 0.95);
      leaf.translate(fx, boxY + 0.15, zFace + 0.12 + ((f % 2) - 0.5) * 0.04);
      parts.push(colorizeGeometry(leaf, pal.foliage));
      leaf.dispose();
      if (f % 2 === 1) {
        const fl = new THREE.IcosahedronGeometry(0.055, 0);
        fl.translate(fx, boxY + 0.23, zFace + 0.15);
        parts.push(colorizeGeometry(fl, pal.flower));
        fl.dispose();
      }
    }
  }
}

// =========================================================================
// 1. PIEZAS MODULARES DE MUROS Y PILARES
// =========================================================================

/**
 * Muro sólido estándar (ancho U + OVERLAP, alto H + OVERLAP, cara exterior +Z).
 */
export function buildWallSolid(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  // Cuerpo principal de estuco con solapamiento lateral y vertical
  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  // Viga de madera superior (anclaje visual y estructural del piso/techo)
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  // Zócalo inferior de piedra en planta baja
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }
  return mergeParts(parts);
}

/**
 * Muro modular con ventana de cristal celeste y persiana enrollable.
 */
export function buildWallWindow(palette = DEFAULT_KIT_PALETTE, {
  hasPlinth = true,
  blindDrop = 0.36,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  appendWindowAssembly(parts, 0, H * 0.54, T * 0.5, 0.86, 1.02, pal, {
    blindDrop,
    withShutters: false,
    withFlowerbox: false,
  });
  return mergeParts(parts);
}

/**
 * Muro modular con ventana, postigos verdes con lamas y jardinera floral.
 */
export function buildWallWindowShutter(palette = DEFAULT_KIT_PALETTE, {
  hasPlinth = true,
  flowerbox = true,
  blindDrop = 0.28,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  appendWindowAssembly(parts, 0, H * 0.55, T * 0.5, 0.78, 0.96, pal, {
    blindDrop,
    withShutters: true,
    withFlowerbox: flowerbox,
  });
  return mergeParts(parts);
}

/**
 * Muro modular con puerta de madera empotrada, cristal superior, manilla y peldaño.
 */
export function buildWallDoor(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  const dw = 0.92;
  const dh = 1.94;
  const zFace = T * 0.5;

  // Marco grueso de madera
  parts.push(box(dw + 0.16, 0.11, 0.12, 0, dh + 0.05, zFace + 0.03, pal.woodDark));
  parts.push(box(0.09, dh + 0.05, 0.11, -dw * 0.5 - 0.035, dh * 0.5, zFace + 0.03, pal.woodDark));
  parts.push(box(0.09, dh + 0.05, 0.11,  dw * 0.5 + 0.035, dh * 0.5, zFace + 0.03, pal.woodDark));

  // Hoja de puerta de madera con tablones verticales y ventanita superior de cristal
  parts.push(box(dw, dh, 0.06, 0, dh * 0.5, zFace + 0.02, pal.wood));
  for (let p = -1; p <= 1; p++) {
    parts.push(box(0.025, dh - 0.12, 0.02, p * 0.24, dh * 0.5, zFace + 0.052, pal.woodDark));
  }
  // Ventanita superior en la puerta
  parts.push(box(0.42, 0.38, 0.025, 0, dh * 0.72, zFace + 0.052, pal.glass));
  parts.push(box(0.46, 0.04, 0.035, 0, dh * 0.72 + 0.19, zFace + 0.056, pal.frame));
  parts.push(box(0.46, 0.04, 0.035, 0, dh * 0.72 - 0.19, zFace + 0.056, pal.frame));
  // Manilla metálica cálida
  parts.push(box(0.06, 0.12, 0.06, dw * 0.34, dh * 0.46, zFace + 0.075, 0xd4b475));

  // Peldaño de piedra en la base
  parts.push(box(dw + 0.34, 0.18, 0.38, 0, 0.09, zFace + 0.18, pal.plinth));

  return mergeParts(parts);
}

/**
 * Pilar esquinero hermético que sella cualquier esquina de 90° o unión en T/L.
 */
export function buildCornerPost(palette = DEFAULT_KIT_PALETTE, height = KIT_SPEC.H) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { T, OVERLAP } = KIT_SPEC;
  const w = T + 0.08;
  const parts = [
    box(w, height + OVERLAP, w, 0, height * 0.5, 0, pal.wood),
    // Base reforzada de piedra en la esquina
    box(w + 0.05, 0.32, w + 0.05, 0, 0.16, 0, pal.plinth),
  ];
  return mergeParts(parts);
}

/**
 * Celda de cimentación (U × U) que se hunde -FOUNDATION_DEPTH bajo y=0
 * para que las casas nunca floten sobre colinas inclinadas.
 */
export function buildFoundationCell(palette = DEFAULT_KIT_PALETTE, cols = 1, rows = 1) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, FOUNDATION_DEPTH } = KIT_SPEC;
  const w = cols * U + T + 0.06;
  const d = rows * U + T + 0.06;
  const h = FOUNDATION_DEPTH + 0.14;
  return box(w, h, d, 0, 0.14 - h * 0.5, 0, pal.plinth);
}

// =========================================================================
// 2. PIEZAS MODULARES DE TECHOS (100% SELLADOS SIN RENDIJAS)
// =========================================================================

/**
 * Techo a dos aguas hermético para un rectángulo de (spanCols × depthRows) celdas.
 * Cumbrera corre a lo largo del eje Z (longitud = depthRows * U),
 * faldones caen hacia -X y +X (ancho = spanCols * U).
 * Incluye hastiales triangulares macizos + faldones incrustados por normal + cumbrera.
 */
export function buildRoofGable(spanCols = 2, depthRows = 2, palette = DEFAULT_KIT_PALETTE, {
  ridgeHeight = null,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, EAVE, OVERLAP } = KIT_SPEC;
  const parts = [];

  const bodyW = spanCols * U + T;
  const bodyD = depthRows * U + T;
  const halfW = bodyW * 0.5;
  const halfD = bodyD * 0.5;
  const peakH = ridgeHeight ?? (0.95 + spanCols * 0.42);

  // 1) Prisma triangular macizo (hastiales delanteros y traseros sellados al 100%)
  const triShape = new THREE.Shape();
  triShape.moveTo(-halfW, -OVERLAP);
  triShape.lineTo(halfW, -OVERLAP);
  triShape.lineTo(0, peakH);
  triShape.closePath();

  const gableCore = new THREE.ExtrudeGeometry(triShape, {
    depth: bodyD,
    bevelEnabled: false,
  });
  gableCore.translate(0, 0, -halfD);
  parts.push(colorizeGeometry(gableCore, pal.wall));
  gableCore.dispose();

  // 2) Dos faldones inclinados con alero generoso, incrustados 0.06m dentro del hastial
  const run = halfW + EAVE;
  const rise = peakH + (EAVE * peakH) / halfW;
  const slopeLen = Math.hypot(run, rise) + 0.08;
  const slopeAngle = Math.atan2(peakH, halfW);
  const roofThick = 0.16;
  const roofDepth = bodyD + EAVE * 2.0;

  for (const side of [-1, 1]) {
    const slab = new THREE.BoxGeometry(slopeLen, roofThick, roofDepth);
    // Posicionar el faldón apoyado exactamente sobre la pendiente y embebido 0.05m
    const midX = side * (run * 0.5 - 0.02);
    const midY = peakH - rise * 0.5 + 0.02;
    const nx = side * Math.sin(slopeAngle);
    const ny = Math.cos(slopeAngle);
    slab.rotateZ(-side * slopeAngle);
    slab.translate(
      midX + nx * (roofThick * 0.35),
      midY + ny * (roofThick * 0.35),
      0,
    );
    parts.push(colorizeGeometry(slab, pal.roof));
    slab.dispose();
  }

  // 3) Viga de cumbrera superior que sella la unión de ambos faldones
  parts.push(box(0.24, 0.22, roofDepth + 0.04, 0, peakH + 0.06, 0, pal.roofTrim));

  return mergeParts(parts);
}

/**
 * Techo plano mediterráneo / torre con losa hermética y parapeto perimetral.
 */
export function buildRoofFlatTerrace(cols = 2, rows = 2, palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  const w = cols * U + T + 0.08;
  const d = rows * U + T + 0.08;
  const paraH = 0.56;
  const paraT = 0.22;

  // Losa base embebida hacia abajo para cero rendijas
  parts.push(box(w, 0.22 + OVERLAP, d, 0, 0.11 - OVERLAP * 0.5, 0, pal.plinth));

  // Parapetos en los 4 lados + remate superior
  parts.push(box(w, paraH, paraT, 0, 0.16 + paraH * 0.5,  d * 0.5 - paraT * 0.5, pal.wall));
  parts.push(box(w, paraH, paraT, 0, 0.16 + paraH * 0.5, -d * 0.5 + paraT * 0.5, pal.wall));
  parts.push(box(paraT, paraH, d - paraT * 2 + 0.04,  w * 0.5 - paraT * 0.5, 0.16 + paraH * 0.5, 0, pal.wall));
  parts.push(box(paraT, paraH, d - paraT * 2 + 0.04, -w * 0.5 + paraT * 0.5, 0.16 + paraH * 0.5, 0, pal.wall));

  // Albardilla superior de piedra/madera
  const capY = 0.16 + paraH + 0.04;
  parts.push(box(w + 0.08, 0.09, paraT + 0.08, 0, capY,  d * 0.5 - paraT * 0.5, pal.plinth));
  parts.push(box(w + 0.08, 0.09, paraT + 0.08, 0, capY, -d * 0.5 + paraT * 0.5, pal.plinth));
  parts.push(box(paraT + 0.08, 0.09, d + 0.08,  w * 0.5 - paraT * 0.5, capY, 0, pal.plinth));
  parts.push(box(paraT + 0.08, 0.09, d + 0.08, -w * 0.5 + paraT * 0.5, capY, 0, pal.plinth));

  return mergeParts(parts);
}

// =========================================================================
// 3. ANEXOS MODULARES (ACOPLABLES A MUROS Y TECHOS CON ENCASTRE)
// =========================================================================

/**
 * Buhardilla (dormer) con penetración trasera profunda (-0.95m) para incrustarse
 * limpiamente en cualquier faldón de techo sin dejar huecos.
 */
export function buildRoofDormer(palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = [];
  const w = 1.06;
  const h = 0.96;
  const depth = 1.45; // Se extiende hacia -Z dentro del techo

  // Cuerpo prismático pentagonal
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, 0);
  shape.lineTo(w * 0.5, 0);
  shape.lineTo(w * 0.5, h * 0.65);
  shape.lineTo(0, h);
  shape.lineTo(-w * 0.5, h * 0.65);
  shape.closePath();

  const body = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  body.translate(0, 0, -depth * 0.68);
  parts.push(colorizeGeometry(body, pal.wall));
  body.dispose();

  // Mini techo a dos aguas sobre la buhardilla
  const eave = 0.16;
  const slopeAngle = Math.atan2(h * 0.35, w * 0.5);
  const slopeLen = Math.hypot(w * 0.5 + eave, h * 0.35 + eave * 0.7) + 0.04;
  for (const side of [-1, 1]) {
    const slab = new THREE.BoxGeometry(slopeLen, 0.09, depth + 0.24);
    slab.rotateZ(-side * slopeAngle);
    slab.translate(side * (w * 0.28 + 0.04), h * 0.82, -depth * 0.18 + 0.06);
    parts.push(colorizeGeometry(slab, pal.roof));
    slab.dispose();
  }

  // Ventana frontal de cristal celeste
  appendWindowAssembly(parts, 0, h * 0.36, depth * 0.32, 0.56, 0.52, pal, {
    blindDrop: 0.30,
  });

  return mergeParts(parts);
}

/**
 * Porche modular (ancho U, profundidad 1.55m) con piso elevado, pilares y techo inclinado
 * que penetra -EMBED en el muro huésped para sellar la unión.
 */
export function buildPorchBay(palette = DEFAULT_KIT_PALETTE, spanCols = 1) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, EMBED } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + 0.12;
  const d = 1.55;
  const deckH = 0.22;
  const postH = H - 0.58;

  // Piso de madera + base de piedra hundida para pendientes
  parts.push(box(w, deckH, d + EMBED, 0, deckH * 0.5, (d - EMBED) * 0.5, pal.wood));
  parts.push(box(w - 0.08, 0.80, d - 0.04, 0, -0.40, d * 0.5, pal.plinth));

  // Pilares delanteros
  const postCount = spanCols + 1;
  for (let i = 0; i < postCount; i++) {
    const px = -w * 0.5 + 0.14 + (i / (postCount - 1)) * (w - 0.28);
    parts.push(box(0.14, postH, 0.14, px, deckH + postH * 0.5, d - 0.14, pal.wood));
    parts.push(box(0.20, 0.16, 0.20, px, deckH + 0.08, d - 0.14, pal.plinth));
  }

  // Viga horizontal frontal
  parts.push(box(w, 0.14, 0.14, 0, deckH + postH, d - 0.14, pal.woodDark));

  // Techo inclinado del porche embebido en el muro trasero (-EMBED)
  const roofSlope = 0.24;
  const roofD = d + EMBED + 0.28;
  const roofSlab = new THREE.BoxGeometry(w + 0.22, 0.12, roofD);
  roofSlab.rotateX(roofSlope);
  roofSlab.translate(0, deckH + postH + 0.22, (d - EMBED) * 0.5 + 0.08);
  parts.push(colorizeGeometry(roofSlab, pal.roof));
  roofSlab.dispose();

  return mergeParts(parts);
}

/**
 * Chimenea modular con collar base profundo (-0.45m) para encastrar en cualquier techo.
 */
export function buildChimney(palette = DEFAULT_KIT_PALETTE, height = 1.85) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = [
    // Cuerpo de piedra/estuco extendido hacia abajo para penetrar el techo
    box(0.58, height + 0.45, 0.58, 0, (height - 0.45) * 0.5, 0, pal.wall),
    // Collarín superior
    box(0.68, 0.14, 0.68, 0, height - 0.04, 0, pal.plinth),
    // Interior oscuro del tiro
    box(0.42, 0.12, 0.42, 0, height + 0.05, 0, 0x2e2a26),
    // Sombrero elevado con 4 patitas
    box(0.66, 0.07, 0.66, 0, height + 0.28, 0, pal.roof),
    box(0.06, 0.22, 0.06, -0.22, height + 0.16, -0.22, pal.woodDark),
    box(0.06, 0.22, 0.06,  0.22, height + 0.16, -0.22, pal.woodDark),
    box(0.06, 0.22, 0.06, -0.22, height + 0.16,  0.22, pal.woodDark),
    box(0.06, 0.22, 0.06,  0.22, height + 0.16,  0.22, pal.woodDark),
  ];
  return mergeParts(parts);
}

/**
 * Balcón modular de madera (ancho U, saliente 1.05m) con ménsulas de apoyo y baranda.
 */
export function buildBalcony(palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, EMBED } = KIT_SPEC;
  const parts = [];
  const w = U - 0.14;
  const d = 1.05;
  const railH = 0.88;

  // Losa de madera embebida en el muro
  parts.push(box(w, 0.14, d + EMBED, 0, 0.07, (d - EMBED) * 0.5, pal.wood));

  // Dos ménsulas inclinadas bajo el balcón
  for (const side of [-1, 1]) {
    const mx = side * (w * 0.38);
    parts.push(box(0.12, 0.42, 0.14, mx, -0.20, 0.06, pal.woodDark));
    const strut = new THREE.BoxGeometry(0.10, 0.10, 0.82);
    strut.rotateX(0.48);
    strut.translate(mx, -0.18, 0.42);
    parts.push(colorizeGeometry(strut, pal.woodDark));
    strut.dispose();
  }

  // Postes esquineros + pasamanos frontal y laterales
  for (const side of [-1, 1]) {
    parts.push(box(0.09, railH, 0.09, side * (w * 0.5 - 0.05), 0.14 + railH * 0.5, d - 0.05, pal.woodDark));
    // Pasamanos laterales
    parts.push(box(0.08, 0.07, d + EMBED, side * (w * 0.5 - 0.05), 0.14 + railH, (d - EMBED) * 0.5, pal.woodDark));
  }
  parts.push(box(w, 0.08, 0.09, 0, 0.14 + railH, d - 0.05, pal.woodDark));

  // Balaustres frontales
  const balusters = 5;
  for (let i = 0; i < balusters; i++) {
    const bx = -w * 0.36 + (i / (balusters - 1)) * (w * 0.72);
    parts.push(box(0.055, railH - 0.06, 0.055, bx, 0.14 + railH * 0.5, d - 0.05, pal.wood));
  }

  return mergeParts(parts);
}

/**
 * Escalera exterior modular de 6 peldaños sólidos con zanca y baranda lateral.
 */
export function buildExteriorStairs(palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = [];
  const steps = 6;
  const w = 1.05;
  const totalH = 1.32;
  const totalD = 1.65;
  const stepH = totalH / steps;
  const stepD = totalD / steps;

  for (let i = 0; i < steps; i++) {
    const h = (i + 1) * stepH;
    const z = totalD - (i + 0.5) * stepD;
    // Cada peldaño baja hasta y = -0.35 para apoyar siempre firme en terreno inclinado
    parts.push(box(w, h + 0.35, stepD + 0.02, 0, (h - 0.35) * 0.5, z, pal.plinth));
    // Huella de madera arriba de cada escalón
    parts.push(box(w + 0.04, 0.045, stepD + 0.04, 0, h + 0.02, z, pal.wood));
  }

  // Baranda en el costado +X
  const railX = w * 0.5 - 0.04;
  parts.push(box(0.08, 0.90, 0.08, railX, 0.45, totalD - 0.08, pal.woodDark));
  parts.push(box(0.08, 0.90, 0.08, railX, totalH + 0.45, 0.08, pal.woodDark));
  const railLen = Math.hypot(totalD, totalH);
  const railAng = Math.atan2(totalH, totalD);
  const rail = new THREE.BoxGeometry(0.08, 0.07, railLen + 0.08);
  rail.rotateX(railAng);
  rail.translate(railX, totalH * 0.5 + 0.88, totalD * 0.5);
  parts.push(colorizeGeometry(rail, pal.woodDark));
  rail.dispose();

  return mergeParts(parts);
}

// =========================================================================
// 4. PIEZAS AMPLIADAS REUTILIZADAS DE LAS CASITAS SUMMER AFTERNOON
// =========================================================================

/**
 * Muro con entramado de vigas de madera a la vista (timber framing estilo cabaña costera).
 */
export function buildWallTimberFrame(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const zFace = T * 0.5;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  // Viga horizontal intermedia + poste central
  const midY = H * 0.52;
  parts.push(box(U + OVERLAP, 0.11, 0.06, 0, midY, zFace + 0.02, pal.wood));
  parts.push(box(0.11, H - 0.25, 0.06, 0, H * 0.52, zFace + 0.02, pal.wood));

  // Dos riostras diagonales en V invertida en la mitad superior
  for (const side of [-1, 1]) {
    const brace = new THREE.BoxGeometry(0.095, 1.15, 0.055);
    brace.rotateZ(side * 0.62);
    brace.translate(side * 0.48, H * 0.75, zFace + 0.02);
    parts.push(colorizeGeometry(brace, pal.wood));
    brace.dispose();
  }

  return mergeParts(parts);
}

/**
 * Muro con puerta de madera en arco (reutilizado de la cabaña costera).
 */
export function buildWallArchedDoor(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const zFace = T * 0.5;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  const dw = 0.94;
  const rectH = 1.48;
  const archR = dw * 0.5;

  // Silueta en arco de la puerta (ExtrudeGeometry limpia)
  const doorShape = new THREE.Shape();
  doorShape.moveTo(-archR, 0);
  doorShape.lineTo(archR, 0);
  doorShape.lineTo(archR, rectH);
  doorShape.absarc(0, rectH, archR, 0, Math.PI, false);
  doorShape.closePath();

  const doorGeo = new THREE.ExtrudeGeometry(doorShape, { depth: 0.065, bevelEnabled: false, curveSegments: 12 });
  doorGeo.translate(0, 0.14, zFace + 0.01);
  parts.push(colorizeGeometry(doorGeo, pal.wood));
  doorGeo.dispose();

  // Marco en arco sobresaliente
  const outerR = archR + 0.095;
  const frameShape = new THREE.Shape();
  frameShape.moveTo(-outerR, 0);
  frameShape.lineTo(outerR, 0);
  frameShape.lineTo(outerR, rectH);
  frameShape.absarc(0, rectH, outerR, 0, Math.PI, false);
  frameShape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-archR, 0.01);
  hole.lineTo(archR, 0.01);
  hole.lineTo(archR, rectH);
  hole.absarc(0, rectH, archR, 0, Math.PI, false);
  hole.closePath();
  frameShape.holes.push(hole);

  const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 0.10, bevelEnabled: false, curveSegments: 12 });
  frameGeo.translate(0, 0.14, zFace + 0.01);
  parts.push(colorizeGeometry(frameGeo, pal.woodDark));
  frameGeo.dispose();

  // Tablones verticales, travesaño y manilla
  for (const px of [-0.22, 0, 0.22]) {
    parts.push(box(0.022, rectH + 0.18, 0.02, px, 0.14 + (rectH + 0.18) * 0.5, zFace + 0.075, pal.woodDark));
  }
  parts.push(box(dw * 0.90, 0.045, 0.03, 0, 1.18, zFace + 0.078, pal.woodDark));
  parts.push(box(0.055, 0.14, 0.06, 0.30, 1.02, zFace + 0.09, 0xd8b876));

  // Peldaño de piedra
  parts.push(box(dw + 0.38, 0.18, 0.40, 0, 0.09, zFace + 0.18, pal.plinth));

  return mergeParts(parts);
}

/**
 * Muro con ventana en arco de cristal celeste (#BDE1FF), parteluz en cruz y repisa.
 */
export function buildWallArchedWindow(palette = DEFAULT_KIT_PALETTE, { hasPlinth = false } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const zFace = T * 0.5;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall));
  parts.push(box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }

  const ww = 0.78;
  const r = ww * 0.5;
  const rectH = 0.62;
  const baseY = H * 0.32;

  const glassShape = new THREE.Shape();
  glassShape.moveTo(-r, 0);
  glassShape.lineTo(r, 0);
  glassShape.lineTo(r, rectH);
  glassShape.absarc(0, rectH, r, 0, Math.PI, false);
  glassShape.closePath();

  const glassGeo = new THREE.ExtrudeGeometry(glassShape, { depth: 0.04, bevelEnabled: false, curveSegments: 12 });
  glassGeo.translate(0, baseY, zFace + 0.01);
  parts.push(colorizeGeometry(glassGeo, pal.glass));
  glassGeo.dispose();

  const outerR = r + 0.07;
  const fShape = new THREE.Shape();
  fShape.moveTo(-outerR, 0);
  fShape.lineTo(outerR, 0);
  fShape.lineTo(outerR, rectH);
  fShape.absarc(0, rectH, outerR, 0, Math.PI, false);
  fShape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-r, 0.01);
  hole.lineTo(r, 0.01);
  hole.lineTo(r, rectH);
  hole.absarc(0, rectH, r, 0, Math.PI, false);
  hole.closePath();
  fShape.holes.push(hole);

  const fGeo = new THREE.ExtrudeGeometry(fShape, { depth: 0.09, bevelEnabled: false, curveSegments: 12 });
  fGeo.translate(0, baseY, zFace + 0.01);
  parts.push(colorizeGeometry(fGeo, pal.frame));
  fGeo.dispose();

  // Parteluces y repisa inferior
  parts.push(box(0.036, rectH + r, 0.04, 0, baseY + (rectH + r) * 0.5, zFace + 0.05, pal.frame));
  parts.push(box(ww, 0.036, 0.04, 0, baseY + rectH, zFace + 0.05, pal.frame));
  parts.push(box(ww + 0.22, 0.075, 0.16, 0, baseY - 0.02, zFace + 0.06, pal.wood));

  return mergeParts(parts);
}

/**
 * Muro rústico de tablones verticales de madera (reutilizado del cobertizo detallado).
 */
export function buildWallWoodPlanks(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const zFace = T * 0.5;
  const parts = [];

  parts.push(box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.woodDark));
  const plankCount = 9;
  const pw = (U + OVERLAP) / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const px = -(U + OVERLAP) * 0.5 + (i + 0.5) * pw;
    const col = i % 2 === 0 ? pal.plank : pal.wood;
    parts.push(box(pw - 0.018, H - 0.14, 0.04, px, H * 0.5, zFace + 0.015, col));
  }
  parts.push(box(U + OVERLAP, 0.12, T + 0.06, 0, H - 0.06, 0, pal.woodDark));
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.24, T + 0.05, 0, 0.12, 0, pal.plinth));
  }
  return mergeParts(parts);
}

/**
 * Techo piramidal / a cuatro aguas para torres mirador Ghibli (con alero amplio y remate).
 */
export function buildRoofPyramid(spanCols = 1, depthRows = 1, palette = DEFAULT_KIT_PALETTE, {
  peakHeight = 1.65,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, EAVE, OVERLAP } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + T + EAVE * 2.0;
  const d = depthRows * U + T + EAVE * 2.0;

  // Base de alero de madera embebida en la viga superior
  parts.push(box(w - 0.12, 0.14 + OVERLAP, d - 0.12, 0, 0.05, 0, pal.roofTrim));

  // Pirámide de 4 caras (ConeGeometry de 4 lados rotada 45°)
  const pyr = new THREE.ConeGeometry(Math.SQRT1_2, peakHeight, 4, 1);
  pyr.rotateY(Math.PI * 0.25);
  pyr.scale(w, 1, d);
  pyr.translate(0, peakHeight * 0.5 + 0.08, 0);
  parts.push(colorizeGeometry(pyr, pal.roof));
  pyr.dispose();

  // Remate ornamental en la cúspide
  parts.push(box(0.22, 0.24, 0.22, 0, peakHeight + 0.14, 0, pal.roofTrim));

  return mergeParts(parts);
}

/**
 * Chimenea exterior de cuerpo entero adosada al muro (reutilizada de la casa estrecha).
 */
export function buildExternalChimney(palette = DEFAULT_KIT_PALETTE, floors = 2) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { H, EMBED } = KIT_SPEC;
  const totalH = floors * H + 1.35;
  const parts = [
    // Base ancha de piedra hundida en el suelo y embebida en el muro
    box(0.84, H * 0.72 + 0.80, 0.58 + EMBED, 0, (H * 0.72 - 0.80) * 0.5, (0.58 - EMBED) * 0.5, pal.plinth),
    // Cuerpo superior ligeramente más angosto
    box(0.62, totalH - H * 0.65, 0.46 + EMBED, 0, H * 0.65 + (totalH - H * 0.65) * 0.5, (0.46 - EMBED) * 0.5, pal.wall),
    // Collarín y sombrero
    box(0.74, 0.13, 0.58, 0, totalH + 0.04, 0.23, pal.plinth),
    box(0.42, 0.12, 0.34, 0, totalH + 0.12, 0.23, 0x2e2a26),
    box(0.72, 0.07, 0.56, 0, totalH + 0.34, 0.23, pal.roof),
    box(0.05, 0.22, 0.05, -0.24, totalH + 0.22, 0.06, pal.woodDark),
    box(0.05, 0.22, 0.05,  0.24, totalH + 0.22, 0.06, pal.woodDark),
    box(0.05, 0.22, 0.05, -0.24, totalH + 0.22, 0.40, pal.woodDark),
    box(0.05, 0.22, 0.05,  0.24, totalH + 0.22, 0.40, pal.woodDark),
  ];
  return mergeParts(parts);
}

/**
 * Techo inclinado delgado de zinc acanalado sinusoidal real (reutilizado del cobertizo).
 */
export function buildZincShedRoof(spanCols = 1, depthRows = 1, palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, EAVE } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + T + EAVE * 1.4;
  const d = depthRows * U + T + EAVE * 1.6;
  const pitch = 0.24;

  // Perfil sinusoidal delgado en X extruido a lo largo de Z
  const waveCount = Math.max(8, Math.round(w * 5));
  const amp = 0.032;
  const thick = 0.035;
  const shape = new THREE.Shape();
  const steps = waveCount * 4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = -w * 0.5 + t * w;
    const y = Math.sin(t * waveCount * Math.PI * 2) * amp;
    if (i === 0) shape.moveTo(x, y + thick);
    else shape.lineTo(x, y + thick);
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const x = -w * 0.5 + t * w;
    const y = Math.sin(t * waveCount * Math.PI * 2) * amp;
    shape.lineTo(x, y);
  }
  shape.closePath();

  const sheet = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  sheet.translate(0, 0, -d * 0.5);
  sheet.rotateX(pitch);
  sheet.translate(0, 0.24, 0.04);
  parts.push(colorizeGeometry(sheet, pal.zinc));
  sheet.dispose();

  // Travesaños de madera bajo la plancha
  for (const lz of [-d * 0.34, d * 0.34]) {
    parts.push(box(w - 0.16, 0.10, 0.10, 0, 0.16 - lz * Math.sin(pitch), lz, pal.woodDark));
  }

  return mergeParts(parts);
}

