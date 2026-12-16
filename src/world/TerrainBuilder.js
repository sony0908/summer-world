import * as THREE from 'three';

export const WORLD_CONFIG = {
  size: 150,
  playRadius: 62,
  gridRes: 160,
  spawnX: 0,
  spawnZ: 8,
};

/**
 * Función de altura determinista de colinas suaves con cuenca amigable en el centro.
 */
export function createHeightSampler(noise) {
  return function getTerrainHeight(x, z) {
    const nx = x * 0.016;
    const nz = z * 0.016;
    const macro = noise.fbm2D(nx, nz, 3, 2.0, 0.45);
    const rolling = noise.fbm2D(nx * 2.0 + 19.3, nz * 2.0 - 7.1, 2, 2.0, 0.42);

    const dist = Math.hypot(x, z);
    const rim = Math.max(0, (dist - 36) / 40);
    const rimLift = rim * rim * 6.0;

    const spawnDist = Math.hypot(x - WORLD_CONFIG.spawnX, z - WORLD_CONFIG.spawnZ);
    const spawnFlatten = Math.min(1, Math.max(0, (spawnDist - 3) / 14));

    return (macro * 10.5 + rolling * 2.4) * (0.35 + 0.65 * spawnFlatten) + rimLift;
  };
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
  const eps = 0.5;

  let ptr = 0;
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
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
