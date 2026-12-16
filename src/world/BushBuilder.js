import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Crea una esfera geodésica indexada de alta resolución (detail = 3 -> 642 vértices, 1280 triángulos)
 * para esculpir arbustos frondosos con pliegues, crestas y hendiduras marcadas estilo Houdini.
 */
function createHighPolySphere(detail = 3) {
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

const HI_SPHERE = createHighPolySphere(3);

function randomUnitVec(rand) {
  const z = rand() * 2 - 1;
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

/**
 * Construye arbustos frondosos de alta densidad (1280 triángulos/arbusto) esculpidos con:
 * 1) Silueta asimétrica multi-lóbulo (4-6 direcciones principales),
 * 2) Racimos celulares Voronoi (18-24 grupos de hojas con hendiduras profundas),
 * 3) Ruido angular de crestas (ridged noise) y oclusión ambiental en pliegues (aCreviceAO).
 */
export function buildBushes(seed, noise, getHeight, rockFootprints = []) {
  const rand = mulberry32(seed ^ 0x517cc1b7);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;

  const bushes = [];
  const footprints = [];
  const targetCount = 40;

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

      const h0 = getHeight(bx, bz);
      if (h0 < 1.50) continue;
      const slope = Math.hypot(
        getHeight(bx + 0.6, bz) - h0,
        getHeight(bx, bz + 0.6) - h0
      ) / 0.6;
      if (slope > 0.24) continue;

      let overlaps = false;
      for (const rf of rockFootprints) {
        if (Math.hypot(bx - rf.x, bz - rf.z) < rf.r * 0.90 + 0.70) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      for (const bf of footprints) {
        if (Math.hypot(bx - bf.x, bz - bf.z) < bf.r + 1.35) {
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

    const sizeRoll = rand();
    const scale = sizeRoll > 0.64
      ? 1.45 + rand() * 0.75   // Arbusto grande frondoso (hero, como en image.png)
      : sizeRoll > 0.26
        ? 0.95 + rand() * 0.50 // Mediano
        : 0.60 + rand() * 0.35; // Pequeño

    const sx = scale * (1.05 + rand() * 0.42);
    const sy = scale * (0.85 + rand() * 0.36);
    const sz = scale * (0.98 + rand() * 0.38);
    const radius = Math.max(sx, sz) * 1.1;

    // 4-6 lóbulos macro para silueta irregular (nada de esferas simétricas)
    const macroLobes = [];
    const macroCount = 4 + Math.floor(rand() * 3);
    for (let m = 0; m < macroCount; m++) {
      const dir = randomUnitVec(rand);
      dir[1] = Math.abs(dir[1]) * 0.75 - 0.1; // Favorecer volumen lateral y superior
      const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      macroLobes.push({
        dx: dir[0] / l,
        dy: dir[1] / l,
        dz: dir[2] / l,
        strength: 0.16 + rand() * 0.22,
        sharpness: 1.8 + rand() * 1.4,
      });
    }

    // 18-24 centros de racimos de hojas (Voronoi en esfera) para crear crestas y pliegues
    const clumpCount = 18 + Math.floor(rand() * 7);
    const clumps = [];
    for (let c = 0; c < clumpCount; c++) {
      const dir = randomUnitVec(rand);
      clumps.push({
        x: dir[0],
        y: dir[1],
        z: dir[2],
        puff: 0.12 + rand() * 0.14,
      });
    }

    bushes.push({
      x: bx,
      z: bz,
      sx,
      sy,
      sz,
      radius,
      rotY: rand() * Math.PI * 2,
      colorVar: rand(),
      seed: rand() * 100,
      macroLobes,
      clumps,
    });
    footprints.push({ x: bx, z: bz, r: radius });
  }

  const vertsPerBush = HI_SPHERE.verts.length;
  const indicesPerBush = HI_SPHERE.faces.length * 3;
  const totalVerts = bushes.length * vertsPerBush;
  const totalIndices = bushes.length * indicesPerBush;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const heightFactors = new Float32Array(totalVerts);
  const colorVars = new Float32Array(totalVerts);
  const creviceAOs = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  for (let b = 0; b < bushes.length; b++) {
    const bush = bushes[b];
    const fp = bush.radius * 0.65;
    const hMin = Math.min(
      getHeight(bush.x, bush.z),
      getHeight(bush.x + fp, bush.z),
      getHeight(bush.x - fp, bush.z),
      getHeight(bush.x, bush.z + fp),
      getHeight(bush.x, bush.z - fp)
    );
    const baseY = hMin + bush.sy * 0.36;
    const maxBushH = bush.sy * 1.65;
    const cosR = Math.cos(bush.rotY);
    const sinR = Math.sin(bush.rotY);

    const vOffset = b * vertsPerBush;
    const iOffset = b * indicesPerBush;
    const localPts = new Array(vertsPerBush);

    for (let v = 0; v < vertsPerBush; v++) {
      const [vx, vy, vz] = HI_SPHERE.verts[v];

      // 1) Silueta macro asimétrica
      let macroDisp = 0.86;
      for (let m = 0; m < bush.macroLobes.length; m++) {
        const ml = bush.macroLobes[m];
        const d = Math.max(0, vx * ml.dx + vy * ml.dy + vz * ml.dz);
        macroDisp += Math.pow(d, ml.sharpness) * ml.strength;
      }

      // 2) Racimos celulares Voronoi -> crestas frondosas y pliegues profundos
      let d1 = 999;
      let d2 = 999;
      let bestPuff = 0.15;
      for (let c = 0; c < bush.clumps.length; c++) {
        const cl = bush.clumps[c];
        const dx = vx - cl.x;
        const dy = vy - cl.y;
        const dz = vz - cl.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          bestPuff = cl.puff;
        } else if (dist < d2) {
          d2 = dist;
        }
      }

      // Diferencia d2 - d1 es 0 exactamente en las hendiduras entre racimos
      const edgeDist = Math.min(1, (d2 - d1) / 0.34);
      // Perfil abultado con pliegue angular profundo en la unión de racimos
      const clumpBulge = Math.pow(edgeDist, 0.48) * (bestPuff * 1.65) - (1.0 - edgeDist) * 0.16;

      // 3) Ruido angular de crestas (ridged noise) para silueta tallada de hojas
      const n1 = noise.noise3D(vx * 3.6 + bush.seed, vy * 3.6 - bush.seed * 0.4, vz * 3.6 + bush.seed * 0.6);
      const ridge = (1.0 - Math.abs(n1)) * 0.21 - 0.09;

      const r = macroDisp + clumpBulge + ridge;

      // Aplanar y ensanchar ligeramente la base para que el arbusto se asiente con peso
      let ly = vy * r;
      const baseSpread = ly < 0 ? 1.0 + (-ly) * 0.16 : 1.0;
      const lx = vx * r * bush.sx * baseSpread;
      const lz = vz * r * bush.sz * baseSpread;
      ly *= bush.sy;

      const rx = lx * cosR - lz * sinR;
      const rz = lx * sinR + lz * cosR;

      const wx = bush.x + rx;
      let wy = baseY + ly;
      const wz = bush.z + rz;

      // Sellar vértices inferiores por debajo del terreno para cero fuga de luz
      const localGround = getHeight(wx, wz);
      if (vy < -0.30) {
        wy = Math.min(wy, localGround - 0.35);
      }

      localPts[v] = [wx, wy, wz];

      const p3 = (vOffset + v) * 3;
      positions[p3] = wx;
      positions[p3 + 1] = wy;
      positions[p3 + 2] = wz;

      const hFactor = Math.max(0, Math.min(1, (wy - localGround) / maxBushH));
      heightFactors[vOffset + v] = hFactor;
      colorVars[vOffset + v] = bush.colorVar;
      // Oclusión en hendiduras Voronoi (0 en pliegue profundo, 1 en cima del racimo)
      creviceAOs[vOffset + v] = Math.max(0, Math.min(1, edgeDist * 0.85 + 0.15));
    }

    // Normales esculpidas ponderadas por área
    for (let f = 0; f < HI_SPHERE.faces.length; f++) {
      const [ia, ib, ic] = HI_SPHERE.faces[f];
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

    // Mezclar 76% normal esculpida real + 24% domo macro para mantener volumen coherente y crestas nítidas
    const centerY = baseY + bush.sy * 0.15;
    for (let v = 0; v < vertsPerBush; v++) {
      const n3 = (vOffset + v) * 3;
      const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
      const snx = normals[n3] / len;
      const sny = normals[n3 + 1] / len;
      const snz = normals[n3 + 2] / len;

      const p = localPts[v];
      let dnx = p[0] - bush.x;
      let dny = p[1] - centerY + 0.18;
      let dnz = p[2] - bush.z;
      const dlen = Math.hypot(dnx, dny, dnz) || 1;
      dnx /= dlen; dny /= dlen; dnz /= dlen;

      const mx = snx * 0.76 + dnx * 0.24;
      const my = sny * 0.76 + dny * 0.24;
      const mz = snz * 0.76 + dnz * 0.24;
      const mlen = Math.hypot(mx, my, mz) || 1;
      normals[n3] = mx / mlen;
      normals[n3 + 1] = my / mlen;
      normals[n3 + 2] = mz / mlen;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aHeightFactor', new THREE.BufferAttribute(heightFactors, 1));
  geometry.setAttribute('aColorVar', new THREE.BufferAttribute(colorVars, 1));
  geometry.setAttribute('aCreviceAO', new THREE.BufferAttribute(creviceAOs, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  return { geometry, footprints };
}
