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
  wood: 0x7b583e,      // Madera cálida de vigas, puertas y margen de techo
  woodDark: 0x583d2b,  // Madera oscura de detalle
  plank: 0x9b7556,     // Tablones de madera rústica (cobertizos/anexos)
  roof: 0xc86b4b,      // Terracota / plancha de techo veraniega
  roofTrim: 0x7b583e,  // Margen inferior de madera bajo todos los tejados
  zinc: 0x7d8c98,      // Zinc acanalado estilo cobertizo
  glass: 0xbde1ff,     // Cristal celeste luminoso
  frame: 0xf4efe4,     // Marco blanco cálido
  shutter: 0x956c4c,   // Tapaventanas color madera cálida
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

/**
 * Crea una viga exactamente entre dos puntos (x0,y0) y (x1,y1) en el plano XY (sin huecos en las juntas).
 */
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

/**
 * Crea un faldón de techo estilizado con margen inferior de madera (fascia) y dos estilos:
 * - 'corrugated' (default): plancha sinusoidal acanalada delgada como el cobertizo + tabla de madera debajo.
 * - 'tiles': hileras escalonadas de tejas con relieve + tabla de madera debajo.
 * Orientación local: largo del faldón en X (de -lenX/2 a +lenX/2), profundidad/cumbrera en Z (de -depthZ/2 a +depthZ/2).
 */
function buildRoofSlopePanel(lenX, depthZ, pal, roofStyle = 'corrugated') {
  const parts = [];
  const woodMarginH = 0.085;

  // 1) Margen / tabla continua de madera debajo del techo (sella y enmarca todos los aleros)
  parts.push(box(lenX - 0.04, woodMarginH, depthZ - 0.04, 0, -woodMarginH * 0.5, 0, pal.roofTrim));

  if (roofStyle === 'tiles') {
    // 2A) Techo de tejas escalonadas (base + hileras superpuestas + canaletas longitudinales)
    const tileDark = new THREE.Color(pal.roof).multiplyScalar(0.84).getHex();
    parts.push(box(lenX, 0.055, depthZ, 0, 0.025, 0, tileDark));

    const courses = Math.max(4, Math.round(lenX / 0.34));
    const stepX = lenX / courses;
    for (let c = 0; c < courses; c++) {
      const cx = -lenX * 0.5 + (c + 0.5) * stepX;
      const g = new THREE.BoxGeometry(stepX * 1.06, 0.045, depthZ + 0.02);
      g.rotateZ(-0.075); // Leve inclinación de cada hilera de tejas
      g.translate(cx, 0.068, 0);
      parts.push(colorizeGeometry(g, c % 2 === 0 ? pal.roof : tileDark));
      g.dispose();
    }
    // Cordones de tejas árabes/acanaladas a lo largo de la caída
    const ribCount = Math.max(5, Math.round(depthZ / 0.38));
    for (let r = 0; r < ribCount; r++) {
      const rz = -depthZ * 0.46 + (r / Math.max(1, ribCount - 1)) * (depthZ * 0.92);
      parts.push(box(lenX + 0.02, 0.048, 0.075, 0, 0.092, rz, pal.roof));
    }
  } else {
    // 2B) Techo acanalado tipo cobertizo (perfil sinusoidal delgado real a lo largo de Z, extruido en X)
    const waveCount = Math.max(8, Math.round(depthZ * 4.2));
    const amp = 0.026;
    const thick = 0.036;
    const steps = waveCount * 4;
    const shape = new THREE.Shape();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = -depthZ * 0.5 + t * depthZ;
      const sy = Math.sin(t * waveCount * Math.PI * 2) * amp;
      if (i === 0) shape.moveTo(sx, sy + thick);
      else shape.lineTo(sx, sy + thick);
    }
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      const sx = -depthZ * 0.5 + t * depthZ;
      const sy = Math.sin(t * waveCount * Math.PI * 2) * amp;
      shape.lineTo(sx, sy);
    }
    shape.closePath();

    // Extruir a lo largo de +Z y rotar para que las ondas corran paralelas a la caída (eje X)
    const sheet = new THREE.ExtrudeGeometry(shape, { depth: lenX + 0.04, bevelEnabled: false });
    sheet.translate(0, 0, -(lenX + 0.04) * 0.5);
    sheet.rotateY(Math.PI * 0.5);
    sheet.translate(0, 0.032, 0);
    parts.push(colorizeGeometry(sheet, pal.roof));
    sheet.dispose();
  }

  return mergeParts(parts);
}

