import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { SURFACE_COLORS } from '../core/palette.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Crea una esfera geodésica indexada (detail = 2 -> 162 vértices, 320 triángulos).
 * Al ser indexada, permite calcular normales suaves sin aristas triangulares visibles.
 */
function createIndexedUnitSphere(detail = 2) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  });

  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let d = 0; d < detail; d++) {
    const midCache = new Map();
    const getMid = (i1, i2) => {
      const key = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
      if (midCache.has(key)) return midCache.get(key);
      const v1 = verts[i1];
      const v2 = verts[i2];
      const mx = (v1[0] + v2[0]) * 0.5;
      const my = (v1[1] + v2[1]) * 0.5;
      const mz = (v1[2] + v2[2]) * 0.5;
      const l = Math.hypot(mx, my, mz) || 1;
      const idx = verts.length;
      verts.push([mx / l, my / l, mz / l]);
      midCache.set(key, idx);
      return idx;
    };

    const nextFaces = [];
    for (const [a, b, c] of faces) {
      const ab = getMid(a, b);
      const bc = getMid(b, c);
      const ca = getMid(c, a);
      nextFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = nextFaces;
  }

  return { verts, faces };
}

const UNIT_SPHERE = createIndexedUnitSphere(2);

/**
 * Genera 7 a 9 planos de corte distribuidos orgánicamente para esculpir una roca
 * estilo Houdini / Summer Afternoon: caras amplias y suaves con bordes biselados.
 */
function createSculptPlanes(rand) {
  const planes = [];

  // 1) Corte superior amplio (lomo ligeramente inclinado de la roca)
  const topTiltX = (rand() - 0.5) * 0.45;
  const topTiltZ = (rand() - 0.5) * 0.45;
  const topLen = Math.hypot(topTiltX, 1, topTiltZ);
  planes.push({
    nx: topTiltX / topLen,
    ny: 1 / topLen,
    nz: topTiltZ / topLen,
    d: 0.62 + rand() * 0.16,
  });

  // 2) Corte inferior plano para asentar la roca en el suelo
  planes.push({ nx: 0, ny: -1, nz: 0, d: 0.52 + rand() * 0.10 });

  // 3) 5 a 7 cortes laterales amplios alrededor del perímetro
  const sideCount = 5 + Math.floor(rand() * 3);
  const baseAngle = rand() * Math.PI * 2;
  for (let i = 0; i < sideCount; i++) {
    const ang = baseAngle + (i / sideCount) * Math.PI * 2 + (rand() - 0.5) * 0.42;
    const elev = (rand() - 0.35) * 0.52;
    const cosE = Math.cos(elev);
    planes.push({
      nx: Math.cos(ang) * cosE,
      ny: Math.sin(elev),
      nz: Math.sin(ang) * cosE,
      d: 0.60 + rand() * 0.24,
    });
  }

  return planes;
}

/**
 * Construye una sola BufferGeometry indexada combinada con todas las rocas.
 * Usa normales suaves por vértice para eliminar por completo las aristas triangulares.
 */
