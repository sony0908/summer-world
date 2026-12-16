import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Esfera geodésica indexada de alta resolución (detail = 3 -> 642 vértices, 1280 triángulos)
 * para copas frondosas talladas con Voronoi y crestas angulares, igual que los arbustos.
 */
function createHighPolySphere(detail = 3) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  });

  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let d = 0; d < detail; d++) {
    const midCache = new Map();
    const getMid = (i1, i2) => {
      const key = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
      if (midCache.has(key)) return midCache.get(key);
      const v1 = verts[i1];
      const v2 = verts[i2];
      const mx = (v1[0] + v2[0]) * 0.5;
      const my = (v1[1] + v2[1]) * 0.5;
      const mz = (v1[2] + v2[2]) * 0.5;
      const l = Math.hypot(mx, my, mz) || 1;
      const idx = verts.length;
      verts.push([mx / l, my / l, mz / l]);
      midCache.set(key, idx);
      return idx;
    };

    const nextFaces = [];
    for (const [a, b, c] of faces) {
      const ab = getMid(a, b);
      const bc = getMid(b, c);
      const ca = getMid(c, a);
      nextFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = nextFaces;
  }

  return { verts, faces };
}

const HI_SPHERE = createHighPolySphere(3);

function randomUnitVec(rand) {
  const z = rand() * 2 - 1;
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

/**
 * Añade un tubo orgánico ahusado (tronco o rama) siguiendo una polilínea 3D
 * con radios variables a los arrays acumulados de posiciones, normales e índices.
 */
function appendOrganicTube(points, radii, radialSegs, posArr, normArr, idxArr) {
  const baseVert = posArr.length / 3;
  const up = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i === 0) {
      tangent.subVectors(points[1], p).normalize();
    } else if (i === points.length - 1) {
      tangent.subVectors(p, points[i - 1]).normalize();
    } else {
      tangent.subVectors(points[i + 1], points[i - 1]).normalize();
    }

    const ref = Math.abs(tangent.y) > 0.92 ? altUp : up;
    normal.crossVectors(ref, tangent).normalize();
    binormal.crossVectors(tangent, normal).normalize();

    const r = radii[i];
    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const nx = normal.x * ca + binormal.x * sa;
      const ny = normal.y * ca + binormal.y * sa;
      const nz = normal.z * ca + binormal.z * sa;

      posArr.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      normArr.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < points.length - 1; i++) {
    const ring0 = baseVert + i * radialSegs;
    const ring1 = baseVert + (i + 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      const a = ring0 + s;
      const b = ring0 + sNext;
      const c = ring1 + s;
      const d = ring1 + sNext;
      idxArr.push(a, b, c, b, d, c);
    }
  }
}

/**
 * Construye árboles procedurales estilo Summer Afternoon:
 * - Troncos orgánicos ligeramente curvos con bifurcaciones y alguna ramita lateral.
 * - Copas frondosas multi-lóbulo esculpidas con Voronoi + ruido angular de crestas.
 */