// -------------------------------------------------------------------------
// Helpers de detalles de fachada (compartidos por piezas sueltas y ensamblador continuo)
// -------------------------------------------------------------------------

function appendWindowAssembly(parts, cx, cy, zFace, w, h, pal, {
  blindDrop = 0.34,
  withShutters = false,
  withFlowerbox = false,
} = {}) {
  const frameT = 0.065;
  const frameD = 0.09;

  // Cristal celeste luminoso (#BDE1FF)
  parts.push(box(w - frameT, h - frameT, 0.04, cx, cy, zFace + 0.01, pal.glass));

  // Persiana enrollable con lamas horizontales en relieve
  if (blindDrop > 0.05) {
    const bw = w - frameT - 0.02;
    const bh = (h - frameT) * Math.min(0.72, blindDrop);
    const topY = cy + (h - frameT) * 0.5;
    const grooveCol = new THREE.Color(pal.blind).multiplyScalar(0.74).getHex();
    const slatPitch = 0.052;
    const slatCount = Math.max(4, Math.round(bh / slatPitch));
    const actualPitch = bh / slatCount;

    parts.push(box(bw, bh, 0.022, cx, topY - bh * 0.5, zFace + 0.026, grooveCol));
    for (let s = 0; s < slatCount; s++) {
      const sy = topY - (s + 0.5) * actualPitch;
      const slat = new THREE.BoxGeometry(bw - 0.008, actualPitch * 0.68, 0.026);
      slat.rotateX(0.24);
      slat.translate(cx, sy, zFace + 0.042);
      parts.push(colorizeGeometry(slat, pal.blind));
      slat.dispose();
    }
    parts.push(box(bw + 0.01, 0.03, 0.04, cx, topY - bh, zFace + 0.046, pal.wood));
  }

  // Marco perimetral completo
  parts.push(box(w + 0.04, frameT, frameD, cx, cy + h * 0.5, zFace + 0.03, pal.frame));
  parts.push(box(w + 0.08, frameT * 1.15, frameD + 0.04, cx, cy - h * 0.5, zFace + 0.045, pal.frame));
  parts.push(box(frameT, h, frameD, cx - w * 0.5, cy, zFace + 0.03, pal.frame));
  parts.push(box(frameT, h, frameD, cx + w * 0.5, cy, zFace + 0.03, pal.frame));

  // Parteluces en cruz
  parts.push(box(0.036, h - frameT, 0.04, cx, cy, zFace + 0.042, pal.frame));
  parts.push(box(w - frameT, 0.036, 0.04, cx, cy - 0.02, zFace + 0.042, pal.frame));

  // Tapaventanas de madera con marco rehundido y 8 lamas horizontales inclinadas
  if (withShutters) {
    const sw = w * 0.46;
    const sh = h + 0.02;
    const shutterDark = new THREE.Color(pal.shutter).multiplyScalar(0.68).getHex();
    const slatCount = 8;

    for (const side of [-1, 1]) {
      const sx = cx + side * (w * 0.5 + sw * 0.5 + 0.035);
      parts.push(box(sw - 0.07, sh - 0.09, 0.032, sx, cy, zFace + 0.038, shutterDark));
      parts.push(box(sw, 0.055, 0.052, sx, cy + sh * 0.5 - 0.027, zFace + 0.048, pal.shutter));
      parts.push(box(sw, 0.055, 0.052, sx, cy - sh * 0.5 + 0.027, zFace + 0.048, pal.shutter));
      parts.push(box(0.05, sh, 0.052, sx - sw * 0.5 + 0.025, cy, zFace + 0.048, pal.shutter));
      parts.push(box(0.05, sh, 0.052, sx + sw * 0.5 - 0.025, cy, zFace + 0.048, pal.shutter));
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

  // Jardinera bajo la ventana
  if (withFlowerbox) {
    const boxY = cy - h * 0.5 - 0.14;
    const bw = w + 0.14;
    parts.push(box(bw, 0.20, 0.22, cx, boxY, zFace + 0.11, pal.wood));
    for (const side of [-1, 1]) {
      parts.push(box(0.07, 0.16, 0.16, cx + side * (bw * 0.34), boxY - 0.15, zFace + 0.08, pal.woodDark));
    }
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

function appendDoorDetail(parts, zFace, pal) {
  const dw = 0.92;
  const dh = 1.94;
  parts.push(box(dw + 0.16, 0.11, 0.12, 0, dh + 0.05, zFace + 0.03, pal.woodDark));
  parts.push(box(0.09, dh + 0.05, 0.11, -dw * 0.5 - 0.035, dh * 0.5, zFace + 0.03, pal.woodDark));
  parts.push(box(0.09, dh + 0.05, 0.11,  dw * 0.5 + 0.035, dh * 0.5, zFace + 0.03, pal.woodDark));
  parts.push(box(dw, dh, 0.06, 0, dh * 0.5, zFace + 0.02, pal.wood));
  for (let p = -1; p <= 1; p++) {
    parts.push(box(0.025, dh - 0.04, 0.02, p * 0.24, dh * 0.5, zFace + 0.052, pal.woodDark));
  }
  parts.push(box(0.42, 0.38, 0.025, 0, dh * 0.72, zFace + 0.052, pal.glass));
  parts.push(box(0.46, 0.04, 0.035, 0, dh * 0.72 + 0.19, zFace + 0.056, pal.frame));
  parts.push(box(0.46, 0.04, 0.035, 0, dh * 0.72 - 0.19, zFace + 0.056, pal.frame));
  parts.push(box(0.06, 0.12, 0.06, dw * 0.34, dh * 0.46, zFace + 0.075, 0xd4b475));
  parts.push(box(dw + 0.34, 0.18, 0.38, 0, 0.09, zFace + 0.18, pal.plinth));
}

function appendArchedDoorDetail(parts, zFace, pal) {
  const dw = 0.94;
  const rectH = 1.48;
  const archR = dw * 0.5;
  const baseY = 0.14;

  const doorShape = new THREE.Shape();
  doorShape.moveTo(-archR, 0);
  doorShape.lineTo(archR, 0);
  doorShape.lineTo(archR, rectH);
  doorShape.absarc(0, rectH, archR, 0, Math.PI, false);
  doorShape.closePath();

  const doorGeo = new THREE.ExtrudeGeometry(doorShape, { depth: 0.065, bevelEnabled: false, curveSegments: 14 });
  doorGeo.translate(0, baseY, zFace + 0.01);
  parts.push(colorizeGeometry(doorGeo, pal.wood));
  doorGeo.dispose();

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

  const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 0.10, bevelEnabled: false, curveSegments: 14 });
  frameGeo.translate(0, baseY, zFace + 0.01);
  parts.push(colorizeGeometry(frameGeo, pal.woodDark));
  frameGeo.dispose();

  // Palos/juntas verticales calculados con la altura exacta del arco en cada X (llegan hasta arriba sin cortarse)
  for (const px of [-0.22, 0, 0.22]) {
    const archHAtX = rectH + Math.sqrt(Math.max(0, archR * archR - px * px)) - 0.015;
    parts.push(box(0.024, archHAtX, 0.022, px, baseY + archHAtX * 0.5, zFace + 0.075, pal.woodDark));
  }
  parts.push(box(dw * 0.94, 0.048, 0.03, 0, 1.18, zFace + 0.078, pal.woodDark));
  parts.push(box(0.055, 0.14, 0.06, 0.30, 1.02, zFace + 0.09, 0xd8b876));
  parts.push(box(dw + 0.38, 0.18, 0.40, 0, 0.09, zFace + 0.18, pal.plinth));
}

function appendArchedWindowDetail(parts, zFace, pal) {
  const { H } = KIT_SPEC;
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

  const glassGeo = new THREE.ExtrudeGeometry(glassShape, { depth: 0.04, bevelEnabled: false, curveSegments: 14 });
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

  const fGeo = new THREE.ExtrudeGeometry(fShape, { depth: 0.09, bevelEnabled: false, curveSegments: 14 });
  fGeo.translate(0, baseY, zFace + 0.01);
  parts.push(colorizeGeometry(fGeo, pal.frame));
  fGeo.dispose();

  parts.push(box(0.036, rectH + r, 0.04, 0, baseY + (rectH + r) * 0.5, zFace + 0.05, pal.frame));
  parts.push(box(ww, 0.036, 0.04, 0, baseY + rectH, zFace + 0.05, pal.frame));
  parts.push(box(ww + 0.22, 0.075, 0.16, 0, baseY - 0.02, zFace + 0.06, pal.wood));
}

function appendTimberFrameDetail(parts, zFace, pal, hasPlinth = true) {
  const { U, H } = KIT_SPEC;
  const midY = H * 0.52;
  const topY = H - 0.12;
  const botY = hasPlinth ? 0.28 : 0.02;

  // Viga horizontal intermedia exactamente contenida en [-U/2, +U/2] sin sobresalir
  parts.push(box(U, 0.11, 0.06, 0, midY, zFace + 0.025, pal.wood));
  // Poste vertical central conectado limpiamente desde el zócalo hasta la viga superior
  parts.push(box(0.11, topY - botY + 0.08, 0.06, 0, (topY + botY) * 0.5, zFace + 0.025, pal.wood));

  // Dos riostras diagonales encastradas punto-a-punto (del travesaño horizontal a la viga superior + poste central)
  parts.push(beam2D(-U * 0.44, midY, 0, topY, zFace + 0.025, 0.10, 0.055, pal.wood, 0.04));
  parts.push(beam2D( U * 0.44, midY, 0, topY, zFace + 0.025, 0.10, 0.055, pal.wood, 0.04));
}

function appendWoodPlanksDetail(parts, zFace, pal) {
  const { U, H } = KIT_SPEC;
  const plankCount = 9;
  const pw = U / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const px = -U * 0.5 + (i + 0.5) * pw;
    const col = i % 2 === 0 ? pal.plank : pal.wood;
    parts.push(box(pw - 0.016, H - 0.16, 0.045, px, H * 0.5, zFace + 0.02, col));
  }
}

/**
 * Construye únicamente el detalle de fachada (puerta, ventana, tapaventanas, entramado, tablones)
 * montado en z = 0 para acoplarse sobre el casco continuo de estuco en ModularAssembler.js
 * sin generar líneas de costura verticales entre módulos vecinos.
 */
export function buildFacadeDetail(type, palette = DEFAULT_KIT_PALETTE, {
  hasPlinth = true,
  blindDrop = 0.34,
  flowerbox = true,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { H } = KIT_SPEC;
  const parts = [];

  if (type === 'door') {
    appendDoorDetail(parts, 0, pal);
  } else if (type === 'arched_door') {
    appendArchedDoorDetail(parts, 0, pal);
  } else if (type === 'arched_window') {
    appendArchedWindowDetail(parts, 0, pal);
  } else if (type === 'timber') {
    appendTimberFrameDetail(parts, 0, pal, hasPlinth);
  } else if (type === 'planks') {
    appendWoodPlanksDetail(parts, 0, pal);
  } else if (type === 'shutter') {
    appendWindowAssembly(parts, 0, H * 0.55, 0, 0.78, 0.96, pal, {
      blindDrop,
      withShutters: true,
      withFlowerbox: flowerbox,
    });
  } else if (type === 'window') {
    appendWindowAssembly(parts, 0, H * 0.54, 0, 0.86, 1.02, pal, {
      blindDrop,
      withShutters: false,
      withFlowerbox: false,
    });
  }

  if (parts.length === 0) return null;
  return mergeParts(parts);
}

// =========================================================================
// 1. PIEZAS MODULARES INDIVIDUALES DE MUROS Y PILARES
// =========================================================================

function buildBaseWallParts(pal, hasPlinth) {
  const { U, H, T, OVERLAP } = KIT_SPEC;
  const parts = [
    box(U + OVERLAP, H + OVERLAP, T, 0, H * 0.5, 0, pal.wall),
    box(U + OVERLAP, 0.14, T + 0.04, 0, H - 0.07, 0, pal.wood),
  ];
  if (hasPlinth) {
    parts.push(box(U + OVERLAP, 0.30, T + 0.04, 0, 0.15, 0, pal.plinth));
  }
  return parts;
}

export function buildWallSolid(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  return mergeParts(buildBaseWallParts(pal, hasPlinth));
}

export function buildWallWindow(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true, blindDrop = 0.36 } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendWindowAssembly(parts, 0, KIT_SPEC.H * 0.54, KIT_SPEC.T * 0.5, 0.86, 1.02, pal, { blindDrop });
  return mergeParts(parts);
}

export function buildWallWindowShutter(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true, flowerbox = true, blindDrop = 0.28 } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendWindowAssembly(parts, 0, KIT_SPEC.H * 0.55, KIT_SPEC.T * 0.5, 0.78, 0.96, pal, {
    blindDrop,
    withShutters: true,
    withFlowerbox: flowerbox,
  });
  return mergeParts(parts);
}

