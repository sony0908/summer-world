import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { SURFACE_COLORS } from '../core/palette.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

function createUnitIcosahedron() {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  });

  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  return { verts, faces };
}

const UNIT_ROCK = createUnitIcosahedron();

/**
 * Construye una sola BufferGeometry combinada con todos los grupos de rocas y piedras dispersas.
 * Un único draw call y listo para integrarse en el MeshBVH de colisiones.
 */
export function buildRocksGeometry(seed, noise, getHeight) {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;
  const palettes = SURFACE_COLORS.rockPalettes;

  const instances = [];

  // 1) Grupos naturales de rocas (1 bloque principal + 1..3 acompañantes)
  const clusterCount = 24;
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

    const mainScale = 1.2 + rand() * 2.1;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x: cx,
      z: cz,
      sx: mainScale * (0.9 + rand() * 0.4),
      sy: mainScale * (0.68 + rand() * 0.36),
      sz: mainScale * (0.9 + rand() * 0.4),
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
    });

    const subCount = 1 + Math.floor(rand() * 3);
    for (let s = 0; s < subCount; s++) {
      const sa = rand() * Math.PI * 2;
      const sd = mainScale * (0.9 + rand() * 1.45);
      const sc = mainScale * (0.30 + rand() * 0.40);
      instances.push({
        x: cx + Math.cos(sa) * sd,
        z: cz + Math.sin(sa) * sd,
        sx: sc * (0.9 + rand() * 0.4),
        sy: sc * (0.62 + rand() * 0.38),
        sz: sc * (0.9 + rand() * 0.4),
        rotY: rand() * Math.PI * 2,
        color,
        seed: rand() * 100,
      });
    }
  }

  // 2) Piedras pequeñas dispersas por las colinas
  for (let i = 0; i < 36; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 5 + Math.sqrt(rand()) * (playRadius - 6);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.hypot(x - spawnX, z - spawnZ) < 4.5) continue;

    const sc = 0.28 + rand() * 0.52;
    const color = palettes[Math.floor(rand() * palettes.length)];
    instances.push({
      x,
      z,
      sx: sc * (0.9 + rand() * 0.4),
      sy: sc * (0.58 + rand() * 0.35),
      sz: sc * (0.9 + rand() * 0.4),
      rotY: rand() * Math.PI * 2,
      color,
      seed: rand() * 100,
    });
  }

  const totalVerts = instances.length * UNIT_ROCK.faces.length * 3;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  let ptr = 0;
  for (const inst of instances) {
    const groundY = getHeight(inst.x, inst.z);
    const baseY = groundY + inst.sy * 0.26;
    const cosR = Math.cos(inst.rotY);
    const sinR = Math.sin(inst.rotY);

    const deformed = UNIT_ROCK.verts.map((v) => {
      const n = noise.noise3D(
        v[0] * 1.15 + inst.seed,
        v[1] * 1.15 - inst.seed * 0.5,
        v[2] * 1.15 + inst.seed * 0.3
      );
      const r = 0.92 + n * 0.18;
      let ly = v[1] * r;
      if (ly < -0.35) ly = -0.35 + (ly + 0.35) * 0.35;

      const lx = v[0] * r * inst.sx;
      const wy = ly * inst.sy;
      const lz = v[2] * r * inst.sz;
      const rx = lx * cosR - lz * sinR;
      const rz = lx * sinR + lz * cosR;
      return [inst.x + rx, baseY + wy, inst.z + rz];
    });

    for (const [ia, ib, ic] of UNIT_ROCK.faces) {
      const A = deformed[ia];
      const B = deformed[ib];
      const C = deformed[ic];

      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const tri = [A, B, C];
      for (let k = 0; k < 3; k++) {
        const p = tri[k];
        positions[ptr] = p[0];
        positions[ptr + 1] = p[1];
        positions[ptr + 2] = p[2];

        normals[ptr] = nx;
        normals[ptr + 1] = ny;
        normals[ptr + 2] = nz;

        colors[ptr] = inst.color.r;
        colors[ptr + 1] = inst.color.g;
        colors[ptr + 2] = inst.color.b;
        ptr += 3;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}
