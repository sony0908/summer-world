import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';
import { KIT_SPEC, buildRoofPyramid } from './ModularKit.js';

/**
 * Paleta arquitectónica extraída de Midnight_Village_V2.jpeg:
 * madera de roble oscuro, estuco cálido, piedra rústica, nieve blanca-celeste limpia
 * y ventanales encendidos color ámbar cálido.
 */
export const WINTER_PALETTE = {
  wall: 0xdccbb4,      // Estuco cálido envejecido
  wallWarm: 0xb78462,  // Ladrillo/estuco ocre de planta media
  stone: 0x7c828b,     // Piedra de mampostería gris-azulada
  stoneDark: 0x5c626c, // Piedra en contraste
  wood: 0x5a3e2c,      // Roble oscuro de entramado medieval
  woodDark: 0x3d291d,  // Madera profunda de vigas y marcos
  roofUnder: 0x4b3528, // Margen de madera oscura bajo techos nevados
  roofSlate: 0x526174, // Teja pizarra asomando bajo la nieve
  snow: 0xf0f6fc,      // Nieve limpia y luminosa
  snowShade: 0xd5e4f4, // Nieve en pliegue/borde inferior
  glass: 0xffcb6e,     // Cristal cálido encendido (estilo pueblo de noche)
  glassGlow: 0xffe49e, // Brillo central de ventana
  iron: 0x353940,      // Hierro forjado de faroles
};

function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const out = colorizeGeometry(g, color);
  g.dispose();
  return out;
}

function beam2D(x0, y0, x1, y1, z, thick, depth, color, extend = 0.04) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) + extend * 2;
  const ang = Math.atan2(dy, dx);
  const g = new THREE.BoxGeometry(len, thick, depth);
  g.rotateZ(ang);
  g.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, z);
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

function buildBaseWinterWall(pal, hasPlinth = true) {
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [
    box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall),
    box(U + OVERLAP, 0.15, T + 0.05, 0, H - 0.075, 0, pal.woodDark),
  ];
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.34, T + 0.05, 0, 0.17, 0, pal.stone));
  }
  return parts;
}

/**
 * Helper interno: ventana multipanel medieval con marco grueso de madera,
 * cristal ámbar cálido y montículo de nieve en el alféizar.
 */
function appendMedievalWindow(parts, cx, cy, zFace, w, h, pal, { cols = 2, rows = 2, snowSill = true } = {}) {
  const ft = 0.065;
  const fd = 0.095;

  // Cristal cálido encendido (fondo ámbar + centro brillante)
  parts.push(box(w - ft * 0.6, h - ft * 0.6, 0.036, cx, cy, zFace + 0.014, pal.glass));
  parts.push(box((w - ft) * 0.62, (h - ft) * 0.62, 0.02, cx, cy, zFace + 0.032, pal.glassGlow));

  // Marco grueso de roble oscuro
  parts.push(box(w + 0.08, ft * 1.2, fd, cx, cy + h * 0.5, zFace + 0.035, pal.woodDark));
  parts.push(box(w + 0.12, ft * 1.25, fd + 0.06, cx, cy - h * 0.5, zFace + 0.055, pal.woodDark));
  parts.push(box(ft, h, fd, cx - w * 0.5, cy, zFace + 0.035, pal.woodDark));
  parts.push(box(ft, h, fd, cx + w * 0.5, cy, zFace + 0.035, pal.woodDark));

  // Parteluces en cuadrícula (cols × rows)
  for (let c = 1; c < cols; c++) {
    const px = cx - w * 0.5 + (c / cols) * w;
    parts.push(box(0.038, h - ft, 0.045, px, cy, zFace + 0.048, pal.woodDark));
  }
  for (let r = 1; r < rows; r++) {
    const py = cy - h * 0.5 + (r / rows) * h;
    parts.push(box(w - ft, 0.038, 0.045, cx, py, zFace + 0.048, pal.woodDark));
  }

  // Pequeña acumulación de nieve sobre el alféizar inferior
  if (snowSill) {
    parts.push(box(w + 0.06, 0.055, 0.095, cx, cy - h * 0.5 + ft * 0.72, zFace + 0.082, pal.snow));
  }
}