export function buildWallDoor(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendDoorDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallTimberFrame(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendTimberFrameDetail(parts, KIT_SPEC.T * 0.5, pal, hasPlinth);
  return mergeParts(parts);
}

export function buildWallArchedDoor(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendArchedDoorDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallArchedWindow(palette = DEFAULT_KIT_PALETTE, { hasPlinth = false } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendArchedWindowDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildWallWoodPlanks(palette = DEFAULT_KIT_PALETTE, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = buildBaseWallParts(pal, hasPlinth);
  appendWoodPlanksDetail(parts, KIT_SPEC.T * 0.5, pal);
  return mergeParts(parts);
}

export function buildCornerPost(palette = DEFAULT_KIT_PALETTE, height = KIT_SPEC.H, { hasPlinth = true } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { T, OVERLAP } = KIT_SPEC;
  const w = T + 0.08;
  const parts = [box(w, height + OVERLAP, w, 0, height * 0.5, 0, pal.wood)];
  if (hasPlinth) {
    parts.push(box(w + 0.05, 0.32, w + 0.05, 0, 0.16, 0, pal.plinth));
  }
  return mergeParts(parts);
}

export function buildFoundationCell(palette = DEFAULT_KIT_PALETTE, cols = 1, rows = 1) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, FOUNDATION_DEPTH } = KIT_SPEC;
  const w = cols * U + T + 0.06;
  const d = rows * U + T + 0.06;
  const h = FOUNDATION_DEPTH + 0.14;
  return box(w, h, d, 0, 0.14 - h * 0.5, 0, pal.plinth);
}

// =========================================================================
// 2. PIEZAS MODULARES DE TECHOS (ACANALADO COBERTIZO O TEJAS + MARGEN MADERA)
// =========================================================================

/**
 * Techo a dos aguas hermético con estilo 'corrugated' (como el cobertizo) o 'tiles' (tejas)
 * y margen inferior de madera debajo de ambos faldones.
 */
export function buildRoofGable(spanCols = 2, depthRows = 2, palette = DEFAULT_KIT_PALETTE, {
  ridgeHeight = null,
  roofStyle = 'corrugated',
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, EAVE, OVERLAP } = KIT_SPEC;
  const parts = [];

  const bodyW = spanCols * U + T;
  const bodyD = depthRows * U + T;
  const halfW = bodyW * 0.5;
  const halfD = bodyD * 0.5;
  const peakH = ridgeHeight ?? (0.95 + spanCols * 0.42);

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

  // 2) Dos faldones acanalados o de tejas con margen inferior de madera
  const run = halfW + EAVE;
  const rise = peakH + (EAVE * peakH) / halfW;
  const slopeLen = Math.hypot(run, rise) + 0.06;
  const slopeAngle = Math.atan2(peakH, halfW);
  const roofDepth = bodyD + EAVE * 2.0;

  for (const side of [-1, 1]) {
    const panel = buildRoofSlopePanel(slopeLen, roofDepth, pal, roofStyle);
    const midX = side * (run * 0.5 - 0.02);
    const midY = peakH - rise * 0.5 + 0.02;
    const nx = side * Math.sin(slopeAngle);
    const ny = Math.cos(slopeAngle);
    panel.rotateZ(-side * slopeAngle);
    panel.translate(midX + nx * 0.06, midY + ny * 0.06, 0);
    parts.push(panel);
  }

  // 3) Viga de cumbrera de madera/teja sellando el vértice superior
  parts.push(box(0.24, 0.18, roofDepth + 0.04, 0, peakH + 0.09, 0, pal.roofTrim));

  return mergeParts(parts);
}

/**
 * Techo piramidal a 4 aguas con margen inferior de madera y estilo acanalado o tejas.
 */
export function buildRoofPyramid(spanCols = 1, depthRows = 1, palette = DEFAULT_KIT_PALETTE, {
  peakHeight = 1.65,
  roofStyle = 'corrugated',
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, EAVE, OVERLAP } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + T + EAVE * 2.0;
  const d = depthRows * U + T + EAVE * 2.0;

  // Margen inferior continuo de madera bajo el alero
  parts.push(box(w - 0.06, 0.12 + OVERLAP, d - 0.06, 0, 0.04, 0, pal.roofUnder || pal.roofTrim));

  if (roofStyle === 'snowy') {
    const snowCol = pal.snow || 0xf0f6fc;
    const snowShade = pal.snowShade || 0xd5e4f4;
    const slateCol = pal.roofSlate || 0x526174;
    const steepH = peakHeight + 0.25;

    // Base de pizarra oscura asomando levemente por el alero
    const basePyr = new THREE.ConeGeometry(Math.SQRT1_2, steepH, 4, 1);
    basePyr.rotateY(Math.PI * 0.25);
    basePyr.scale(w, 1, d);
    basePyr.translate(0, steepH * 0.5 + 0.07, 0);
    parts.push(colorizeGeometry(basePyr, slateCol));
    basePyr.dispose();

    // Grueso manto de nieve piramidal cubriendo las 4 aguas
    const snowPyr = new THREE.ConeGeometry(Math.SQRT1_2, steepH + 0.08, 4, 1);
    snowPyr.rotateY(Math.PI * 0.25);
    snowPyr.scale(w + 0.06, 1, d + 0.06);
    snowPyr.translate(0, (steepH + 0.08) * 0.5 + 0.16, 0);
    parts.push(colorizeGeometry(snowPyr, snowCol));
    snowPyr.dispose();

    // 4 bordes redondeados de nieve colgando en los 4 aleros
    for (const sz of [-1, 1]) {
      const driftZ = new THREE.CylinderGeometry(0.09, 0.09, w + 0.08, 8);
      driftZ.rotateZ(Math.PI * 0.5);
      driftZ.translate(0, 0.14, sz * (d * 0.5 + 0.02));
      parts.push(colorizeGeometry(driftZ, snowShade));
      driftZ.dispose();
    }
    for (const sx of [-1, 1]) {
      const driftX = new THREE.CylinderGeometry(0.09, 0.09, d + 0.08, 8);
      driftX.rotateX(Math.PI * 0.5);
      driftX.translate(sx * (w * 0.5 + 0.02), 0.14, 0);
      parts.push(colorizeGeometry(driftX, snowShade));
      driftX.dispose();
    }

    // Copete de nieve redondeado en la cúspide
    const cap = new THREE.IcosahedronGeometry(0.18, 1);
    cap.scale(1.1, 0.85, 1.1);
    cap.translate(0, steepH + 0.22, 0);
    parts.push(colorizeGeometry(cap, snowCol));
    cap.dispose();

    return mergeParts(parts);
  }

  // Pirámide base
  const pyr = new THREE.ConeGeometry(Math.SQRT1_2, peakHeight, 4, 1);
  pyr.rotateY(Math.PI * 0.25);
  pyr.scale(w, 1, d);
  pyr.translate(0, peakHeight * 0.5 + 0.08, 0);
  parts.push(colorizeGeometry(pyr, pal.roof));
  pyr.dispose();

  // Relieve de acanalado o tejas escalonadas en las 4 caras
  const steps = roofStyle === 'tiles' ? 5 : 4;
  const trimCol = new THREE.Color(pal.roof).multiplyScalar(0.86).getHex();
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const rw = w * (1 - t) + 0.05;
    const rd = d * (1 - t) + 0.05;
    const ry = 0.08 + t * peakHeight;
    parts.push(box(rw, 0.045, rd, 0, ry, 0, trimCol));
  }

  // Remate superior de madera
  parts.push(box(0.22, 0.22, 0.22, 0, peakHeight + 0.14, 0, pal.roofTrim));
  return mergeParts(parts);
}

