import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Construye la geometría de una matita de pasto estilo pincelada de Summer Afternoon:
 * 3 hojas anchas y redondeadas dispuestas en abanico 3D para verse bien desde cualquier ángulo.
 */
function createGrassTuftGeometry() {
  const positions = [];
  const bladeTs = [];
  const indices = [];

  // 3 hojas anchas con leve inclinación y ángulos distintos alrededor de Y
  const blades = [
    { yaw: 0.0, lean: 0.14, h: 0.28, w: 0.085, ox: 0.0, oz: 0.0 },
    { yaw: 2.05, lean: 0.19, h: 0.24, w: 0.080, ox: 0.03, oz: -0.02 },
    { yaw: 4.18, lean: 0.17, h: 0.21, w: 0.075, ox: -0.03, oz: 0.02 },
  ];

  let vOffset = 0;

  for (const b of blades) {
    const cosY = Math.cos(b.yaw);
    const sinY = Math.sin(b.yaw);

    // Perfil de hoja ancha con punta redondeada (4 niveles: base, medio, hombro, punta)
    const rings = [
      { t: 0.0, halfW: b.w * 0.55, zOff: 0.0 },
      { t: 0.45, halfW: b.w * 0.72, zOff: b.lean * 0.35 },
      { t: 0.82, halfW: b.w * 0.56, zOff: b.lean * 0.80 },
      { t: 1.0, halfW: b.w * 0.18, zOff: b.lean * 1.05 },
    ];

    for (const r of rings) {
      const y = r.t * b.h - 0.02; // Hundida 2cm para contacto limpio
      for (const side of [-1, 1]) {
        const lx = side * r.halfW;
        const lz = r.zOff;
        const rx = lx * cosY - lz * sinY + b.ox;
        const rz = lx * sinY + lz * cosY + b.oz;
        positions.push(rx, y, rz);
        bladeTs.push(r.t);
      }
    }

    for (let seg = 0; seg < rings.length - 1; seg++) {
      const i0 = vOffset + seg * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
    vOffset += rings.length * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aBladeT', new THREE.Float32BufferAttribute(bladeTs, 1));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Genera un InstancedMesh de ~2,200 matitas de pasto dispersas en grupos orgánicos
 * sobre las zonas verdes del terreno (evitando arena, rocas y centros de arbustos).
 */
export function buildGrassMesh(seed, noise, getHeight, material, rockFootprints = [], bushFootprints = []) {
  const rand = mulberry32(seed ^ 0x27d4eb2d);
  const { playRadius } = WORLD_CONFIG;

  const baseGeo = createGrassTuftGeometry();
  const maxInstances = 2200;
  const placed = [];

  // Distribuir en manchones naturales + matitas sueltas (como en image_2.png)
  const patchCount = 190;
  for (let p = 0; p < patchCount && placed.length < maxInstances; p++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * (playRadius - 3);
    const px = Math.cos(ang) * rad;
    const pz = Math.sin(ang) * rad;

    const tuftsInPatch = 5 + Math.floor(rand() * 11);
    const patchTone = rand() > 0.45 ? 0.15 + rand() * 0.25 : 0.65 + rand() * 0.35;

    for (let t = 0; t < tuftsInPatch && placed.length < maxInstances; t++) {
      const ta = rand() * Math.PI * 2;
      const td = Math.sqrt(rand()) * (1.8 + rand() * 2.8);
      const gx = px + Math.cos(ta) * td;
      const gz = pz + Math.sin(ta) * td;

      if (Math.hypot(gx, gz) > playRadius - 1.5) continue;

      // Saltar agua, playa arenosa y pendientes empinadas
      const h0 = getHeight(gx, gz);
      if (h0 < 1.48) continue;
      const eps = 0.5;
      const hL = getHeight(gx - eps, gz);
      const hR = getHeight(gx + eps, gz);
      const hD = getHeight(gx, gz - eps);
      const hU = getHeight(gx, gz + eps);
      const nx = hL - hR;
      const ny = 2.0 * eps;
      const nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;
      const slope = 1.0 - ny / len;
      if (slope > 0.105) continue;

      // Evitar colocar pasto dentro de rocas o arbustos
      let blocked = false;
      for (let i = 0; i < rockFootprints.length; i++) {
        const rf = rockFootprints[i];
        const dx = gx - rf.x;
        const dz = gz - rf.z;
        if (dx * dx + dz * dz < (rf.r * 0.92) * (rf.r * 0.92)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (let i = 0; i < bushFootprints.length; i++) {
        const bf = bushFootprints[i];
        const dx = gx - bf.x;
        const dz = gz - bf.z;
        if (dx * dx + dz * dz < (bf.r * 0.78) * (bf.r * 0.78)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const scale = 0.72 + rand() * 0.78;
      const tone = Math.max(0, Math.min(1, patchTone + (rand() - 0.5) * 0.25));
      placed.push({
        x: gx,
        y: h0,
        z: gz,
        rotY: rand() * Math.PI * 2,
        sx: scale * (0.9 + rand() * 0.25),
        sy: scale * (0.85 + rand() * 0.35),
        sz: scale * (0.9 + rand() * 0.25),
        tone,
      });
    }
  }

  const count = placed.length;
  const tones = new Float32Array(count);
  const mesh = new THREE.InstancedMesh(baseGeo, material, count);
  mesh.castShadow = false; // Evita ruido visual en las sombras del suelo
  mesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const item = placed[i];
    dummy.position.set(item.x, item.y, item.z);
    dummy.rotation.set(0, item.rotY, 0);
    dummy.scale.set(item.sx, item.sy, item.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    tones[i] = item.tone;
  }
  mesh.instanceMatrix.needsUpdate = true;

  baseGeo.setAttribute('aTone', new THREE.InstancedBufferAttribute(tones, 1));
  return mesh;
}
