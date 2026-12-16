import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Genera líneas de contorno estilizadas y NO uniformes (estilo dibujado a mano como Summer Afternoon):
 * extrae aristas estructurales, las subdivide con un leve pulso orgánico y descarta
 * algunos tramos cortos al azar para que el trazo respire y no se vea rígido ni artificial.
 */
export function createSketchLines(geometry, {
  seed = 77,
  thresholdAngle = 24,
  color = 0x3b352e,
  opacity = 0.42,
  wobble = 0.012,
  keepChance = 0.78,
} = {}) {
  const rand = mulberry32(seed);
  const edgesGeo = new THREE.EdgesGeometry(geometry, thresholdAngle);
  const src = edgesGeo.attributes.position;

  const outPositions = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();

  for (let i = 0; i < src.count; i += 2) {
    a.fromBufferAttribute(src, i);
    b.fromBufferAttribute(src, i + 1);
    const len = a.distanceTo(b);
    if (len < 0.08) continue;

    // Subdividir aristas largas en trazos irregulares para sensación dibujada
    const segs = Math.max(1, Math.min(5, Math.floor(len / 0.75)));
    let prev = a.clone();

    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const next = new THREE.Vector3().lerpVectors(a, b, t);
      if (s < segs) {
        next.x += (rand() - 0.5) * wobble * 2.0;
        next.y += (rand() - 0.5) * wobble * 2.0;
        next.z += (rand() - 0.5) * wobble * 2.0;
      }

      // Omitir algunos sub-tramos para lograr líneas discontinuas no uniformes
      if (rand() <= keepChance) {
        p0.copy(prev);
        p1.copy(next);
        // Leve desplazamiento hacia afuera para evitar z-fighting con la superficie
        outPositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      }
      prev = next;
    }
  }

  edgesGeo.dispose();

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));

  const lineMat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
  });

  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.renderOrder = 2;
  return lines;
}