/**
 * Techo inclinado de 1 agua (estilo cobertizo o tejas) con margen de madera debajo.
 */
export function buildZincShedRoof(spanCols = 1, depthRows = 1, palette = DEFAULT_KIT_PALETTE, {
  roofStyle = 'corrugated',
  useZincColor = true,
} = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const roofPal = useZincColor ? { ...pal, roof: pal.zinc } : pal;
  const { U, T, EAVE } = KIT_SPEC;
  const w = spanCols * U + T + EAVE * 1.4;
  const d = depthRows * U + T + EAVE * 1.6;
  const pitch = 0.24;

  // buildRoofSlopePanel tiene caída en X y ancho en Z; rotamos 90° en Y para caída hacia +Z
  const panel = buildRoofSlopePanel(d, w, roofPal, roofStyle);
  panel.rotateY(-Math.PI * 0.5);
  panel.rotateX(pitch);
  panel.translate(0, 0.26, 0.04);
  return panel;
}

export function buildRoofFlatTerrace(cols = 2, rows = 2, palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, T, OVERLAP } = KIT_SPEC;
  const parts = [];

  const w = cols * U + T + 0.08;
  const d = rows * U + T + 0.08;
  const paraH = 0.56;
  const paraT = 0.22;

  parts.push(box(w, 0.22 + OVERLAP, d, 0, 0.11 - OVERLAP * 0.5, 0, pal.roofTrim));
  parts.push(box(w, paraH, paraT, 0, 0.16 + paraH * 0.5,  d * 0.5 - paraT * 0.5, pal.wall));
  parts.push(box(w, paraH, paraT, 0, 0.16 + paraH * 0.5, -d * 0.5 + paraT * 0.5, pal.wall));
  parts.push(box(paraT, paraH, d - paraT * 2 + 0.04,  w * 0.5 - paraT * 0.5, 0.16 + paraH * 0.5, 0, pal.wall));
  parts.push(box(paraT, paraH, d - paraT * 2 + 0.04, -w * 0.5 + paraT * 0.5, 0.16 + paraH * 0.5, 0, pal.wall));

  const capY = 0.16 + paraH + 0.04;
  parts.push(box(w + 0.08, 0.09, paraT + 0.08, 0, capY,  d * 0.5 - paraT * 0.5, pal.plinth));
  parts.push(box(w + 0.08, 0.09, paraT + 0.08, 0, capY, -d * 0.5 + paraT * 0.5, pal.plinth));
  parts.push(box(paraT + 0.08, 0.09, d + 0.08,  w * 0.5 - paraT * 0.5, capY, 0, pal.plinth));
  parts.push(box(paraT + 0.08, 0.09, d + 0.08, -w * 0.5 + paraT * 0.5, capY, 0, pal.plinth));
  return mergeParts(parts);
}

