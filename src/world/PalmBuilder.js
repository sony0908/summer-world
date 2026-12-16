import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Construye una hoja de palmera estilizada (pala puntiaguda con pliegue central en V y leve arco)
 * que captura la luz en facetas limpias al estilo de la referencia.
 */
function makeStylizedBlade(len, width, arch, droop, crease, color) {
  // Eje +X = largo de la hoja, +Y = arriba, Z = ancho
  const x1 = len * 0.34;
  const x2 = len * 0.70;
  const y1 = arch * 0.72;
  const y2 = arch * 0.55 - droop * 0.32;
  const yTip = arch * 0.15 - droop;

  const w0 = width * 0.18;
  const w1 = width * 0.50;
  const w2 = width * 0.36;

  // Vértices con nervio central ligeramente elevado (pliegue en V) para contraste de luz
  const verts = [
    // Base (0, 1, 2)
    0, 0, -w0,
    0, crease * 0.4, 0,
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
    // Cara inferior (doble cara con normales opuestas)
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
 * Construye un tronco esbelto y continuo en curva S suave (estilo palmera costera estilizada).
 */
function buildSlenderCurvedTrunk(height, bendDir, bendAmt, rBase, rTop, color) {
  const rings = 12;
  const segs = 7;
  const cosB = Math.cos(bendDir);
  const sinB = Math.sin(bendDir);
  // Pequeña contra-curva lateral para naturalidad
  const perpX = -sinB;
  const perpZ = cosB;

  const pts = [];
  const radii = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = -0.18 + t * (height + 0.18);
    // Curva elegante en arco/S esbelta
    const primary = Math.sin(t * Math.PI * 0.85) * bendAmt * 0.55 + Math.pow(t, 1.75) * bendAmt * 0.72;
    const subtleS = Math.sin(t * Math.PI * 1.3) * bendAmt * 0.14;
    pts.push(new THREE.Vector3(
      cosB * primary + perpX * subtleS,
      y,
      sinB * primary + perpZ * subtleS,
    ));
    const flare = 1.0 + 0.25 * Math.pow(1.0 - t, 3.5);
    radii.push((rBase * (1.0 - t) + rTop * t) * flare);
  }

  const pos = [];
  const idx = [];
  const tangent = new THREE.Vector3();
  const prevT = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i === 0) {
      tangent.subVectors(pts[1], p).normalize();
      const ref = Math.abs(tangent.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      normal.crossVectors(ref, tangent).normalize();
    } else {
      tangent.subVectors(
        i === pts.length - 1 ? p : pts[i + 1],
        pts[i - 1],
      ).normalize();
      quat.setFromUnitVectors(prevT, tangent);
      normal.applyQuaternion(quat);
      normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
    }
    binormal.crossVectors(tangent, normal).normalize();
    prevT.copy(tangent);

    const r = radii[i];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(
        p.x + (normal.x * ca + binormal.x * sa) * r,
        p.y + (normal.y * ca + binormal.y * sa) * r,
        p.z + (normal.z * ca + binormal.z * sa) * r,
      );
    }
  }

  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      const a = i * segs + s;
      const b = i * segs + sn;
      const c = (i + 1) * segs + s;
      const d = (i + 1) * segs + sn;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const out = colorizeGeometry(geo, color);
  geo.dispose();
  return { geometry: out, topPos: pts[pts.length - 1] };
}

/**
 * Palmera costera estilizada:
 * - Tronco alto, fino y elegantemente curvado en marrón cálido.
 * - Corona compacta y frondosa tipo roseta/estrella de ~54 hojas puntiagudas anchas
 *   que irradian en todas direcciones con tonos verde oliva cálido a verde bosque profundo.
 */