export function buildRocksGeometry(seed, noise, getHeight) {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;
  const palettes = SURFACE_COLORS.rockPalettes;

  const instances = [];

  // 1) Grupos naturales de rocas (1 bloque principal + 1..2 acompañantes)
  const clusterCount = 22;
  for (let c = 0; c < clusterCount; c++) {
    let cx = 0;
    let cz = 0;
    let tries = 0;
    do {
      const ang = rand() * Math.PI * 2;
      const rad = 8 + Math.sqrt(rand()) * (playRadius - 10);
      cx = Math.cos(ang) * rad;
      cz = Math.sin(ang) * rad;
      tries++;
    } while (Math.hypot(cx - spawnX, cz - spawnZ) < 6.5 && tries < 20);

    const mainScale = 1.35 + rand() * 2.1;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x: cx,
      z: cz,
      sx: mainScale * (1.05 + rand() * 0.45),
      sy: mainScale * (0.72 + rand() * 0.36),
      sz: mainScale * (0.95 + rand() * 0.42),
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
      planes: createSculptPlanes(rand),
    });

    const subCount = 1 + Math.floor(rand() * 2);
    for (let s = 0; s < subCount; s++) {
      const sa = rand() * Math.PI * 2;
      const sd = mainScale * (1.05 + rand() * 1.45);
      const sc = mainScale * (0.34 + rand() * 0.40);
      instances.push({
        x: cx + Math.cos(sa) * sd,
        z: cz + Math.sin(sa) * sd,
        sx: sc * (1.05 + rand() * 0.40),
        sy: sc * (0.68 + rand() * 0.34),
        sz: sc * (0.95 + rand() * 0.40),
        rotY: rand() * Math.PI * 2,
        color,
        seed: rand() * 100,
        planes: createSculptPlanes(rand),
      });
    }
  }

  // 2) Piedras medianas/pequeñas solitarias (como en la captura de Summer Afternoon)
  for (let i = 0; i < 28; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 5 + Math.sqrt(rand()) * (playRadius - 6);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.hypot(x - spawnX, z - spawnZ) < 4.5) continue;

    const sc = 0.45 + rand() * 0.85;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x,
      z,
      sx: sc * (1.05 + rand() * 0.45),
      sy: sc * (0.66 + rand() * 0.34),
      sz: sc * (0.92 + rand() * 0.42),
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
      planes: createSculptPlanes(rand),
    });
  }

  const vertsPerRock = UNIT_SPHERE.verts.length;
  const indicesPerRock = UNIT_SPHERE.faces.length * 3;
  const totalVerts = instances.length * vertsPerRock;
  const totalIndices = instances.length * indicesPerRock;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  const bevel = 0.22; // Bisel suave entre planos para bordes redondeados

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const groundY = getHeight(inst.x, inst.z);
    const baseY = groundY + inst.sy * 0.24;
    const cosR = Math.cos(inst.rotY);
    const sinR = Math.sin(inst.rotY);
    const vOffset = i * vertsPerRock;
    const iOffset = i * indicesPerRock;

    // 1) Esculpir vértices aplicando cortes suaves por planos + leve variación orgánica
    const localPts = new Array(vertsPerRock);
    for (let v = 0; v < vertsPerRock; v++) {
      let px = UNIT_SPHERE.verts[v][0];
      let py = UNIT_SPHERE.verts[v][1];
      let pz = UNIT_SPHERE.verts[v][2];

      // Dos pasadas suaves de recorte por planos para caras planas amplias y esquinas redondeadas
      for (let pass = 0; pass < 2; pass++) {
        for (let p = 0; p < inst.planes.length; p++) {
          const pl = inst.planes[p];
          const proj = px * pl.nx + py * pl.ny + pz * pl.nz;
          const start = pl.d - bevel;
          if (proj > start) {
            const excess = proj - start;
            const clamped = start + bevel * (1.0 - Math.exp(-excess / bevel));
            const pull = proj - clamped;
            px -= pl.nx * pull;
            py -= pl.ny * pull;
            pz -= pl.nz * pull;
          }
        }
      }

      // Mínima organicidad sin romper la limpieza de las caras
      const n = noise.noise3D(px * 1.2 + inst.seed, py * 1.2 - inst.seed * 0.4, pz * 1.2 + inst.seed * 0.2);
      const organic = 1.0 + n * 0.045;
      const lx = px * organic * inst.sx;
      const ly = py * organic * inst.sy;
      const lz = pz * organic * inst.sz;

      const rx = lx * cosR - lz * sinR;
      const rz = lx * sinR + lz * cosR;
      const wx = inst.x + rx;
      const wy = baseY + ly;
      const wz = inst.z + rz;

      localPts[v] = [wx, wy, wz];
      const p3 = (vOffset + v) * 3;
      positions[p3] = wx;
      positions[p3 + 1] = wy;
      positions[p3 + 2] = wz;

      colors[p3] = inst.color.r;
      colors[p3 + 1] = inst.color.g;
      colors[p3 + 2] = inst.color.b;
    }

    // 2) Acumular normales suaves ponderadas por área de triángulo
    for (let f = 0; f < UNIT_SPHERE.faces.length; f++) {
      const [ia, ib, ic] = UNIT_SPHERE.faces[f];
      const A = localPts[ia];
      const B = localPts[ib];
      const C = localPts[ic];

      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;

      for (const idx of [ia, ib, ic]) {
        const n3 = (vOffset + idx) * 3;
        normals[n3] += nx;
        normals[n3 + 1] += ny;
        normals[n3 + 2] += nz;
      }

      const f3 = iOffset + f * 3;
      indices[f3] = vOffset + ia;
      indices[f3 + 1] = vOffset + ib;
      indices[f3 + 2] = vOffset + ic;
    }

    // 3) Normalizar normales suaves de esta roca
    for (let v = 0; v < vertsPerRock; v++) {
      const n3 = (vOffset + v) * 3;
      const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
      normals[n3] /= len;
      normals[n3 + 1] /= len;
      normals[n3 + 2] /= len;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