// =========================================================================
// 1. DETALLES DE FACHADA MEDIEVAL / ALPINA (PARA CASCO CONTINUO SIN COSTURAS)
// =========================================================================

function appendMedievalTimberDetail(parts, zFace, pal, hasPlinth = true) {
  const { U, H } = KIT_SPEC;
  const botY = hasPlinth ? 0.30 : 0.02;
  const midY = H * 0.50;
  const topY = H - 0.12;

  // Travesaño horizontal + poste central + postes laterales contenidos dentro de U
  parts.push(box(U, 0.12, 0.065, 0, midY, zFace + 0.028, pal.wood));
  parts.push(box(0.11, topY - botY + 0.06, 0.065, 0, (topY + botY) * 0.5, zFace + 0.028, pal.wood));

  // Entramado en X superior (estilo Tudor/alpino de Midnight Village)
  parts.push(beam2D(-U * 0.45, midY, 0, topY, zFace + 0.026, 0.095, 0.055, pal.wood, 0.04));
  parts.push(beam2D( U * 0.45, midY, 0, topY, zFace + 0.026, 0.095, 0.055, pal.wood, 0.04));
  // Riostras inferiores en V
  parts.push(beam2D(-U * 0.45, botY, 0, midY, zFace + 0.026, 0.09, 0.055, pal.wood, 0.04));
  parts.push(beam2D( U * 0.45, botY, 0, midY, zFace + 0.026, 0.09, 0.055, pal.wood, 0.04));
}

function appendStoneBaseDetail(parts, zFace, pal) {
  const { U, H } = KIT_SPEC;
  // Bloques de mampostería alternados (sillares rústicos) cubriendo la fachada
  const rows = 6;
  const rowH = (H - 0.18) / rows;
  for (let r = 0; r < rows; r++) {
    const y = 0.08 + (r + 0.5) * rowH;
    const cols = r % 2 === 0 ? 4 : 3;
    const colW = U / cols;
    for (let c = 0; c < cols; c++) {
      const x = -U * 0.5 + (c + 0.5) * colW;
      const col = (r + c) % 2 === 0 ? pal.stone : pal.stoneDark;
      const depth = 0.045 + ((r * 3 + c) % 2) * 0.015;
      parts.push(box(colW - 0.025, rowH - 0.025, depth, x, y, zFace + depth * 0.4, col));
    }
  }
}

function appendDoubleWindowDetail(parts, zFace, pal) {
  const { U, H } = KIT_SPEC;
  // Dos ventanas medievales gemelas enmarcadas por entramado de madera
  parts.push(box(U, 0.11, 0.06, 0, H * 0.28, zFace + 0.025, pal.wood));
  parts.push(box(0.10, H - 0.20, 0.06, 0, H * 0.5, zFace + 0.025, pal.wood));
  appendMedievalWindow(parts, -0.46, H * 0.54, zFace, 0.66, 0.88, pal, { cols: 2, rows: 2, snowSill: true });
  appendMedievalWindow(parts,  0.46, H * 0.54, zFace, 0.66, 0.88, pal, { cols: 2, rows: 2, snowSill: true });
}

function appendShopWindowDetail(parts, zFace, pal) {
  const { U, H } = KIT_SPEC;
  // Gran ventanal iluminado de tienda/taberna (3×2 paneles) + marquesina nevada + farol cálido
  appendMedievalWindow(parts, 0, H * 0.48, zFace, 1.48, 1.18, pal, { cols: 3, rows: 2, snowSill: true });
  // Pequeña cornisa de madera con nieve sobre el escaparate
  parts.push(box(1.74, 0.08, 0.34, 0, H * 0.76, zFace + 0.14, pal.woodDark));
  parts.push(box(1.70, 0.075, 0.32, 0, H * 0.76 + 0.07, zFace + 0.14, pal.snow));
  // Farol de pared a la derecha del escaparate
  appendWallLanternDetail(parts, U * 0.42, H * 0.70, zFace, pal);
}

