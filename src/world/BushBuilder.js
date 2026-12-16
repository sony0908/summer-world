import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Crea un icosaedro subdividido (detail = 1 -> 80 triángulos) ideal para racimos
 * frondosos de follaje con silueta irregular y facetas pictóricas.
 */
function createLeafPuffTemplate() {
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

  return { verts, faces };
}

const PUFF = createLeafPuffTemplate();

/**
 * Construye arbustos frondosos procedurales combinados en un solo BufferGeometry.
 * Cada arbusto se compone de 7 a 11 racimos de follaje superpuestos con normales
 * mezcladas (domo macro + faceta local) para conseguir el estilo pictórico Ghibli.
 */
export function buildBushes(seed, noise, getHeight, rockFootprints = []) {
  const rand = mulberry32(seed ^ 0x517cc1b7);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;

  const bushes = [];
  const footprints = [];
  const targetCount = 42;

  for (let i = 0; i < targetCount; i++) {
    let bx = 0;
    let bz = 0;
    let valid = false;

    for (let tries = 0; tries < 25; tries++) {
      const ang = rand() * Math.PI * 2;
      const rad = 7 + Math.sqrt(rand()) * (playRadius - 9);
      bx = Math.cos(ang) * rad;
      bz = Math.sin(ang) * rad;

      if (Math.hypot(bx - spawnX, bz - spawnZ) < 6.0) continue;

      // Evitar pendientes arenosas muy inclinadas
      const h0 = getHeight(bx, bz);
      const slope = Math.hypot(
        getHeight(bx + 0.6, bz) - h0,
        getHeight(bx, bz + 0.6) - h0
      ) / 0.6;
      if (slope > 0.24) continue;

      // Permitir que algunos arbustos crezcan cerca de rocas, pero no dentro del centro
      let overlaps = false;
      for (const rf of rockFootprints) {
        if (Math.hypot(bx - rf.x, bz - rf.z) < rf.r * 0.88 + 0.65) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      for (const bf of footprints) {
        if (Math.hypot(bx - bf.x, bz - bf.z) < bf.r + 1.2) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        valid = true;
        break;
      }
    }

    if (!valid) continue;

    // Variedad de tamaños: arbustos grandes frondosos (hero), medianos y pequeños
    const sizeRoll = rand();
    const scale = sizeRoll > 0.68
      ? 1.35 + rand() * 0.75   // Arbusto grande frondoso (como en image.png)
      : sizeRoll > 0.28
        ? 0.85 + rand() * 0.50 // Mediano
        : 0.52 + rand() * 0.34; // Pequeño

    const widthScale = 1.05 + rand() * 0.40;
    const heightScale = 0.78 + rand() * 0.32;
    const radius = scale * widthScale * 1.15;

    // Crear 7 a 11 lóbulos frondosos por arbusto
    const lobeCount = 7 + Math.floor(rand() * 5);
    const lobes = [];

    // Núcleo central voluminoso
    lobes.push({
      ox: 0,
      oy: scale * heightScale * 0.46,
      oz: 0,
      rx: scale * widthScale * 0.78,
      ry: scale * heightScale * 0.70,
      rz: scale * widthScale * 0.74,
      seed: rand() * 100,
    });

    // Corona de racimos laterales y superiores formando una silueta frondosa irregular
    const baseAngle = rand() * Math.PI * 2;
    for (let l = 0; l < lobeCount; l++) {
      const a = baseAngle + (l / lobeCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const isUpper = l % 3 === 0;
      const dist = scale * widthScale * (isUpper ? 0.25 + rand() * 0.32 : 0.45 + rand() * 0.42);
      const oy = scale * heightScale * (isUpper ? 0.68 + rand() * 0.36 : 0.24 + rand() * 0.34);
      const lScale = scale * (isUpper ? 0.42 + rand() * 0.26 : 0.48 + rand() * 0.32);

      lobes.push({
        ox: Math.cos(a) * dist,
        oy,
        oz: Math.sin(a) * dist,
        rx: lScale * (0.95 + rand() * 0.35),
        ry: lScale * (0.82 + rand() * 0.35),
        rz: lScale * (0.95 + rand() * 0.35),
        seed: rand() * 100,
      });
    }

    bushes.push({
      x: bx,
      z: bz,
      scale,
      heightScale,
      radius,
      colorVar: rand(),
      lobes,
    });
    footprints.push({ x: bx, z: bz, r: radius });
  }

  let totalLobes = 0;
  for (const b of bushes) totalLobes += b.lobes.length;

  const vertsPerLobe = PUFF.faces.length * 3;
  const totalVerts = totalLobes * vertsPerLobe;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const heightFactors = new Float32Array(totalVerts);
  const colorVars = new Float32Array(totalVerts);

  let ptr3 = 0;
  let ptr1 = 0;

  for (const bush of bushes) {
    // Muestrear altura mínima alrededor de la base del arbusto para sellar la sombra
    const fp = bush.radius * 0.65;
    const hMin = Math.min(
      getHeight(bush.x, bush.z),
      getHeight(bush.x + fp, bush.z),
      getHeight(bush.x - fp, bush.z),
      getHeight(bush.x, bush.z + fp),
      getHeight(bush.x, bush.z - fp)
    );
    const baseY = hMin - 0.16;
    const maxBushH = Math.max(0.5, bush.scale * bush.heightScale * 1.45);
    const centerY = baseY + maxBushH * 0.38;

    for (const lobe of bush.lobes) {
      // Esculpir cada racimo con deformación frondosa de hojas
      const deformed = PUFF.verts.map(([vx, vy, vz]) => {
        const n1 = noise.noise3D(vx * 2.1 + lobe.seed, vy * 2.1 - lobe.seed * 0.4, vz * 2.1 + lobe.seed * 0.7);
        const n2 = noise.noise3D(vx * 4.2 - lobe.seed, vy * 4.2 + lobe.seed * 0.3, vz * 4.2);
        const disp = 0.88 + n1 * 0.28 + n2 * 0.14;

        const wx = bush.x + lobe.ox + vx * lobe.rx * disp;
        let wy = baseY + lobe.oy + vy * lobe.ry * disp;
        const wz = bush.z + lobe.oz + vz * lobe.rz * disp;

        // Sellar vértices inferiores por debajo del suelo
        const localGround = getHeight(wx, wz);
        if (wy < localGround + 0.04) {
          wy = Math.min(wy, localGround - 0.22);
        }

        return [wx, wy, wz];
      });

      for (const [ia, ib, ic] of PUFF.faces) {
        const A = deformed[ia];
        const B = deformed[ib];
        const C = deformed[ic];

        // Normal local de la faceta del racimo
        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
        const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
        let fnx = uy * vz - uz * vy;
        let fny = uz * vx - ux * vz;
        let fnz = ux * vy - uy * vx;
        const flen = Math.hypot(fnx, fny, fnz) || 1;
        fnx /= flen; fny /= flen; fnz /= flen;

        const tri = [A, B, C];
        for (let k = 0; k < 3; k++) {
          const p = tri[k];
          positions[ptr3] = p[0];
          positions[ptr3 + 1] = p[1];
          positions[ptr3 + 2] = p[2];

          // Normal macro del domo del arbusto (apuntando hacia afuera desde el centro)
          let dnx = p[0] - bush.x;
          let dny = (p[1] - centerY) * 1.15 + 0.25;
          let dnz = p[2] - bush.z;
          const dlen = Math.hypot(dnx, dny, dnz) || 1;
          dnx /= dlen; dny /= dlen; dnz /= dlen;

          // Mezcla clave estilo Ghibli: 58% domo macro + 42% faceta frondosa local
          let nx = dnx * 0.58 + fnx * 0.42;
          let ny = dny * 0.58 + fny * 0.42;
          let nz = dnz * 0.58 + fnz * 0.42;
          const nlen = Math.hypot(nx, ny, nz) || 1;
          normals[ptr3] = nx / nlen;
          normals[ptr3 + 1] = ny / nlen;
          normals[ptr3 + 2] = nz / nlen;

          const hFactor = Math.max(0, Math.min(1, (p[1] - baseY) / maxBushH));
          heightFactors[ptr1] = hFactor;
          colorVars[ptr1] = bush.colorVar;

          ptr3 += 3;
          ptr1 += 1;
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aHeightFactor', new THREE.BufferAttribute(heightFactors, 1));
  geometry.setAttribute('aColorVar', new THREE.BufferAttribute(colorVars, 1));
  geometry.computeBoundingSphere();

  return { geometry, footprints };
}