// =========================================================================
// 3. ANEXOS MODULARES (ACOPLABLES CON ENCASTRE Y TEJADO A JUEGO)
// =========================================================================

export function buildRoofDormer(palette = DEFAULT_KIT_PALETTE, { roofStyle = 'corrugated' } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const parts = [];
  const w = 1.06;
  const h = 0.96;
  const depth = 1.45;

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

  const eave = 0.18;
  const slopeAngle = Math.atan2(h * 0.35, w * 0.5);
  const slopeLen = Math.hypot(w * 0.5 + eave, h * 0.35 + eave * 0.7) + 0.04;
  for (const side of [-1, 1]) {
    const panel = buildRoofSlopePanel(slopeLen, depth + 0.24, pal, roofStyle);
    panel.rotateZ(-side * slopeAngle);
    panel.translate(side * (w * 0.28 + 0.04), h * 0.84, -depth * 0.18 + 0.06);
    parts.push(panel);
  }
  parts.push(box(0.14, 0.12, depth + 0.26, 0, h + 0.04, -depth * 0.18 + 0.06, pal.roofTrim));

  appendWindowAssembly(parts, 0, h * 0.36, depth * 0.32, 0.56, 0.52, pal, { blindDrop: 0.30 });
  return mergeParts(parts);
}

