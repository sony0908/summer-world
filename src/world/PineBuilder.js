import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Construye un pino cónico clásico de bosque (5 a 6 faldones cónicos frondosos y festoneados)
 * compatible con treeCanopyMaterial y treeTrunkMaterial.
 */
export function buildConicalPine(seed = 404) {
  const rand = mulberry32(seed);
  const totalHeight = 6.2 + rand() * 1.8;
  const trunkH = totalHeight * 0.72;
  const trunkR = 0.22 + rand() * 0.06;

  // 1) Tronco cónico ligeramente inclinado
  const trunkGeo = new THREE.CylinderGeometry(trunkR * 0.28, trunkR * 1.15, trunkH, 7, 4);
  trunkGeo.translate(0, trunkH * 0.5 - 0.15, 0);

  // 2) 5 a 6 capas cónicas con bordes ondulados orgánicos (faldones de pino)
  const tierCount = 5 + Math.floor(rand() * 2);
  const positions = [];
  const normals = [];
  const heightFactors = [];
  const colorVars = [];
  const creviceAOs = [];
  const indices = [];

  const colorVar = rand();
  let vOffset = 0;

  for (let t = 0; t < tierCount; t++) {
    const frac = t / (tierCount - 1); // 0 abajo -> 1 punta
    const baseY = totalHeight * (0.20 + frac * 0.62);
    const tierH = totalHeight * (0.28 - frac * 0.07);
    const baseR = (2.15 - frac * 1.52) * (0.92 + rand() * 0.16);
    const segs = 12;
    const rings = 3;
    const phase = rand() * Math.PI * 2;
    const lobeFreq = 5 + (t % 3);

    const localPts = [];
    for (let r = 0; r <= rings; r++) {
      const rt = r / rings; // 0 borde inferior -> 1 cúspide
      const y = baseY + rt * tierH;
      const rad = baseR * Math.pow(1.0 - rt, 0.88);
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        // Ondulación frondosa en los bordes de cada falda de pino
        const scallop = 1.0 + Math.sin(ang * lobeFreq + phase) * 0.16 * (1.0 - rt * 0.7);
        const droop = Math.cos(ang * lobeFreq + phase) * 0.12 * (1.0 - rt);
        const x = Math.cos(ang) * rad * scallop;
        const z = Math.sin(ang) * rad * scallop;
        const py = y - droop;

        localPts.push([x, py, z]);
        positions.push(x, py, z);
        normals.push(0, 0, 0);
        heightFactors.push(Math.max(0, Math.min(1, py / totalHeight)));
        colorVars.push(colorVar);
        // Oscurecer ligeramente la parte interior/inferior de cada capa para volumen
        creviceAOs.push(0.45 + 0.55 * rt);
      }
    }

    // Triángulos con winding exterior correcto
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        const a = vOffset + r * segs + s;
        const b = vOffset + r * segs + sNext;
        const c = vOffset + (r + 1) * segs + s;
        const d = vOffset + (r + 1) * segs + sNext;
        indices.push(a, c, b, b, c, d);
      }
    }

    // Cerrar la base inferior de cada falda para que sea sólida vista desde abajo
    const centerIdx = vOffset + localPts.length;
    positions.push(0, baseY + 0.15, 0);
    normals.push(0, -1, 0);
    heightFactors.push(Math.max(0, Math.min(1, baseY / totalHeight)));
    colorVars.push(colorVar);
    creviceAOs.push(0.25);
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      indices.push(centerIdx, vOffset + s, vOffset + sNext);
    }

    vOffset += localPts.length + 1;
  }

  const canopyGeometry = new THREE.BufferGeometry();
  canopyGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  canopyGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  canopyGeometry.setAttribute('aHeightFactor', new THREE.Float32BufferAttribute(heightFactors, 1));
  canopyGeometry.setAttribute('aColorVar', new THREE.Float32BufferAttribute(colorVars, 1));
  canopyGeometry.setAttribute('aCreviceAO', new THREE.Float32BufferAttribute(creviceAOs, 1));
  canopyGeometry.setIndex(indices);
  canopyGeometry.computeVertexNormals();
  canopyGeometry.computeBoundingSphere();

  return { canopyGeometry, trunkGeometry: trunkGeo };
}