function appendRoundWindowDetail(parts, zFace, pal) {
  const { U, H } = KIT_SPEC;
  const cy = H * 0.56;
  const r = 0.42;

  // Entramado de soporte horizontal + vertical
  parts.push(box(U, 0.10, 0.055, 0, cy - r - 0.12, zFace + 0.022, pal.wood));

  // Cristal circular cálido
  const disc = new THREE.CylinderGeometry(r, r, 0.04, 16);
  disc.rotateX(Math.PI * 0.5);
  disc.translate(0, cy, zFace + 0.018);
  parts.push(colorizeGeometry(disc, pal.glass));
  disc.dispose();

  // Aro de marco exterior (Shape con hueco circular)
  const ringShape = new THREE.Shape();
  ringShape.absarc(0, 0, r + 0.08, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, r - 0.01, 0, Math.PI * 2, true);
  ringShape.holes.push(hole);
  const ringGeo = new THREE.ExtrudeGeometry(ringShape, { depth: 0.09, bevelEnabled: false, curveSegments: 16 });
  ringGeo.translate(0, cy, zFace + 0.01);
  parts.push(colorizeGeometry(ringGeo, pal.woodDark));
  ringGeo.dispose();

  // Cruz interior
  parts.push(box(r * 1.95, 0.04, 0.045, 0, cy, zFace + 0.055, pal.woodDark));
  parts.push(box(0.04, r * 1.95, 0.045, 0, cy, zFace + 0.055, pal.woodDark));
}

function appendWallLanternDetail(parts, cx, cy, zFace, pal) {
  // Brazo de hierro forjado + farol hexagonal cálido encendido
  parts.push(box(0.045, 0.045, 0.24, cx, cy + 0.14, zFace + 0.11, pal.iron));
  parts.push(box(0.055, 0.16, 0.04, cx, cy + 0.10, zFace + 0.02, pal.iron));
  // Sombrero del farol
  parts.push(box(0.18, 0.05, 0.18, cx, cy + 0.09, zFace + 0.21, pal.iron));
  // Vidrio ámbar luminoso
  parts.push(box(0.13, 0.18, 0.13, cx, cy - 0.02, zFace + 0.21, pal.glassGlow));
  // Base metálica
  parts.push(box(0.15, 0.04, 0.15, cx, cy - 0.12, zFace + 0.21, pal.iron));
}

/**
 * Dispatcher de detalles de fachada invernal para el casco continuo de ModularAssembler.js.
 */
export function buildWinterFacadeDetail(type, palette = WINTER_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = [];

  if (type === 'medieval_timber') {
    appendMedievalTimberDetail(parts, 0, pal, hasPlinth);
  } else if (type === 'stone_base') {
    appendStoneBaseDetail(parts, 0, pal);
  } else if (type === 'double_window') {
    appendDoubleWindowDetail(parts, 0, pal);
  } else if (type === 'shop_window') {
    appendShopWindowDetail(parts, 0, pal);
  } else if (type === 'round_window') {
    appendRoundWindowDetail(parts, 0, pal);
  } else {
    return null;
  }

  return mergeParts(parts);
}

// =========================================================================
// 2. PIEZAS MODULARES INDIVIDUALES DE LA ALDEA NEVADA (11 PIEZAS)
// =========================================================================

export function buildWallMedievalTimber(palette = WINTER_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = buildBaseWinterWall(pal, hasPlinth);
  appendMedievalTimberDetail(parts, KIT_SPEC.T * 0.5, pal, hasPlinth);
  return mergeParts(parts);
}