export function buildPorchBay(palette = DEFAULT_KIT_PALETTE, spanCols = 1, { roofStyle = 'corrugated' } = {}) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, H, EMBED } = KIT_SPEC;
  const parts = [];

  const w = spanCols * U + 0.12;
  const d = 1.55;
  const deckH = 0.22;
  const postH = H - 0.58;

  parts.push(box(w, deckH, d + EMBED, 0, deckH * 0.5, (d - EMBED) * 0.5, pal.wood));
  parts.push(box(w - 0.08, 0.80, d - 0.04, 0, -0.40, d * 0.5, pal.plinth));

  const postCount = spanCols + 1;
  for (let i = 0; i < postCount; i++) {
    const px = -w * 0.5 + 0.14 + (i / (postCount - 1)) * (w - 0.28);
    parts.push(box(0.14, postH, 0.14, px, deckH + postH * 0.5, d - 0.14, pal.wood));
    parts.push(box(0.20, 0.16, 0.20, px, deckH + 0.08, d - 0.14, pal.plinth));
  }

  parts.push(box(w, 0.14, 0.14, 0, deckH + postH, d - 0.14, pal.woodDark));

  // Techo del porche acanalado o de tejas con margen inferior de madera
  const roofSlope = 0.24;
  const roofD = d + EMBED + 0.28;
  const panel = buildRoofSlopePanel(roofD, w + 0.22, pal, roofStyle);
  panel.rotateY(-Math.PI * 0.5);
  panel.rotateX(roofSlope);
  panel.translate(0, deckH + postH + 0.24, (d - EMBED) * 0.5 + 0.08);
  parts.push(panel);

  return mergeParts(parts);
}

