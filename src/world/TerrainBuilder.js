import * as THREE from 'three';

export const SEA_LEVEL = 0.0;

export const WORLD_CONFIG = {
  size: 190,
  playRadius: 68,
  gridRes: 176,
  spawnX: 0,
  spawnZ: 18,
};

/**
 * Función de altura determinista de isla/península costera:
 * colinas suaves en el interior que descienden hacia una playa de arena dorada
 * y se sumergen suavemente bajo el mar (SEA_LEVEL = 0.0) en el horizonte norte (-Z) y bordes.
 */
export function createHeightSampler(noise) {
  return function getTerrainHeight(x, z) {
    const nx = x * 0.017;
    const nz = z * 0.017;
    const macro = noise.fbm2D(nx, nz, 3, 2.0, 0.46);
    const rolling = noise.fbm2D(nx * 2.1 + 19.3, nz * 2.1 - 7.1, 2, 2.0, 0.42);

    // Forma orgánica de isla/costa (desplazada ligeramente hacia +Z para tener vista directa al mar en -Z)
    const coastNoise = noise.fbm2D(x * 0.014 + 7.4, z * 0.014 - 3.2, 2, 2.0, 0.5) * 14.0;
    const distFromIslandCenter = Math.hypot(x * 0.92, (z - 14.0) * 1.05) + coastNoise;

    // 1 en el centro de la isla -> 0 en la costa -> negativo bajo el mar
    const islandMask = 1.0 - smoothstepJS(32.0, 70.0, distFromIslandCenter);

    // Meseta amigable en el punto de aparición con vista panorámica hacia el mar
    const spawnDist = Math.hypot(x - WORLD_CONFIG.spawnX, z - WORLD_CONFIG.spawnZ);
    const spawnFlatten = Math.min(1, Math.max(0, (spawnDist - 3.5) / 14.0));

    const hillElevation = (4.6 + macro * 10.2 + rolling * 2.4) * (0.55 + 0.45 * spawnFlatten);
    const oceanFloor = -4.2;

    return oceanFloor + (hillElevation - oceanFloor) * islandMask;
  };
}

function smoothstepJS(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Construye el BufferGeometry del terreno con normales analíticas suaves.
 */
export function buildTerrainGeometry(getHeight) {
  const { size, gridRes } = WORLD_CONFIG;
  const half = size * 0.5;
  const vertsPerSide = gridRes + 1;
  const vertCount = vertsPerSide * vertsPerSide;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const depressions = new Float32Array(vertCount);
  const eps = 0.5;
  const r1 = 2.8;
  const r2 = 5.8;

  let ptr = 0;
  let vIdx = 0;
  for (let gz = 0; gz <= gridRes; gz++) {
    const z = -half + (gz / gridRes) * size;
    for (let gx = 0; gx <= gridRes; gx++) {
      const x = -half + (gx / gridRes) * size;
      const y = getHeight(x, z);

      const hL = getHeight(x - eps, z);
      const hR = getHeight(x + eps, z);
      const hD = getHeight(x, z - eps);
      const hU = getHeight(x, z + eps);
      const nx = hL - hR;
      const ny = 2.0 * eps;
      const nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;

      // Concavidad local: positivo en hondonadas/valles, ~0 en planicies, negativo en cimas
      const avg1 = (
        getHeight(x - r1, z) +
        getHeight(x + r1, z) +
        getHeight(x, z - r1) +
        getHeight(x, z + r1)
      ) * 0.25;
      const avg2 = (
        getHeight(x - r2, z - r2) +
        getHeight(x + r2, z - r2) +
        getHeight(x - r2, z + r2) +
        getHeight(x + r2, z + r2)
      ) * 0.25;
      depressions[vIdx++] = (avg1 * 0.6 + avg2 * 0.4) - y;

      positions[ptr] = x;
      positions[ptr + 1] = y;
      positions[ptr + 2] = z;

      normals[ptr] = nx / len;
      normals[ptr + 1] = ny / len;
      normals[ptr + 2] = nz / len;
      ptr += 3;
    }
  }

  const indices = new Uint32Array(gridRes * gridRes * 6);
  let idx = 0;
  for (let gz = 0; gz < gridRes; gz++) {
    for (let gx = 0; gx < gridRes; gx++) {
      const a = gz * vertsPerSide + gx;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices[idx++] = a;
      indices[idx++] = c;
      indices[idx++] = b;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aDepression', new THREE.BufferAttribute(depressions, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
