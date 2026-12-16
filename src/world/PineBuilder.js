import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Construye un pino cónico frondoso de alta densidad poligonal (~5,000+ triángulos)
 * 100% coherente con el estilo escultórico Voronoi cel-shaded del resto de árboles y arbustos:
 * - Sin líneas de tinta.
 * - 6 a 7 faldones superpuestos de ramas de pino con grosor volumétrico real en el borde,
 *   caída orgánica en las puntas y relieve Voronoi de racimos de agujas (crestas y hendiduras AO).
 * - Tronco orgánico ahusado con raíces acampanadas.
 */
export function buildConicalPine(seed = 404) {
  const rand = mulberry32(seed);
  const totalHeight = 6.8 + rand() * 1.5;
  const trunkH = totalHeight * 0.74;
  const trunkBaseR = 0.25 + rand() * 0.05;
  const leanX = (rand() - 0.5) * 0.20;
  const leanZ = (rand() - 0.5) * 0.20;

  // -----------------------------------------------------------------------
  // 1) TRONCO ORGÁNICO AHUSADO CON RAÍCES ACAMPANADAS
  // -----------------------------------------------------------------------
  const tSegs = 12;
  const tRings = 8;
  const tPos = [];
  const tIdx = [];
  const rootPhase = rand() * Math.PI * 2;

  for (let r = 0; r <= tRings; r++) {
    const rt = r / tRings;
    const y = -0.18 + rt * (trunkH + 0.18);
    const cx = leanX * rt * rt;
    const cz = leanZ * rt * rt;
    const rootFlare = 1.0 + 0.48 * Math.pow(1.0 - rt, 3.0);
    const baseR = trunkBaseR * (1.0 - rt * 0.74) * rootFlare;

    for (let s = 0; s < tSegs; s++) {
      const ang = (s / tSegs) * Math.PI * 2;
      const rootLobe = 1.0 + 0.18 * Math.pow(1.0 - rt, 2.4) * Math.sin(ang * 4.0 + rootPhase);
      const barkRib = 1.0 + 0.035 * Math.sin(ang * 7.0 + r * 0.8);
      const rad = baseR * rootLobe * barkRib;
      tPos.push(cx + Math.cos(ang) * rad, y, cz + Math.sin(ang) * rad);
    }
  }

  for (let r = 0; r < tRings; r++) {
    for (let s = 0; s < tSegs; s++) {
      const sn = (s + 1) % tSegs;
      const a = r * tSegs + s;
      const b = r * tSegs + sn;
      const c = (r + 1) * tSegs + s;
      const d = (r + 1) * tSegs + sn;
      tIdx.push(a, c, b, b, c, d);
    }
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setIndex(tIdx);
  trunkGeo.computeVertexNormals();
  trunkGeo.computeBoundingSphere();

  // -----------------------------------------------------------------------
  // 2) COPA DE PINO DE ALTA RESOLUCIÓN CON RACIMOS VORONOI Y BORDE VOLUMÉTRICO
  // -----------------------------------------------------------------------
  const tierCount = 6 + Math.floor(rand() * 2);
  const positions = [];
  const normals = [];
  const heightFactors = [];
  const colorVars = [];
  const creviceAOs = [];
  const indices = [];

  const colorVar = rand() * 0.5;
  let vOffset = 0;

  for (let t = 0; t < tierCount; t++) {
    const frac = t / (tierCount - 1); // 0 abajo -> 1 cúspide
    const isTop = t === tierCount - 1;
    const baseY = totalHeight * (0.17 + frac * 0.65);
    const tierH = totalHeight * (isTop ? 0.25 : (0.28 - frac * 0.08));
    const baseR = (2.28 - frac * 1.66) * (0.95 + rand() * 0.10);

    const cx = leanX * Math.pow(baseY / totalHeight, 1.4) + (rand() - 0.5) * 0.07;
    const cz = leanZ * Math.pow(baseY / totalHeight, 1.4) + (rand() - 0.5) * 0.07;

    // Alta densidad poligonal para que cada faldón luzca frondoso, tallado y nada básico
    const segs = isTop ? 28 : 42;
    const upperRings = isTop ? 7 : 9;
    // 2 anillos inferiores redondeados para dar espesor real al borde de las ramas
    const totalRings = upperRings + 2;

    const phase = rand() * Math.PI * 2;
    const phase2 = rand() * Math.PI * 2;
    const lobeFreq = isTop ? 5 : (6 + (t % 3));

    // Centros de racimos Voronoi distribuidos sobre el faldón (mismo lenguaje que TreeBuilder/BushBuilder)
    const clumpCount = isTop ? 14 : 22;
    const clumps = [];
    for (let c = 0; c < clumpCount; c++) {
      const ca = (c / clumpCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const crt = 0.08 + rand() * 0.78;
      const cr = baseR * Math.pow(1.0 - crt, 1.12);
      clumps.push({
        x: Math.cos(ca) * cr,
        y: crt * tierH,
        z: Math.sin(ca) * cr,
        radius: (0.42 + rand() * 0.34) * (1.0 - frac * 0.42),
        puff: (0.16 + rand() * 0.16) * (1.0 - frac * 0.35),
      });
    }

    const skirtThickness = (0.26 - frac * 0.12) * (isTop ? 0.75 : 1.0);

    for (let r = 0; r <= totalRings; r++) {
      let rt; // 0 en el borde más saliente -> 1 en la cúspide
      let underOffsetY = 0;
      let underRadMult = 1.0;
      let isUnder = false;

      if (r === 0) {
        // Anillo interior bajo el faldón (grosor inferior redondeado)
        rt = 0.0;
        underOffsetY = -skirtThickness * 0.85;
        underRadMult = 0.74;
        isUnder = true;
      } else if (r === 1) {
        // Borde inferior curvo del espesor de las ramas
        rt = 0.0;
        underOffsetY = -skirtThickness * 0.42;
        underRadMult = 0.96;
        isUnder = true;
      } else {
        rt = (r - 2) / upperRings;
      }

      const yBase = baseY + rt * tierH + underOffsetY;
      const flareCurve = Math.pow(Math.max(0, 1.0 - rt), isTop ? 1.06 : 1.16);
      const radBase = baseR * flareCurve * underRadMult;

      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);

        // Ramas principales con lóbulos frondosos y muescas entre brazos
        const primaryWave = 0.5 + 0.5 * Math.sin(ang * lobeFreq + phase);
        const boughLobe = Math.pow(primaryWave, 0.68);
        // Sub-racimos secundarios de agujas
        const needleWave = 0.5 + 0.5 * Math.sin(ang * lobeFreq * 2.0 + phase2);
        const fineTuft = Math.sin(ang * lobeFreq * 3.0 + phase * 1.7) * 0.035;
        const asym = 1.0 + 0.08 * Math.sin(ang * 2.0 + t * 1.9);

        const edgeInfluence = Math.pow(1.0 - rt, 0.65);
        const scallop = (0.80 + 0.32 * boughLobe + 0.09 * needleWave + fineTuft) * asym;
        let finalR = radBase * (1.0 + (scallop - 1.0) * edgeInfluence);

        // Caída natural de las ramas hacia los extremos
        const droop = (0.24 * boughLobe + 0.05 * needleWave - 0.05) * (1.0 - rt) * (1.0 - frac * 0.42);
        let lx = cosA * finalR;
        let ly = (yBase - baseY) - droop;
        let lz = sinA * finalR;

        // Relieve Voronoi 3D: agrupa los vértices en racimos abultados con hendiduras nítidas
        let best1 = 999.0;
        let best2 = 999.0;
        let bestPuff = 0.14;
        for (let c = 0; c < clumps.length; c++) {
          const cl = clumps[c];
          const dx = lx - cl.x;
          const dy = (ly - cl.y) * 1.25;
          const dz = lz - cl.z;
          const d = Math.hypot(dx, dy, dz) / cl.radius;
          if (d < best1) {
            best2 = best1;
            best1 = d;
            bestPuff = cl.puff;
          } else if (d < best2) {
            best2 = d;
          }
        }

        // Factor de abultamiento del racimo y profundidad de hendidura entre racimos vecinos
        const puffFactor = Math.max(0, 1.0 - best1 * 0.85);
        const borderGap = Math.max(0, Math.min(1, (best2 - best1) * 2.2));
        const displace = (puffFactor * bestPuff * (0.45 + 0.55 * borderGap)) * (1.0 - rt * 0.72);

        if (r < totalRings) {
          lx += cosA * displace;
          lz += sinA * displace;
          ly += displace * (isUnder ? -0.35 : 0.42);
        }

        const px = cx + lx;
        const py = baseY + ly;
        const pz = cz + lz;

        positions.push(px, py, pz);
        normals.push(0, 0, 0);
        heightFactors.push(Math.max(0, Math.min(1, py / totalHeight)));
        colorVars.push(colorVar);

        // AO de hendiduras Voronoi + sombra profunda bajo el espesor de cada faldón
        const voronoiAO = 0.42 + 0.58 * borderGap;
        const notchAO = 0.65 + 0.35 * boughLobe;
        const tierAO = isUnder
          ? (r === 0 ? 0.16 : 0.30)
          : (0.46 + 0.54 * Math.pow(rt, 0.55));
        creviceAOs.push(Math.max(0.14, Math.min(1.0, voronoiAO * notchAO * tierAO)));
      }
    }

    // Triángulos exteriores del faldón (incluyendo borde inferior curvo)
    for (let r = 0; r < totalRings; r++) {
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        const a = vOffset + r * segs + s;
        const b = vOffset + r * segs + sNext;
        const c = vOffset + (r + 1) * segs + s;
        const d = vOffset + (r + 1) * segs + sNext;
        indices.push(a, c, b, b, c, d);
      }
    }

    // Cerrar el centro inferior del faldón con sombra profunda
    const centerIdx = vOffset + (totalRings + 1) * segs;
    positions.push(cx, baseY - skirtThickness * 0.55, cz);
    normals.push(0, -1, 0);
    heightFactors.push(Math.max(0, Math.min(1, baseY / totalHeight)));
    colorVars.push(colorVar);
    creviceAOs.push(0.12);
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      indices.push(centerIdx, vOffset + s, vOffset + sNext);
    }

    vOffset += (totalRings + 1) * segs + 1;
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