export function buildWallStoneBase(palette = WINTER_PALETTE) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = buildBaseWinterWall(pal, false);
  appendStoneBaseDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallDoubleWindow(palette = WINTER_PALETTE, { hasPlinth = false } = {}) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = buildBaseWinterWall(pal, hasPlinth);
  appendDoubleWindowDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallShopWindow(palette = WINTER_PALETTE) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = buildBaseWinterWall(pal, true);
  appendShopWindowDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallRoundAtticWindow(palette = WINTER_PALETTE) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = buildBaseWinterWall(pal, false);
  appendRoundWindowDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallLantern(palette = WINTER_PALETTE) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = [];
  appendWallLanternDetail(parts, 0, 0, 0, pal);
  return mergeParts(parts);
}

/**
 * Techo alpino empinado a dos aguas con grueso manto de nieve esculpido,
 * margen inferior de madera oscura y hastiales con entramado medieval de vigas.
 */
export function buildRoofSnowyGable(spanCols = 2, depthRows = 2, palette = WINTER_PALETTE, {
  ridgeHeight = null,
} = {}) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const { U, T, EAVE, OVERLAP } = KIT_SPEC;
  const parts = [];

  const bodyW = spanCols * U + T;
  const bodyD = depthRows * U + T;
  const halfW = bodyW * 0.5;
  const halfD = bodyD * 0.5;
  // Pendiente alpina empinada como en Midnight_Village_V2.jpeg
  const peakH = ridgeHeight ?? (1.35 + spanCols * 0.62);

  // 1) Hastiales triangulares macizos (sellado 100%)
  const triShape = new THREE.Shape();
  triShape.moveTo(-halfW, -OVERLAP);
  triShape.lineTo(halfW, -OVERLAP);
  triShape.lineTo(0, peakH);
  triShape.closePath();

  const gableCore = new THREE.ExtrudeGeometry(triShape, { depth: bodyD, bevelEnabled: false });
  gableCore.translate(0, 0, -halfD);
  parts.push(colorizeGeometry(gableCore, pal.wall));
  gableCore.dispose();

  // Entramado de madera en ambos hastiales triangulares (delantero y trasero)
  for (const zSign of [-1, 1]) {
    const gz = zSign * (halfD + 0.025);
    parts.push(box(0.11, peakH * 0.92, 0.055, 0, peakH * 0.46, gz, pal.wood));
    parts.push(box(bodyW * 0.64, 0.10, 0.055, 0, peakH * 0.36, gz, pal.wood));
    parts.push(beam2D(-halfW * 0.62, 0.02, 0, peakH * 0.72, gz, 0.09, 0.05, pal.wood, 0.03));
    parts.push(beam2D( halfW * 0.62, 0.02, 0, peakH * 0.72, gz, 0.09, 0.05, pal.wood, 0.03));
  }

  // 2) Faldones: margen de madera oscura + teja pizarra + grueso manto de nieve redondeado
  const run = halfW + EAVE + 0.06;
  const rise = peakH + ((EAVE + 0.06) * peakH) / halfW;
  const slopeLen = Math.hypot(run, rise) + 0.08;
  const slopeAngle = Math.atan2(peakH, halfW);
  const roofDepth = bodyD + (EAVE + 0.06) * 2.0;

  for (const side of [-1, 1]) {
    const nx = side * Math.sin(slopeAngle);
    const ny = Math.cos(slopeAngle);
    const midX = side * (run * 0.5 - 0.02);
    const midY = peakH - rise * 0.5 + 0.02;

    // Margen inferior de madera oscura bajo el alero
    const woodBoard = new THREE.BoxGeometry(slopeLen, 0.095, roofDepth - 0.04);
    woodBoard.rotateZ(-side * slopeAngle);
    woodBoard.translate(midX + nx * 0.01, midY + ny * 0.01, 0);
    parts.push(colorizeGeometry(woodBoard, pal.roofUnder));
    woodBoard.dispose();

    // Capa de pizarra oscura asomando levemente por el borde inferior
    const slate = new THREE.BoxGeometry(slopeLen + 0.03, 0.055, roofDepth);
    slate.rotateZ(-side * slopeAngle);
    slate.translate(midX + nx * 0.075, midY + ny * 0.075, 0);
    parts.push(colorizeGeometry(slate, pal.roofSlate));
    slate.dispose();

    // Grueso manto de nieve blanca-celeste sobresaliendo suavemente
    const snowLayer = new THREE.BoxGeometry(slopeLen + 0.05, 0.16, roofDepth + 0.05);
    snowLayer.rotateZ(-side * slopeAngle);
    snowLayer.translate(midX + nx * 0.165, midY + ny * 0.165, 0);
    parts.push(colorizeGeometry(snowLayer, pal.snow));
    snowLayer.dispose();

    // Borde colgante redondeado de nieve en el alero inferior
    const eaveX = side * run;
    const eaveY = peakH - rise;
    const drift = new THREE.CylinderGeometry(0.095, 0.095, roofDepth + 0.06, 8);
    drift.rotateX(Math.PI * 0.5);
    drift.translate(eaveX + nx * 0.14, eaveY + ny * 0.14 - 0.03, 0);
    parts.push(colorizeGeometry(drift, pal.snowShade));
    drift.dispose();
  }

  // 3) Cumbrera redondeada de nieve gruesa en la cima
  const ridgeSnow = new THREE.CylinderGeometry(0.14, 0.14, roofDepth + 0.06, 10);
  ridgeSnow.rotateX(Math.PI * 0.5);
  ridgeSnow.translate(0, peakH + 0.18, 0);
  parts.push(colorizeGeometry(ridgeSnow, pal.snow));
  ridgeSnow.dispose();

  return mergeParts(parts);
}

