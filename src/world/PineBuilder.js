import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Construye un pino cónico detallado estilo Summer Afternoon / Ghibli:
 * - Tronco orgánico ligeramente curvado con raíces acampanadas y vetas dibujadas.
 * - 6 a 7 faldones de ramas superpuestas con curvatura cóncava, racimos de agujas
 *   festoneados y sombras profundas bajo cada nivel.
 * - Geometría de líneas de tinta dibujadas a mano (contornos discontinuos de ramas,
 *   nervios radiales de faldones, trazos de agujas y líneas verticales de corteza),
 *   sincronizadas con el balanceo del viento (aHeightFactor + aSwayMask).
 */
export function buildConicalPine(seed = 404) {
  const rand = mulberry32(seed);
  const totalHeight = 6.6 + rand() * 1.6;
  const trunkH = totalHeight * 0.74;
  const trunkBaseR = 0.24 + rand() * 0.05;
  const leanX = (rand() - 0.5) * 0.22;
  const leanZ = (rand() - 0.5) * 0.22;

  // Helpers para líneas de tinta sincronizadas
  const linePos = [];
  const lineHeight = [];
  const lineSway = [];

  function pushLine(ax, ay, az, bx, by, bz, swayMask = 1.0) {
    linePos.push(ax, ay, az, bx, by, bz);
    lineHeight.push(
      Math.max(0, Math.min(1, ay / totalHeight)),
      Math.max(0, Math.min(1, by / totalHeight)),
    );
    lineSway.push(swayMask, swayMask);
  }

  // -----------------------------------------------------------------------
  // 1) TRONCO ORGÁNICO CON RAÍCES ACAMPANADAS Y TRAZOS DE CORTEZA
  // -----------------------------------------------------------------------
  const tSegs = 10;
  const tRings = 7;
  const tPos = [];
  const tIdx = [];
  const rootPhase = rand() * Math.PI * 2;
  const trunkRingPts = [];

  for (let r = 0; r <= tRings; r++) {
    const rt = r / tRings;
    const y = -0.18 + rt * (trunkH + 0.18);
    const cx = leanX * rt * rt;
    const cz = leanZ * rt * rt;
    const rootFlare = 1.0 + 0.45 * Math.pow(1.0 - rt, 3.2);
    const baseR = trunkBaseR * (1.0 - rt * 0.72) * rootFlare;
    const ring = [];

    for (let s = 0; s < tSegs; s++) {
      const ang = (s / tSegs) * Math.PI * 2;
      const rootLobe = 1.0 + 0.16 * Math.pow(1.0 - rt, 2.5) * Math.sin(ang * 4.0 + rootPhase);
      const barkRib = 1.0 + 0.04 * Math.sin(ang * 7.0 + r * 0.9);
      const rad = baseR * rootLobe * barkRib;
      const px = cx + Math.cos(ang) * rad;
      const pz = cz + Math.sin(ang) * rad;
      tPos.push(px, y, pz);
      ring.push([px, y, pz]);
    }
    trunkRingPts.push(ring);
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

  // Trazos verticales discontinuos de corteza en el tronco visible (inferior)
  for (let s = 0; s < tSegs; s++) {
    if (rand() > 0.62) continue;
    for (let r = 0; r < 3; r++) {
      if (rand() > 0.72) continue;
      const p0 = trunkRingPts[r][s];
      const p1 = trunkRingPts[r + 1][s];
      const out = 1.04;
      pushLine(
        p0[0] * out, p0[1], p0[2] * out,
        p1[0] * out, p1[1], p1[2] * out,
        0.0,
      );
    }
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setIndex(tIdx);
  trunkGeo.computeVertexNormals();
  trunkGeo.computeBoundingSphere();

  // -----------------------------------------------------------------------
  // 2) 6 A 7 FALDONES DE RAMAS DE PINO CON RACIMOS DE AGUJAS Y TINTA
  // -----------------------------------------------------------------------
  const tierCount = 6 + Math.floor(rand() * 2);
  const positions = [];
  const normals = [];
  const heightFactors = [];
  const colorVars = [];
  const creviceAOs = [];
  const indices = [];

  const colorVar = rand() * 0.65;
  let vOffset = 0;

  for (let t = 0; t < tierCount; t++) {
    const frac = t / (tierCount - 1); // 0 base -> 1 cúspide
    const isTop = t === tierCount - 1;
    const baseY = totalHeight * (0.17 + frac * 0.66);
    const tierH = totalHeight * (isTop ? 0.24 : (0.27 - frac * 0.08));
    const baseR = (2.25 - frac * 1.62) * (0.94 + rand() * 0.12);

    const cx = leanX * Math.pow(baseY / totalHeight, 1.4) + (rand() - 0.5) * 0.08;
    const cz = leanZ * Math.pow(baseY / totalHeight, 1.4) + (rand() - 0.5) * 0.08;

    const segs = isTop ? 18 : 28;
    const rings = isTop ? 4 : 5;
    const phase = rand() * Math.PI * 2;
    const phase2 = rand() * Math.PI * 2;
    const lobeFreq = isTop ? 5 : (6 + (t % 3));

    const gridPts = [];

    for (let r = 0; r <= rings; r++) {
      const rt = r / rings; // 0 borde inferior -> 1 cúspide del faldón
      const y = baseY + rt * tierH;

      // Curvatura cóncava elegante tipo abeto/pino (se abre hacia afuera en el borde)
      const flareCurve = Math.pow(1.0 - rt, isTop ? 1.05 : 1.18);
      const rad = baseR * flareCurve;
      const ring = [];

      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;

        // Ramas principales con muescas marcadas entre racimos
        const primaryWave = 0.5 + 0.5 * Math.sin(ang * lobeFreq + phase);
        const boughLobe = Math.pow(primaryWave, 0.72);
        // Sub-racimos de agujas en el borde exterior
        const needleTuft = Math.sin(ang * lobeFreq * 2.0 + phase2) * 0.075;
        const asym = 1.0 + 0.08 * Math.sin(ang * 2.0 + t * 1.7);

        const edgeInfluence = Math.pow(1.0 - rt, 0.75);
        const scallop = (0.82 + 0.34 * boughLobe + needleTuft) * asym;
        const finalR = rad * (1.0 + (scallop - 1.0) * edgeInfluence);

        // Caída orgánica de las puntas de cada rama y ligero levantamiento en las muescas
        const droop = (0.20 * boughLobe - 0.05) * (1.0 - rt) * (1.0 - frac * 0.45);
        const tipLift = (r === 0 ? 0.035 * boughLobe : 0.0);

        const px = cx + Math.cos(ang) * finalR;
        const pz = cz + Math.sin(ang) * finalR;
        const py = y - droop + tipLift;

        ring.push({ x: px, y: py, z: pz, lobe: boughLobe, ang, r: finalR });
        positions.push(px, py, pz);
        normals.push(0, 0, 0);
        heightFactors.push(Math.max(0, Math.min(1, py / totalHeight)));
        colorVars.push(colorVar);

        // Sombra ambiental rica en muescas entre ramas y cerca de la base de cada nivel
        const notchAO = 0.62 + 0.38 * boughLobe;
        const tierAO = 0.34 + 0.66 * Math.pow(rt, 0.72);
        creviceAOs.push(Math.max(0.18, Math.min(1.0, notchAO * tierAO)));
      }
      gridPts.push(ring);
    }

    // Triángulos exteriores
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

    // Cerrar la base inferior de cada faldón con sombra profunda
    const centerIdx = vOffset + (rings + 1) * segs;
    positions.push(cx, baseY + 0.14, cz);
    normals.push(0, -1, 0);
    heightFactors.push(Math.max(0, Math.min(1, baseY / totalHeight)));
    colorVars.push(colorVar);
    creviceAOs.push(0.14);
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      indices.push(centerIdx, vOffset + s, vOffset + sNext);
    }

    vOffset += (rings + 1) * segs + 1;

    // ---------------------------------------------------------------------
    // 3) LÍNEAS DE TINTA DIBUJADAS A MANO SOBRE ESTE FALDÓN
    // ---------------------------------------------------------------------
    // 3a) Contorno festoneado discontinuo del borde inferior de las ramas
    const rim = gridPts[0];
    for (let s = 0; s < segs; s++) {
      // Omitir algunos tramos cortos para lograr un trazo vivo y no uniforme
      if (rand() > 0.78) continue;
      const p0 = rim[s];
      const p1 = rim[(s + 1) % segs];
      const wob0 = (rand() - 0.5) * 0.014;
      const wob1 = (rand() - 0.5) * 0.014;
      pushLine(
        p0.x, p0.y + wob0, p0.z,
        p1.x, p1.y + wob1, p1.z,
        1.0,
      );
    }

    // 3b) Nervios radiales en las crestas y valles de cada rama (dan volumen dibujado)
    for (let s = 0; s < segs; s++) {
      const pRim = gridPts[0][s];
      const pPrev = gridPts[0][(s - 1 + segs) % segs];
      const pNext = gridPts[0][(s + 1) % segs];
      const isPeak = pRim.lobe >= pPrev.lobe && pRim.lobe >= pNext.lobe;
      const isValley = pRim.lobe <= pPrev.lobe && pRim.lobe <= pNext.lobe;

      if (isPeak || (isValley && !isTop)) {
        const startR = isPeak ? 0 : 1;
        const endR = isPeak ? Math.min(rings - 1, 3) : Math.min(rings - 1, 2);
        for (let r = startR; r < endR; r++) {
          if (rand() > 0.80) continue;
          const a = gridPts[r][s];
          const b = gridPts[r + 1][s];
          // Desplazar levemente hacia afuera respecto al eje del faldón
          const out = 1.018;
          pushLine(
            cx + (a.x - cx) * out, a.y + 0.01, cz + (a.z - cz) * out,
            cx + (b.x - cx) * out, b.y + 0.01, cz + (b.z - cz) * out,
            1.0,
          );
        }
      }

      // 3c) Pequeños trazos de agujas/flecos diagonales cerca del borde de las ramas
      if (!isTop && isPeak && rand() < 0.85) {
        const a = gridPts[1][s];
        const left = gridPts[0][(s - 1 + segs) % segs];
        const right = gridPts[0][(s + 1) % segs];
        const out = 1.022;
        if (rand() < 0.78) {
          pushLine(
            cx + (a.x - cx) * out, a.y + 0.012, cz + (a.z - cz) * out,
            cx + ((a.x + left.x) * 0.5 - cx) * out, (a.y + left.y) * 0.5 + 0.008, cz + ((a.z + left.z) * 0.5 - cz) * out,
            1.0,
          );
        }
        if (rand() < 0.78) {
          pushLine(
            cx + (a.x - cx) * out, a.y + 0.012, cz + (a.z - cz) * out,
            cx + ((a.x + right.x) * 0.5 - cx) * out, (a.y + right.y) * 0.5 + 0.008, cz + ((a.z + right.z) * 0.5 - cz) * out,
            1.0,
          );
        }
      }
    }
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

  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  lineGeometry.setAttribute('aHeightFactor', new THREE.Float32BufferAttribute(lineHeight, 1));
  lineGeometry.setAttribute('aSwayMask', new THREE.Float32BufferAttribute(lineSway, 1));
  lineGeometry.computeBoundingSphere();

  return { canopyGeometry, trunkGeometry: trunkGeo, lineGeometry };
}