export function buildChimney(palette = DEFAULT_KIT_PALETTE, height = 1.85) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  return mergeParts([
    box(0.58, height + 0.45, 0.58, 0, (height - 0.45) * 0.5, 0, pal.wall),
    box(0.68, 0.14, 0.68, 0, height - 0.04, 0, pal.plinth),
    box(0.42, 0.12, 0.42, 0, height + 0.05, 0, 0x2e2a26),
    box(0.66, 0.07, 0.66, 0, height + 0.28, 0, pal.roof),
    box(0.06, 0.22, 0.06, -0.22, height + 0.16, -0.22, pal.woodDark),
    box(0.06, 0.22, 0.06,  0.22, height + 0.16, -0.22, pal.woodDark),
    box(0.06, 0.22, 0.06, -0.22, height + 0.16,  0.22, pal.woodDark),
    box(0.06, 0.22, 0.06,  0.22, height + 0.16,  0.22, pal.woodDark),
  ]);
}

export function buildExternalChimney(palette = DEFAULT_KIT_PALETTE, floors = 2) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { H, EMBED } = KIT_SPEC;
  const totalH = floors * H + 1.35;
  return mergeParts([
    box(0.84, H * 0.72 + 0.80, 0.58 + EMBED, 0, (H * 0.72 - 0.80) * 0.5, (0.58 - EMBED) * 0.5, pal.plinth),
    box(0.62, totalH - H * 0.65, 0.46 + EMBED, 0, H * 0.65 + (totalH - H * 0.65) * 0.5, (0.46 - EMBED) * 0.5, pal.wall),
    box(0.74, 0.13, 0.58, 0, totalH + 0.04, 0.23, pal.plinth),
    box(0.42, 0.12, 0.34, 0, totalH + 0.12, 0.23, 0x2e2a26),
    box(0.72, 0.07, 0.56, 0, totalH + 0.34, 0.23, pal.roof),
    box(0.05, 0.22, 0.05, -0.24, totalH + 0.22, 0.06, pal.woodDark),
    box(0.05, 0.22, 0.05,  0.24, totalH + 0.22, 0.06, pal.woodDark),
    box(0.05, 0.22, 0.05, -0.24, totalH + 0.22, 0.40, pal.woodDark),
    box(0.05, 0.22, 0.05,  0.24, totalH + 0.22, 0.40, pal.woodDark),
  ]);
}