/**
 * Buhardilla alpina nevada (como las dos buhardillas del molino de agua en Midnight Village).
 */
export function buildSnowyDormer(palette = WINTER_PALETTE) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = [];
  const w = 1.04;
  const h = 1.08;
  const depth = 1.55;

  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, 0);
  shape.lineTo(w * 0.5, 0);
  shape.lineTo(w * 0.5, h * 0.58);
  shape.lineTo(0, h);
  shape.lineTo(-w * 0.5, h * 0.58);
  shape.closePath();

  const body = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  body.translate(0, 0, -depth * 0.68);
  parts.push(colorizeGeometry(body, pal.wall));
  body.dispose();

  // Mini faldones con madera debajo + manto grueso de nieve arriba
  const eave = 0.16;
  const slopeAngle = Math.atan2(h * 0.42, w * 0.5);
  const slopeLen = Math.hypot(w * 0.5 + eave, h * 0.42 + eave * 0.8) + 0.05;
  for (const side of [-1, 1]) {
    const wood = new THREE.BoxGeometry(slopeLen, 0.065, depth + 0.24);
    wood.rotateZ(-side * slopeAngle);
    wood.translate(side * (w * 0.28 + 0.03), h * 0.78, -depth * 0.18 + 0.06);
    parts.push(colorizeGeometry(wood, pal.roofUnder));
    wood.dispose();

    const snow = new THREE.BoxGeometry(slopeLen + 0.04, 0.12, depth + 0.28);
    snow.rotateZ(-side * slopeAngle);
    snow.translate(side * (w * 0.28 + 0.04), h * 0.86, -depth * 0.18 + 0.06);
    parts.push(colorizeGeometry(snow, pal.snow));
    snow.dispose();
  }
  const ridge = new THREE.CylinderGeometry(0.09, 0.09, depth + 0.28, 8);
  ridge.rotateX(Math.PI * 0.5);
  ridge.translate(0, h + 0.10, -depth * 0.18 + 0.06);
  parts.push(colorizeGeometry(ridge, pal.snow));
  ridge.dispose();

  appendMedievalWindow(parts, 0, h * 0.34, depth * 0.32, 0.54, 0.54, pal, { cols: 2, rows: 2, snowSill: true });
  return mergeParts(parts);
}