export function buildTrees(seed, noise, getHeight, rockFootprints = []) {
  const rand = mulberry32(seed ^ 0x3c6ef372);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;

  const trees = [];
  const trunkFootprints = [];

  // Distribuir ~26 árboles formando pequeños bosquecillos + árboles solitarios en colinas
  const groveCenters = [];
  for (let g = 0; g < 6; g++) {
    const a = (g / 6) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const rad = 16 + rand() * (playRadius - 24);
    groveCenters.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad });
  }

  const targetCount = 26;
  for (let i = 0; i < targetCount; i++) {
    let tx = 0;
    let tz = 0;
    let valid = false;

    for (let tries = 0; tries < 30; tries++) {
      if (i < 18) {
        // Agrupados en bosquecillos cálidos (como en image.png)
        const grove = groveCenters[i % groveCenters.length];
        const ga = rand() * Math.PI * 2;
        const gd = 3.5 + Math.sqrt(rand()) * 11.5;
        tx = grove.x + Math.cos(ga) * gd;
        tz = grove.z + Math.sin(ga) * gd;
      } else {
        // Árboles solitarios en colinas
        const ang = rand() * Math.PI * 2;
        const rad = 12 + Math.sqrt(rand()) * (playRadius - 16);
        tx = Math.cos(ang) * rad;
        tz = Math.sin(ang) * rad;
      }

      if (Math.hypot(tx, tz) > playRadius - 5) continue;
      if (Math.hypot(tx - spawnX, tz - spawnZ) < 10.5) continue;

      const h0 = getHeight(tx, tz);
      const slope = Math.hypot(
        getHeight(tx + 0.8, tz) - h0,
        getHeight(tx, tz + 0.8) - h0
      ) / 0.8;
      if (slope > 0.23) continue;

      let blocked = false;
      for (const rf of rockFootprints) {
        if (Math.hypot(tx - rf.x, tz - rf.z) < rf.r + 1.6) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (const tf of trunkFootprints) {
        if (Math.hypot(tx - tf.x, tz - tf.z) < 4.8) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        valid = true;
        break;
      }
    }

    if (!valid) continue;

    // Variedad de tamaños: árboles grandes majestuosos y árboles medianos
    const isHero = rand() > 0.45;
    const trunkH = isHero ? 3.2 + rand() * 1.6 : 2.3 + rand() * 1.1;
    const trunkR = isHero ? 0.24 + rand() * 0.08 : 0.17 + rand() * 0.06;
    const canopyScale = isHero ? 2.4 + rand() * 0.95 : 1.55 + rand() * 0.65;

    const bendAng = rand() * Math.PI * 2;
    const bendAmp = 0.28 + rand() * 0.42;

    // Definir 2 o 3 grandes lóbulos frondosos por copa (silueta nube/árbol Ghibli)
    const lobeCount = isHero ? (rand() > 0.35 ? 3 : 2) : 2;
    const canopyLobes = [];

    // Lóbulo central/superior principal
    canopyLobes.push({
      ox: Math.cos(bendAng) * bendAmp * 0.8,
      oy: trunkH + canopyScale * 0.78,
      oz: Math.sin(bendAng) * bendAmp * 0.8,
      sx: canopyScale * (1.02 + rand() * 0.24),
      sy: canopyScale * (0.86 + rand() * 0.22),
      sz: canopyScale * (0.98 + rand() * 0.24),
      seed: rand() * 100,
    });

    // Lóbulos secundarios envolventes
    const sideBase = rand() * Math.PI * 2;
    for (let l = 1; l < lobeCount; l++) {
      const la = sideBase + (l / (lobeCount - 1)) * Math.PI * 1.35 + (rand() - 0.5) * 0.6;
      const dist = canopyScale * (0.48 + rand() * 0.28);
      const lScale = canopyScale * (0.66 + rand() * 0.24);
      canopyLobes.push({
        ox: Math.cos(bendAng) * bendAmp * 0.6 + Math.cos(la) * dist,
        oy: trunkH + canopyScale * (0.42 + rand() * 0.44),
        oz: Math.sin(bendAng) * bendAmp * 0.6 + Math.sin(la) * dist,
        sx: lScale * (1.0 + rand() * 0.22),
        sy: lScale * (0.82 + rand() * 0.22),
        sz: lScale * (0.98 + rand() * 0.22),
        seed: rand() * 100,
      });
    }

    // Centros Voronoi propios por lóbulo para esculpir crestas y bolsillos de sombra
    for (const lobe of canopyLobes) {
      const clumpCount = 16 + Math.floor(rand() * 7);
      lobe.clumps = [];
      for (let c = 0; c < clumpCount; c++) {
        const dir = randomUnitVec(rand);
        lobe.clumps.push({
          x: dir[0],
          y: dir[1],
          z: dir[2],
          puff: 0.14 + rand() * 0.14,
        });
      }
    }

    trees.push({
      x: tx,
      z: tz,
      trunkH,
      trunkR,
      bendAng,
      bendAmp,
      hasLowerTwig: rand() > 0.35,
      twigAng: rand() * Math.PI * 2,
      colorVar: rand(),
      canopyLobes,
    });

    trunkFootprints.push({ x: tx, z: tz, r: trunkR * 2.2 });
  }

  // =========================================================================
  // 1) CONSTRUIR TRONCOS Y RAMAS ORGÁNICAS
  // =========================================================================
  const trunkPos = [];
  const trunkNorm = [];
  const trunkIdx = [];

  for (const tree of trees) {
    const groundY = getHeight(tree.x, tree.z);
    const cosB = Math.cos(tree.bendAng);
    const sinB = Math.sin(tree.bendAng);

    // Tronco principal en curva orgánica S suave, enterrado 55cm bajo el terreno
    const segs = 5;
    const mainPts = [];
    const mainRadii = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const y = groundY - 0.55 + t * (tree.trunkH + 0.95);
      const curve = Math.sin(t * Math.PI * 0.95) * tree.bendAmp;
      const x = tree.x + cosB * curve;
      const z = tree.z + sinB * curve;
      // Raíz ligeramente ensanchada en la base, afinándose hacia arriba
      const flare = t < 0.2 ? (1.0 - t / 0.2) * 0.35 : 0.0;
      const r = tree.trunkR * (1.0 - t * 0.42 + flare);
      mainPts.push(new THREE.Vector3(x, y, z));
      mainRadii.push(r);
    }
    appendOrganicTube(mainPts, mainRadii, 7, trunkPos, trunkNorm, trunkIdx);

    // Ramas principales conectando la parte alta del tronco hacia cada lóbulo de copa
    const forkOrigin = mainPts[segs - 1];
    for (let l = 1; l < tree.canopyLobes.length; l++) {
      const lobe = tree.canopyLobes[l];
      const target = new THREE.Vector3(
        tree.x + lobe.ox * 0.72,
        groundY + lobe.oy - lobe.sy * 0.15,
        tree.z + lobe.oz * 0.72
      );
      const mid = forkOrigin.clone().lerp(target, 0.5);
      mid.y += 0.22;
      appendOrganicTube(
        [forkOrigin, mid, target],
        [tree.trunkR * 0.52, tree.trunkR * 0.36, tree.trunkR * 0.18],
        5,
        trunkPos,
        trunkNorm,
        trunkIdx
      );
    }

    // Ramita lateral seca/expuesta opcional (detalle característico del árbol central en image.png)
    if (tree.hasLowerTwig) {
      const startPt = mainPts[Math.floor(segs * 0.62)];
      const ta = tree.twigAng;
      const len = 0.75 + tree.trunkR * 2.4;
      const midPt = new THREE.Vector3(
        startPt.x + Math.cos(ta) * len * 0.55,
        startPt.y + 0.38,
        startPt.z + Math.sin(ta) * len * 0.55
      );
      const tipPt = new THREE.Vector3(
        startPt.x + Math.cos(ta) * len,
        startPt.y + 0.85,
        startPt.z + Math.sin(ta) * len
      );
      appendOrganicTube(
        [startPt, midPt, tipPt],
        [tree.trunkR * 0.36, tree.trunkR * 0.22, tree.trunkR * 0.08],
        5,
        trunkPos,
        trunkNorm,
        trunkIdx
      );
    }
  }

  const trunkGeometry = new THREE.BufferGeometry();
  trunkGeometry.setAttribute('position', new THREE.Float32BufferAttribute(trunkPos, 3));
  trunkGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(trunkNorm, 3));
  trunkGeometry.setIndex(trunkIdx);
  trunkGeometry.computeBoundingSphere();

  // =========================================================================
  // 2) CONSTRUIR COPAS FRONDOSAS VORONOI DE ALTA DENSIDAD
  // =========================================================================
  let totalLobes = 0;
  for (const tree of trees) totalLobes += tree.canopyLobes.length;

  const vertsPerLobe = HI_SPHERE.verts.length;
  const indicesPerLobe = HI_SPHERE.faces.length * 3;
  const totalVerts = totalLobes * vertsPerLobe;
  const totalIndices = totalLobes * indicesPerLobe;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const heightFactors = new Float32Array(totalVerts);
  const colorVars = new Float32Array(totalVerts);
  const creviceAOs = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  let lobeGlobalIdx = 0;

  for (const tree of trees) {
    const groundY = getHeight(tree.x, tree.z);
    // Centro general de toda la copa para calcular normales macro coherentes
    let crownCX = 0, crownCY = 0, crownCZ = 0;
    for (const lobe of tree.canopyLobes) {
      crownCX += tree.x + lobe.ox;
      crownCY += groundY + lobe.oy;
      crownCZ += tree.z + lobe.oz;
    }
    crownCX /= tree.canopyLobes.length;
    crownCY /= tree.canopyLobes.length;
    crownCZ /= tree.canopyLobes.length;

    const crownBottomY = groundY + tree.trunkH * 0.85;
    const crownSpanH = Math.max(1.5, tree.canopyLobes[0].sy * 2.2);

    for (const lobe of tree.canopyLobes) {
      const vOffset = lobeGlobalIdx * vertsPerLobe;
      const iOffset = lobeGlobalIdx * indicesPerLobe;
      const localPts = new Array(vertsPerLobe);

      const cx = tree.x + lobe.ox;
      const cy = groundY + lobe.oy;
      const cz = tree.z + lobe.oz;

      for (let v = 0; v < vertsPerLobe; v++) {
        const [vx, vy, vz] = HI_SPHERE.verts[v];

        // Esculpido Voronoi celular + crestas angulares (mismo ADN que los arbustos)
        let d1 = 999;
        let d2 = 999;
        let bestPuff = 0.16;
        for (let c = 0; c < lobe.clumps.length; c++) {
          const cl = lobe.clumps[c];
          const dist = Math.hypot(vx - cl.x, vy - cl.y, vz - cl.z);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
            bestPuff = cl.puff;
          } else if (dist < d2) {
            d2 = dist;
          }
        }

        const edgeDist = Math.min(1, (d2 - d1) / 0.35);
        const clumpBulge = Math.pow(edgeDist, 0.50) * (bestPuff * 1.45) - (1.0 - edgeDist) * 0.14;

        const n1 = noise.noise3D(vx * 3.4 + lobe.seed, vy * 3.4 - lobe.seed * 0.4, vz * 3.4 + lobe.seed * 0.6);
        const ridge = (1.0 - Math.abs(n1)) * 0.18 - 0.07;

        const r = 0.90 + clumpBulge + ridge;
        // Base de la copa ligeramente más ancha y plana (como en image.png)
        const lowerFlat = vy < -0.2 ? 0.85 : 1.0;

        const wx = cx + vx * r * lobe.sx;
        const wy = cy + vy * r * lobe.sy * lowerFlat;
        const wz = cz + vz * r * lobe.sz;

        localPts[v] = [wx, wy, wz];
        const p3 = (vOffset + v) * 3;
        positions[p3] = wx;
        positions[p3 + 1] = wy;
        positions[p3 + 2] = wz;

        heightFactors[vOffset + v] = Math.max(0, Math.min(1, (wy - crownBottomY) / crownSpanH));
        colorVars[vOffset + v] = tree.colorVar;
        creviceAOs[vOffset + v] = Math.max(0, Math.min(1, edgeDist * 0.85 + 0.15));
      }

      // Normales esculpidas ponderadas por área
      for (let f = 0; f < HI_SPHERE.faces.length; f++) {
        const [ia, ib, ic] = HI_SPHERE.faces[f];
        const A = localPts[ia];
        const B = localPts[ib];
        const C = localPts[ic];

        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
        const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;

        for (const idx of [ia, ib, ic]) {
          const n3 = (vOffset + idx) * 3;
          normals[n3] += nx;
          normals[n3 + 1] += ny;
          normals[n3 + 2] += nz;
        }

        const f3 = iOffset + f * 3;
        indices[f3] = vOffset + ia;
        indices[f3 + 1] = vOffset + ib;
        indices[f3 + 2] = vOffset + ic;
      }

      // Mezclar 72% normal esculpida + 28% normal macro de la copa
      for (let v = 0; v < vertsPerLobe; v++) {
        const n3 = (vOffset + v) * 3;
        const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
        const snx = normals[n3] / len;
        const sny = normals[n3 + 1] / len;
        const snz = normals[n3 + 2] / len;

        const p = localPts[v];
        let dnx = p[0] - crownCX;
        let dny = p[1] - crownCY + 0.35;
        let dnz = p[2] - crownCZ;
        const dlen = Math.hypot(dnx, dny, dnz) || 1;
        dnx /= dlen; dny /= dlen; dnz /= dlen;

        const mx = snx * 0.72 + dnx * 0.28;
        const my = sny * 0.72 + dny * 0.28;
        const mz = snz * 0.72 + dnz * 0.28;
        const mlen = Math.hypot(mx, my, mz) || 1;
        normals[n3] = mx / mlen;
        normals[n3 + 1] = my / mlen;
        normals[n3 + 2] = mz / mlen;
      }

      lobeGlobalIdx++;
    }
  }

  const canopyGeometry = new THREE.BufferGeometry();
  canopyGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  canopyGeometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  canopyGeometry.setAttribute('aHeightFactor', new THREE.BufferAttribute(heightFactors, 1));
  canopyGeometry.setAttribute('aColorVar', new THREE.BufferAttribute(colorVars, 1));
  canopyGeometry.setAttribute('aCreviceAO', new THREE.BufferAttribute(creviceAOs, 1));
  canopyGeometry.setIndex(new THREE.BufferAttribute(indices, 1));
  canopyGeometry.computeBoundingSphere();

  return { canopyGeometry, trunkGeometry, trunkFootprints };
}