export function buildPalmTreeGeometry(seed = 202) {
  const rand = mulberry32(seed);
  const parts = [];

  const trunkColor = 0x7d6149;
  const nutColor = 0x5c4432;

  // Paleta verde oliva soleado -> verde medio -> verde sombra profundo (igual a la referencia)
  const leafPaletteTop = [0x6c9430, 0x598226, 0x4b7420];
  const leafPaletteMid = [0x4c7420, 0x3c6219, 0x305415];
  const leafPaletteLow = [0x2c4e14, 0x223f10, 0x1a330c];

  const height = 6.2 + rand() * 1.5;
  const bendDir = rand() * Math.PI * 2;
  const bendAmt = 0.65 + rand() * 0.70;
  const rBase = 0.16 + rand() * 0.03;
  const rTop = 0.08 + rand() * 0.018;

  const { geometry: trunkGeo, topPos } = buildSlenderCurvedTrunk(
    height, bendDir, bendAmt, rBase, rTop, trunkColor,
  );
  parts.push(trunkGeo);

  // Pequeños cocos/frutos discretos justo debajo de la corona
  for (let n = 0; n < 3; n++) {
    const a = (n / 3) * Math.PI * 2 + rand() * 0.6;
    const nut = new THREE.IcosahedronGeometry(0.11, 0);
    nut.translate(
      topPos.x + Math.cos(a) * 0.11,
      topPos.y - 0.14,
      topPos.z + Math.sin(a) * 0.11,
    );
    parts.push(colorizeGeometry(nut, nutColor));
    nut.dispose();
  }

  // Corona frondosa en 4 niveles esféricos de hojas anchas puntiagudas irradiando en 3D
  const crownCenter = new THREE.Vector3(topPos.x, topPos.y + 0.18, topPos.z);
  const layers = [
    // Nivel superior (penacho erguido soleado)
    { count: 10, pitchMin: 0.72, pitchMax: 1.28, lenMin: 1.15, lenMax: 1.55, wMin: 0.36, wMax: 0.48, droop: 0.14, yOff: 0.24, palette: leafPaletteTop },
    // Nivel medio-alto (estrella superior)
    { count: 16, pitchMin: 0.22, pitchMax: 0.68, lenMin: 1.38, lenMax: 1.85, wMin: 0.40, wMax: 0.56, droop: 0.26, yOff: 0.14, palette: leafPaletteTop },
    // Nivel ecuatorial (más ancho y abundante)
    { count: 18, pitchMin: -0.24, pitchMax: 0.24, lenMin: 1.42, lenMax: 1.92, wMin: 0.42, wMax: 0.58, droop: 0.38, yOff: 0.0, palette: leafPaletteMid },
    // Nivel inferior (hojas colgantes en sombra)
    { count: 12, pitchMin: -0.78, pitchMax: -0.26, lenMin: 1.18, lenMax: 1.62, wMin: 0.36, wMax: 0.50, droop: 0.42, yOff: -0.14, palette: leafPaletteLow },
  ];

  for (const layer of layers) {
    const phase = rand() * Math.PI * 2;
    for (let i = 0; i < layer.count; i++) {
      const yaw = phase + (i / layer.count) * Math.PI * 2 + (rand() - 0.5) * 0.34;
      const pitch = layer.pitchMin + rand() * (layer.pitchMax - layer.pitchMin);
      const len = layer.lenMin + rand() * (layer.lenMax - layer.lenMin);
      const width = layer.wMin + rand() * (layer.wMax - layer.wMin);
      const arch = 0.16 + rand() * 0.16;
      const droop = layer.droop * (0.75 + rand() * 0.5);
      const crease = 0.06 + rand() * 0.04;
      const color = layer.palette[Math.floor(rand() * layer.palette.length)];

      const blade = makeStylizedBlade(len, width, arch, droop, crease, color);

      // Leve giro longitudinal para que las hojas no sean planas ni simétricas
      blade.rotateX((rand() - 0.5) * 0.48);
      // Inclinación vertical (pitch alrededor de Z, porque la hoja apunta a +X)
      blade.rotateZ(pitch);
      // Orientación radial alrededor del tronco
      blade.rotateY(yaw);

      blade.translate(
        crownCenter.x + (rand() - 0.5) * 0.10,
        crownCenter.y + layer.yOff + (rand() - 0.5) * 0.10,
        crownCenter.z + (rand() - 0.5) * 0.10,
      );
      parts.push(blade);
    }
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