/**
 * Chimenea de piedra nevada (con corona gruesa de nieve sobre el borde y base profunda anti-rendijas).
 */
export function buildSnowyChimney(palette = WINTER_PALETTE, height = 1.95) {
  const pal = { ...WINTER_PALETTE, ...palette };
  return mergeParts([
    box(0.62, height + 0.50, 0.62, 0, (height - 0.50) * 0.5, 0, pal.stone),
    box(0.74, 0.15, 0.74, 0, height - 0.02, 0, pal.stoneDark),
    // Corona gruesa de nieve alrededor del borde superior dejando el tiro oscuro al centro
    box(0.76, 0.11, 0.18, 0, height + 0.09,  0.29, pal.snow),
    box(0.76, 0.11, 0.18, 0, height + 0.09, -0.29, pal.snow),
    box(0.18, 0.11, 0.44,  0.29, height + 0.09, 0, pal.snow),
    box(0.18, 0.11, 0.44, -0.29, height + 0.09, 0, pal.snow),
    // Interior oscuro del tiro
    box(0.38, 0.10, 0.38, 0, height + 0.06, 0, 0x22252b),
  ]);
}

/**
 * Porche / galería alpina nevada (pilares de roble + baranda + techo inclinado cubierto de nieve).
 */
export function buildSnowyPorch(palette = WINTER_PALETTE, spanCols = 1) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const { U, H, EMBED } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + 0.12;
  const d = 1.50;
  const deckH = 0.24;
  const postH = H - 0.60;

  parts.push(box(w, deckH, d + EMBED, 0, deckH * 0.5, (d - EMBED) * 0.5, pal.wood));
  parts.push(box(w - 0.06, 0.80, d - 0.04, 0, -0.40, d * 0.5, pal.stone));

  const postCount = spanCols + 1;
  for (let i = 0; i < postCount; i++) {
    const px = -w * 0.5 + 0.14 + (i / (postCount - 1)) * (w - 0.28);
    parts.push(box(0.15, postH, 0.15, px, deckH + postH * 0.5, d - 0.14, pal.woodDark));
    parts.push(box(0.22, 0.18, 0.22, px, deckH + 0.09, d - 0.14, pal.stoneDark));
  }
  parts.push(box(w, 0.15, 0.15, 0, deckH + postH, d - 0.14, pal.woodDark));

  // Techo inclinado: tabla de madera debajo + manto grueso de nieve arriba
  const slope = 0.28;
  const roofD = d + EMBED + 0.30;
  const wood = new THREE.BoxGeometry(w + 0.20, 0.09, roofD);
  wood.rotateX(slope);
  wood.translate(0, deckH + postH + 0.20, (d - EMBED) * 0.5 + 0.08);
  parts.push(colorizeGeometry(wood, pal.roofUnder));
  wood.dispose();

  const snow = new THREE.BoxGeometry(w + 0.26, 0.15, roofD + 0.06);
  snow.rotateX(slope);
  snow.translate(0, deckH + postH + 0.31, (d - EMBED) * 0.5 + 0.10);
  parts.push(colorizeGeometry(snow, pal.snow));
  snow.dispose();

  return mergeParts(parts);
}

/**
 * Rueda de molino de agua de madera con paletas, radios y eje (extraída del molino de Midnight Village).
 * Se acopla sobre la cara +Z de cualquier muro lateral.
 */
