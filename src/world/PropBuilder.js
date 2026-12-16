import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';

/**
 * Farol / poste de calle estilizado (como los postes de la carretera de Summer Afternoon).
 */
export function buildStreetLampGeometry() {
  const parts = [];
  const poleCol = 0x57615a;
  const capCol = 0x454e48;
  const bulbCol = 0xfff3cf;

  const pole = new THREE.CylinderGeometry(0.06, 0.10, 4.6, 8);
  pole.translate(0, 2.3, 0);
  parts.push(colorizeGeometry(pole, poleCol));
  pole.dispose();

  const base = new THREE.CylinderGeometry(0.15, 0.18, 0.35, 8);
  base.translate(0, 0.17, 0);
  parts.push(colorizeGeometry(base, capCol));
  base.dispose();

  // Brazo curvo superior
  const arm = new THREE.BoxGeometry(0.95, 0.08, 0.08);
  arm.rotateZ(0.18);
  arm.translate(0.45, 4.62, 0);
  parts.push(colorizeGeometry(arm, poleCol));
  arm.dispose();

  // Pantalla y ampolleta cálida
  const shade = new THREE.ConeGeometry(0.28, 0.20, 8);
  shade.translate(0.90, 4.65, 0);
  parts.push(colorizeGeometry(shade, capCol));
  shade.dispose();

  const bulb = new THREE.SphereGeometry(0.12, 8, 6);
  bulb.translate(0.90, 4.52, 0);
  parts.push(colorizeGeometry(bulb, bulbCol));
  bulb.dispose();

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Banca de madera veraniega para plazas o miradores en las colinas.
 */
export function buildWoodenBenchGeometry() {
  const parts = [];
  const wood = 0xb5885c;
  const woodDark = 0x976e47;
  const legCol = 0x56605c;

  const makeBox = (w, h, d, x, y, z, col, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    const c = colorizeGeometry(g, col);
    g.dispose();
    return c;
  };

  // Tablas del asiento (encima de los soportes)
  parts.push(makeBox(1.85, 0.07, 0.17, 0, 0.49, 0.11, wood));
  parts.push(makeBox(1.85, 0.07, 0.17, 0, 0.49, -0.08, woodDark));
  // Respaldo de madera por DELANTE de los fierros verticales
  parts.push(makeBox(1.85, 0.07, 0.16, 0, 0.76, -0.16, wood, 1.42));
  parts.push(makeBox(1.85, 0.07, 0.16, 0, 0.95, -0.19, woodDark, 1.42));

  // Patas y soportes metálicos por DETRÁS del respaldo
  for (const sx of [-0.72, 0.72]) {
    parts.push(makeBox(0.08, 0.46, 0.08, sx, 0.23, 0.13, legCol));
    parts.push(makeBox(0.08, 0.96, 0.08, sx, 0.48, -0.24, legCol));
    parts.push(makeBox(0.08, 0.08, 0.44, sx, 0.42, -0.05, legCol));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}
