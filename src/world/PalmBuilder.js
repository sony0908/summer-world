import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Construye una hojuela puntiaguda y arqueada de palmera (triángulo doble cara con quiebre)
 * en vez de cajas rectangulares.
 */
function makePalmLeaflet(len, width, droop, color) {
  const verts = [
    // Base en el nervio central
    0, 0, -width * 0.42,
    0, 0,  width * 0.42,
    // Mitad de la hoja ligeramente arqueada
    len * 0.52, -droop * 0.25, -width * 0.36,
    len * 0.52, -droop * 0.25,  width * 0.36,
    // Punta afilada colgante
    len, -droop, 0,
  ];
  const idx = [
    // Cara superior
    0, 2, 1,  1, 2, 3,  2, 4, 3,
    // Cara inferior
    0, 1, 2,  1, 3, 2,  2, 3, 4,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const out = colorizeGeometry(geo, color);
  geo.dispose();
  return out;
}

/**
 * Palmera costera estilizada estilo Summer Afternoon:
 * tronco curvo anillado + 8-9 frondas con nervio central curvo y hojuelas puntiagudas reales.
 */
export function buildPalmTreeGeometry(seed = 202) {
  const rand = mulberry32(seed);
  const parts = [];

  const trunkCol1 = 0x8d6e54;
  const trunkCol2 = 0x7c5f48;
  const stemCol = 0x3b6e44;
  const frondLit = 0x2c7c4e;
  const frondDeep = 0x1b5c41;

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

  // Corona de frondas pinnadas con hojuelas puntiagudas a ambos lados del nervio
  const frondCount = 8 + Math.floor(rand() * 2);
  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (rand() - 0.5) * 0.28;
    const frondLen = 2.1 + rand() * 0.55;
    const archPeak = 0.65 + rand() * 0.28;
    const frondColor = f % 2 === 0 ? frondLit : frondDeep;

    const fSegs = 6;
    let fp = topPos.clone();
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let s = 1; s <= fSegs; s++) {
      const t = s / fSegs;
      const out = t * frondLen;
      const archY = Math.sin(t * Math.PI * 0.72) * archPeak - t * t * 0.92;
      const next = new THREE.Vector3(
        topPos.x + cosY * out,
        topPos.y + archY,
        topPos.z + sinY * out
      );
      const segVec = new THREE.Vector3().subVectors(next, fp);
      const len = segVec.length();

      // Nervio central fino del tallo de la fronda
      const rib = new THREE.CylinderGeometry(0.025 * (1.2 - t), 0.032 * (1.2 - t), len * 1.05, 4);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), segVec.clone().normalize());
      rib.applyQuaternion(q);
      const mid = fp.clone().lerp(next, 0.5);
      rib.translate(mid.x, mid.y, mid.z);
      parts.push(colorizeGeometry(rib, stemCol));
      rib.dispose();

      // Pares de hojuelas puntiagudas brotando hacia izquierda y derecha
      const leafSize = Math.sin(t * Math.PI * 0.88) * 0.68 + 0.16;
      const leafWidth = 0.16 + Math.sin(t * Math.PI) * 0.08;
      const droop = 0.22 + t * 0.18;

      for (const side of [-1, 1]) {
        const lf = makePalmLeaflet(leafSize, leafWidth, droop, frondColor);
        // Orientar hacia afuera en ángulo V hacia adelante respecto al tallo
        const leafYaw = -yaw + side * (Math.PI * 0.42 - t * 0.14);
        lf.rotateY(leafYaw);
        lf.translate(mid.x, mid.y, mid.z);
        parts.push(lf);
      }

      fp = next;
    }

    // Hojuela terminal en la punta de la fronda
    const tipLeaf = makePalmLeaflet(0.45, 0.14, 0.24, frondColor);
    tipLeaf.rotateY(-yaw);
    tipLeaf.translate(fp.x, fp.y, fp.z);
    parts.push(tipLeaf);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