export function buildWaterwheel(palette = WINTER_PALETTE, radius = 1.28) {
  const pal = { ...WINTER_PALETTE, ...palette };
  const parts = [];
  const wheelZ = 0.36;
  const width = 0.46;

  // Eje central incrustado en el muro (-0.18 -> +0.62)
  const axle = new THREE.CylinderGeometry(0.14, 0.14, 0.85, 10);
  axle.rotateX(Math.PI * 0.5);
  axle.translate(0, 0, 0.24);
  parts.push(colorizeGeometry(axle, pal.woodDark));
  axle.dispose();

  // Dos aros exteriores de madera (delantero y trasero)
  for (const dz of [-width * 0.42, width * 0.42]) {
    const rimShape = new THREE.Shape();
    rimShape.absarc(0, 0, radius, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, radius - 0.16, 0, Math.PI * 2, true);
    rimShape.holes.push(hole);
    const rimGeo = new THREE.ExtrudeGeometry(rimShape, { depth: 0.08, bevelEnabled: false, curveSegments: 20 });
    rimGeo.translate(0, 0, wheelZ + dz - 0.04);
    parts.push(colorizeGeometry(rimGeo, pal.wood));
    rimGeo.dispose();
  }

  // 8 radios de madera cruzando el eje
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI;
    const spoke = new THREE.BoxGeometry(radius * 1.92, 0.09, width * 0.88);
    spoke.rotateZ(ang);
    spoke.translate(0, 0, wheelZ);
    parts.push(colorizeGeometry(spoke, pal.woodDark));
    spoke.dispose();
  }

  // 12 paletas perimetrales (con toques de nieve en las superiores)
  const paddles = 12;
  for (let i = 0; i < paddles; i++) {
    const ang = (i / paddles) * Math.PI * 2;
    const px = Math.cos(ang) * (radius - 0.04);
    const py = Math.sin(ang) * (radius - 0.04);
    const pad = new THREE.BoxGeometry(0.28, 0.055, width + 0.06);
    pad.rotateZ(ang);
    pad.translate(px, py, wheelZ);
    parts.push(colorizeGeometry(pad, pal.wood));
    pad.dispose();

    // Toque de nieve en las 3 paletas superiores
    if (py > radius * 0.65) {
      const sn = new THREE.BoxGeometry(0.24, 0.05, width + 0.02);
      sn.rotateZ(ang);
      sn.translate(px, py + 0.04, wheelZ);
      parts.push(colorizeGeometry(sn, pal.snow));
      sn.dispose();
    }
  }

  return mergeParts(parts);
}

/**
 * Muestra las 11 piezas arquitectónicas extraídas de Midnight_Village_V2.jpeg ordenadas en el pedestal.
 */
export function buildWinterPiecesShowcase() {
  const pal = WINTER_PALETTE;
  const place = (geo, x, y, z) => {
    geo.translate(x, y, z);
    return geo;
  };

  const items = [
    // Fila delantera: Muros y ventanas medievales (5 piezas)
    place(buildWallStoneBase(pal), -5.6, 0, 4.4),
    place(buildWallMedievalTimber(pal), -2.8, 0, 4.4),
    place(buildWallDoubleWindow(pal, { hasPlinth: true }), 0.0, 0, 4.4),
    place(buildWallShopWindow(pal), 2.8, 0, 4.4),
    place(buildWallRoundAtticWindow(pal), 5.6, 0, 4.4),

    // Fila media: Anexos nevados y molino (5 piezas)
    place(buildSnowyPorch(pal, 1), -5.2, 0, -0.2),
    place(buildSnowyDormer(pal), -1.8, 0.2, -0.2),
    place(buildSnowyChimney(pal, 1.95), 1.0, 0.5, -0.2),
    place(buildWaterwheel(pal, 1.25), 3.6, 1.3, -0.2),
    place(buildWallLantern(pal), 6.0, 1.6, -0.2),

    // Fila trasera: Techo alpino nevado a dos aguas + Techo piramidal nevado a 4 aguas
    place(buildRoofSnowyGable(2, 2, pal), -2.8, 0.2, -5.2),
    place(buildRoofPyramid(1, 1, pal, { roofStyle: 'snowy', peakHeight: 1.75 }), 3.2, 0.2, -5.2),
  ];

  return mergeParts(items);
}