export function buildBalcony(palette = DEFAULT_KIT_PALETTE) {
  const pal = { ...DEFAULT_KIT_PALETTE, ...palette };
  const { U, EMBED } = KIT_SPEC;
  const parts = [];
  const w = U - 0.14;
  const d = 1.05;
  const railH = 0.88;

  parts.push(box(w, 0.14, d + EMBED, 0, 0.07, (d - EMBED) * 0.5, pal.wood));
  for (const side of [-1, 1]) {
    const mx = side * (w * 0.38);
    parts.push(box(0.12, 0.42, 0.14, mx, -0.20, 0.06, pal.woodDark));
    const strut = new THREE.BoxGeometry(0.10, 0.10, 0.82);
    strut.rotateX(0.48);
    strut.translate(mx, -0.18, 0.42);
    parts.push(colorizeGeometry(strut, pal.woodDark));
    strut.dispose();
  }
  for (const side of [-1, 1]) {
    parts.push(box(0.09, railH, 0.09, side * (w * 0.5 - 0.05), 0.14 + railH * 0.5, d - 0.05, pal.woodDark));
    parts.push(box(0.08, 0.07, d + EMBED, side * (w * 0.5 - 0.05), 0.14 + railH, (d - EMBED) * 0.5, pal.woodDark));
  }
  parts.push(box(w, 0.08, 0.09, 0, 0.14 + railH, d - 0.05, pal.woodDark));

  const balusters = 5;
  for (let i = 0; i < balusters; i++) {
    const bx = -w * 0.36 + (i / (balusters - 1)) * (w * 0.72);
    parts.push(box(0.055, railH - 0.06, 0.055, bx, 0.14 + railH * 0.5, d - 0.05, pal.wood));
  }
  return mergeParts(parts);
}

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
    parts.push(box(w, h + 0.35, stepD + 0.02, 0, (h - 0.35) * 0.5, z, pal.plinth));
    parts.push(box(w + 0.04, 0.045, stepD + 0.04, 0, h + 0.02, z, pal.wood));
  }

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
