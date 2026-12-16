import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Palmera costera estilizada estilo Summer Afternoon:
 * tronco curvo ahusado con anillos y 8 frondas arqueadas en verde profundo.
 */
export function buildPalmTreeGeometry(seed = 202) {
  const rand = mulberry32(seed);
  const parts = [];

  const trunkCol1 = 0x8d6e54;
  const trunkCol2 = 0x7c5f48;
  const frondLit = 0x2e7a4f;
  const frondDeep = 0x1d5e43;

  const height = 5.4 + rand() * 1.4;
  const bendDir = rand() * Math.PI * 2;
  const bendAmt = 0.75 + rand() * 0.55;
  const segs = 10;

  let topPos = new THREE.Vector3();
  let prevPos = new THREE.Vector3(0, -0.2, 0);

  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const y = t * height;
    const curve = Math.pow(t, 1.55) * bendAmt;
    const curPos = new THREE.Vector3(Math.cos(bendDir) * curve, y, Math.sin(bendDir) * curve);

    const dir = new THREE.Vector3().subVectors(curPos, prevPos);
    const segLen = dir.length();
    const rBot = 0.24 * (1 - t * 0.52) + 0.03;
    const rTop = 0.24 * (1 - (t + 0.08) * 0.52);

    const cyl = new THREE.CylinderGeometry(rTop, rBot, segLen * 1.06, 7);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    cyl.applyQuaternion(quat);
    const mid = prevPos.clone().lerp(curPos, 0.5);
    cyl.translate(mid.x, mid.y, mid.z);
    parts.push(colorizeGeometry(cyl, i % 2 === 0 ? trunkCol1 : trunkCol2));
    cyl.dispose();

    prevPos = curPos;
    topPos = curPos;
  }

  // Corona de frondas arqueadas
  const frondCount = 8 + Math.floor(rand() * 2);
  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (rand() - 0.5) * 0.3;
    const frondLen = 1.9 + rand() * 0.55;
    const frondColor = f % 2 === 0 ? frondLit : frondDeep;

    const fSegs = 5;
    let fp = topPos.clone();
    for (let s = 1; s <= fSegs; s++) {
      const t = s / fSegs;
      const out = t * frondLen;
      const archY = Math.sin(t * Math.PI * 0.72) * 0.75 - t * t * 0.85;
      const next = new THREE.Vector3(
        topPos.x + Math.cos(yaw) * out,
        topPos.y + archY,
        topPos.z + Math.sin(yaw) * out
      );
      const segVec = new THREE.Vector3().subVectors(next, fp);
      const len = segVec.length();
      const width = Math.sin(t * Math.PI * 0.92) * 0.52 + 0.08;

      const blade = new THREE.BoxGeometry(width, 0.06, len * 1.08);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), segVec.clone().normalize());
      blade.applyQuaternion(q);
      const mid = fp.clone().lerp(next, 0.5);
      blade.translate(mid.x, mid.y, mid.z);
      parts.push(colorizeGeometry(blade, frondColor));
      blade.dispose();

      fp = next;
    }
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
