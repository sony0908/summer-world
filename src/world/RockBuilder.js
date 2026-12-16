import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { SURFACE_COLORS } from '../core/palette.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Crea una esfera geodésica indexada (detail = 2 -> 162 vértices, 320 triángulos).
 * Al ser indexada, permite normales suaves sin aristas triangulares visibles.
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

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/**
 * 5 arquetipos procedurales de rocas para lograr variedad orgánica natural
 * (bloques inclinados, losas anchas, cuñas asimétricas, cantos redondeados y peñascos).
 */
function createRockRecipe(rand, baseScale) {
  const archetypeIdx = Math.floor(rand() * 5);
  const planes = [];
  let sx, sy, sz, bevel, taperTop, rotX, rotZ;

  if (archetypeIdx === 0) {
    // 1) Bloque inclinado / monolito (como el bloque grande de la colina en Summer Afternoon)
    sx = baseScale * (0.95 + rand() * 0.35);
    sy = baseScale * (0.95 + rand() * 0.45);
    sz = baseScale * (0.85 + rand() * 0.35);
    bevel = 0.17;
    taperTop = 0.12 + rand() * 0.12;
    rotX = (rand() - 0.5) * 0.44;
    rotZ = (rand() - 0.5) * 0.44;

    const [tx, ty, tz] = normalize3((rand() - 0.5) * 0.85, 1.0, (rand() - 0.5) * 0.85);
    planes.push({ nx: tx, ny: ty, nz: tz, d: 0.64 + rand() * 0.16 });
    const sideCount = 4 + Math.floor(rand() * 2);
    const baseA = rand() * Math.PI * 2;
    for (let i = 0; i < sideCount; i++) {
      const ang = baseA + (i / sideCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const elev = (rand() - 0.4) * 0.65;
      planes.push({
        nx: Math.cos(ang) * Math.cos(elev),
        ny: Math.sin(elev),
        nz: Math.sin(ang) * Math.cos(elev),
        d: 0.58 + rand() * 0.22,
      });
    }
  } else if (archetypeIdx === 1) {
    // 2) Losa ancha y baja (como la gran roca en primer plano derecho de Summer Afternoon)
    sx = baseScale * (1.45 + rand() * 0.55);
    sy = baseScale * (0.52 + rand() * 0.24);
    sz = baseScale * (0.95 + rand() * 0.35);
    bevel = 0.21;
    taperTop = 0.08 + rand() * 0.10;
    rotX = (rand() - 0.5) * 0.26;
    rotZ = (rand() - 0.5) * 0.26;

    const [tx, ty, tz] = normalize3((rand() - 0.5) * 0.4, 1.0, (rand() - 0.5) * 0.4);
    planes.push({ nx: tx, ny: ty, nz: tz, d: 0.62 + rand() * 0.14 });
    const sideCount = 5 + Math.floor(rand() * 2);
    const baseA = rand() * Math.PI * 2;
    for (let i = 0; i < sideCount; i++) {
      const ang = baseA + (i / sideCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
      const elev = (rand() - 0.3) * 0.48;
      planes.push({
        nx: Math.cos(ang) * Math.cos(elev),
        ny: Math.sin(elev),
        nz: Math.sin(ang) * Math.cos(elev),
        d: 0.64 + rand() * 0.22,
      });
    }
  } else if (archetypeIdx === 2) {
    // 3) Cuña asimétrica / cresta natural (2 planos superiores en ángulo)
    sx = baseScale * (1.15 + rand() * 0.45);
    sy = baseScale * (0.72 + rand() * 0.34);
    sz = baseScale * (0.80 + rand() * 0.35);
    bevel = 0.18;
    taperTop = 0.18 + rand() * 0.14;
    rotX = (rand() - 0.5) * 0.36;
    rotZ = (rand() - 0.5) * 0.36;

    const ridgeAng = rand() * Math.PI * 2;
    const [r1x, r1y, r1z] = normalize3(Math.cos(ridgeAng) * 0.65, 0.85, Math.sin(ridgeAng) * 0.65);
    const [r2x, r2y, r2z] = normalize3(-Math.cos(ridgeAng) * 0.55, 0.90, -Math.sin(ridgeAng) * 0.55);
    planes.push({ nx: r1x, ny: r1y, nz: r1z, d: 0.58 + rand() * 0.14 });
    planes.push({ nx: r2x, ny: r2y, nz: r2z, d: 0.62 + rand() * 0.14 });

    for (let i = 0; i < 4; i++) {
      const ang = ridgeAng + (i / 4) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const elev = (rand() - 0.45) * 0.5;
      planes.push({
        nx: Math.cos(ang) * Math.cos(elev),
        ny: Math.sin(elev),
        nz: Math.sin(ang) * Math.cos(elev),
        d: 0.60 + rand() * 0.22,
      });
    }
  } else if (archetypeIdx === 3) {
    // 4) Canto rodado / roca redondeada de ladera
    sx = baseScale * (1.0 + rand() * 0.40);
    sy = baseScale * (0.68 + rand() * 0.32);
    sz = baseScale * (0.95 + rand() * 0.38);
    bevel = 0.32;
    taperTop = 0.05 + rand() * 0.08;
    rotX = (rand() - 0.5) * 0.32;
    rotZ = (rand() - 0.5) * 0.32;

    const count = 7 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
      const elev = (rand() - 0.2) * 1.1;
      planes.push({
        nx: Math.cos(ang) * Math.cos(elev),
        ny: Math.sin(elev),
        nz: Math.sin(ang) * Math.cos(elev),
        d: 0.68 + rand() * 0.18,
      });
    }
  } else {
    // 5) Peñasco angular con caras marcadas y punta suave
    sx = baseScale * (0.85 + rand() * 0.38);
    sy = baseScale * (0.90 + rand() * 0.48);
    sz = baseScale * (0.85 + rand() * 0.38);
    bevel = 0.14;
    taperTop = 0.24 + rand() * 0.16;
    rotX = (rand() - 0.5) * 0.40;
    rotZ = (rand() - 0.5) * 0.40;

    const count = 6 + Math.floor(rand() * 2);
    const baseA = rand() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const ang = baseA + (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const elev = 0.1 + rand() * 0.72;
      planes.push({
        nx: Math.cos(ang) * Math.cos(elev),
        ny: Math.sin(elev),
        nz: Math.sin(ang) * Math.cos(elev),
        d: 0.56 + rand() * 0.22,
      });
    }
  }

  return { sx, sy, sz, bevel, taperTop, rotX, rotZ, planes };
}

/**
 * Construye una sola BufferGeometry indexada combinada con todas las rocas.
 * Entierra la base tomando la altura mínima de toda la huella para evitar cualquier fuga de luz.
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
    let valid = false;
    while (tries < 30) {
      const ang = rand() * Math.PI * 2;
      const rad = 8 + Math.sqrt(rand()) * (playRadius - 10);
      cx = Math.cos(ang) * rad;
      cz = Math.sin(ang) * rad;
      tries++;
      if (Math.hypot(cx - spawnX, cz - spawnZ) < 6.5) continue;
      if (getHeight(cx, cz) < 0.45) continue;
      valid = true;
      break;
    }
    if (!valid) continue;

    const mainScale = 1.3 + rand() * 2.0;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x: cx,
      z: cz,
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
      ...createRockRecipe(rand, mainScale),
    });

    const subCount = 1 + Math.floor(rand() * 2);
    for (let s = 0; s < subCount; s++) {
      const sa = rand() * Math.PI * 2;
      const sd = mainScale * (1.05 + rand() * 1.45);
      const sx = cx + Math.cos(sa) * sd;
      const sz = cz + Math.sin(sa) * sd;
      if (getHeight(sx, sz) < 0.35) continue;
      const sc = mainScale * (0.34 + rand() * 0.42);
      instances.push({
        x: sx,
        z: sz,
        rotY: rand() * Math.PI * 2,
        color,
        seed: rand() * 100,
        ...createRockRecipe(rand, sc),
      });
    }
  }

  // 2) Piedras medianas/pequeñas solitarias
  for (let i = 0; i < 32; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 5 + Math.sqrt(rand()) * (playRadius - 6);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.hypot(x - spawnX, z - spawnZ) < 4.5) continue;
    if (getHeight(x, z) < 0.45) continue;

    const sc = 0.45 + rand() * 0.9;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x,
      z,
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
      ...createRockRecipe(rand, sc),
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

  const euler = new THREE.Euler();
  const rotMat = new THREE.Matrix4();
  const vTemp = new THREE.Vector3();

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const footprint = Math.max(inst.sx, inst.sz) * 0.55;

    // Muestrear la altura mínima alrededor de la huella para que nunca quede un hueco en pendientes
    const hCenter = getHeight(inst.x, inst.z);
    const hMin = Math.min(
      hCenter,
      getHeight(inst.x + footprint, inst.z),
      getHeight(inst.x - footprint, inst.z),
      getHeight(inst.x, inst.z + footprint),
      getHeight(inst.x, inst.z - footprint)
    );

    // Anclar firmemente dentro del terreno
    const baseY = hMin + inst.sy * 0.14;

    euler.set(inst.rotX, inst.rotY, inst.rotZ, 'YXZ');
    rotMat.makeRotationFromEuler(euler);

    const vOffset = i * vertsPerRock;
    const iOffset = i * indicesPerRock;

    const localPts = new Array(vertsPerRock);
    for (let v = 0; v < vertsPerRock; v++) {
      let px = UNIT_SPHERE.verts[v][0];
      let py = UNIT_SPHERE.verts[v][1];
      let pz = UNIT_SPHERE.verts[v][2];

      // 1) Cortes suaves por planos según el arquetipo
      for (let pass = 0; pass < 2; pass++) {
        for (let p = 0; p < inst.planes.length; p++) {
          const pl = inst.planes[p];
          const proj = px * pl.nx + py * pl.ny + pz * pl.nz;
          const start = pl.d - inst.bevel;
          if (proj > start) {
            const excess = proj - start;
            const clamped = start + inst.bevel * (1.0 - Math.exp(-excess / inst.bevel));
            const pull = proj - clamped;
            px -= pl.nx * pull;
            py -= pl.ny * pull;
            pz -= pl.nz * pull;
          }
        }
      }

      // 2) Ahusamiento suave hacia la parte superior para romper la simetría de caja
      const topT = Math.max(0, Math.min(1, (py + 0.5) * 0.75));
      const taper = 1.0 - inst.taperTop * topT;
      px *= taper;
      pz *= taper;

      // 3) Leve variación orgánica
      const n = noise.noise3D(px * 1.3 + inst.seed, py * 1.3 - inst.seed * 0.4, pz * 1.3 + inst.seed * 0.2);
      const organic = 1.0 + n * 0.06;

      vTemp.set(px * organic * inst.sx, py * organic * inst.sy, pz * organic * inst.sz);
      vTemp.applyMatrix4(rotMat);

      let wx = inst.x + vTemp.x;
      let wy = baseY + vTemp.y;
      let wz = inst.z + vTemp.z;

      // 4) Extender la parte inferior por debajo del suelo para sellar la sombra (cero fuga de luz)
      const localGround = getHeight(wx, wz);
      if (vTemp.y < -inst.sy * 0.18) {
        wy = Math.min(wy, localGround - 0.45);
      }

      localPts[v] = [wx, wy, wz];
      const p3 = (vOffset + v) * 3;
      positions[p3] = wx;
      positions[p3 + 1] = wy;
      positions[p3 + 2] = wz;

      colors[p3] = inst.color.r;
      colors[p3 + 1] = inst.color.g;
      colors[p3 + 2] = inst.color.b;
    }

    // Normales suaves ponderadas por área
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

    for (let v = 0; v < vertsPerRock; v++) {
      const n3 = (vOffset + v) * 3;
      const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
      normals[n3] /= len;
      normals[n3 + 1] /= len;
      normals[n3 + 2] /= len;
    }
  }

  const footprints = instances.map((inst) => ({
    x: inst.x,
    z: inst.z,
    r: Math.max(inst.sx, inst.sz) * 0.85,
  }));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return { geometry, footprints };
}
