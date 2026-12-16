import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { WORLD_CONFIG } from './TerrainBuilder.js';

/**
 * Esfera geodésica indexada de alta resolución (detail = 3 -> 642 vértices, 1280 triángulos)
 * para copas frondosas talladas con Voronoi y crestas angulares.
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

function makeClumps(rand, count = 18) {
  const clumps = [];
  for (let c = 0; c < count; c++) {
    const dir = randomUnitVec(rand);
    clumps.push({
      x: dir[0],
      y: dir[1],
      z: dir[2],
      puff: 0.14 + rand() * 0.16,
    });
  }
  return clumps;
}

/**
 * Añade un tubo orgánico ahusado (tronco o rama) con winding order exterior correcto.
 */
function appendOrganicTube(points, radii, radialSegs, posArr, normArr, idxArr) {
  const baseVert = posArr.length / 3;
  const tangent = new THREE.Vector3();
  const prevTangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i === 0) {
      tangent.subVectors(points[1], p).normalize();
      // Marco inicial estable usando el eje menos paralelo a la tangente inicial
      const ref = Math.abs(tangent.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      normal.crossVectors(ref, tangent).normalize();
    } else {
      if (i === points.length - 1) {
        tangent.subVectors(p, points[i - 1]).normalize();
      } else {
        tangent.subVectors(points[i + 1], points[i - 1]).normalize();
      }
      // Transporte paralelo: rotar suavemente la normal anterior sin saltos ni estrangulamientos
      rotQuat.setFromUnitVectors(prevTangent, tangent);
      normal.applyQuaternion(rotQuat);
      // Re-ortogonalizar para evitar deriva numérica
      normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
    }

    binormal.crossVectors(tangent, normal).normalize();
    prevTangent.copy(tangent);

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
 * Genera la receta de tronco, ramas y lóbulos de copa según 5 arquetipos botánicos distintos
 * para evitar siluetas repetitivas o redondas.
 */
function createTreeArchetype(rand, archetypeIdx) {
  const yaw = rand() * Math.PI * 2;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rotXZ = (x, z) => [x * cosY - z * sinY, x * sinY + z * cosY];

  const canopyLobes = [];
  const extraBranches = []; // { fromT, toOffset: [x,y,z], rStart, rEnd }
  let trunkH, trunkR, bendAng, bendAmp;

  if (archetypeIdx === 0) {
    // 1) ROBLE ANCHO / SOMBRILLA (copa amplia y asimétrica en 4 masas)
    trunkH = 3.0 + rand() * 1.4;
    trunkR = 0.28 + rand() * 0.08;
    bendAng = yaw;
    bendAmp = 0.35 + rand() * 0.35;
    const sc = 2.1 + rand() * 0.7;

    // Masa principal ancha y aplanada
    const [cx, cz] = rotXZ(0.25, 0);
    canopyLobes.push({
      ox: cx, oy: trunkH + sc * 0.72, oz: cz,
      sx: sc * 1.35, sy: sc * 0.68, sz: sc * 1.12,
      taperTop: 0.15, flatBottom: 0.55, seed: rand() * 100, clumps: makeClumps(rand, 20),
    });

    // 3 brazos laterales asimétricos extendidos
    const offsets = [
      [sc * 0.92, trunkH + sc * 0.42, sc * 0.35, 0.88, 0.54, 0.78],
      [-sc * 0.85, trunkH + sc * 0.55, -sc * 0.25, 0.82, 0.58, 0.82],
      [sc * 0.10, trunkH + sc * 0.38, -sc * 0.88, 0.76, 0.50, 0.74],
    ];
    for (const [lx, ly, lz, sx, sy, sz] of offsets) {
      const [rx, rz] = rotXZ(lx, lz);
      canopyLobes.push({
        ox: rx, oy: ly, oz: rz,
        sx: sc * sx, sy: sc * sy, sz: sc * sz,
        taperTop: 0.10, flatBottom: 0.52, seed: rand() * 100, clumps: makeClumps(rand, 16),
      });
      extraBranches.push({ fromT: 0.72, to: [rx * 0.78, ly - 0.15, rz * 0.78], rStart: trunkR * 0.55, rEnd: trunkR * 0.20 });
    }
  } else if (archetypeIdx === 1) {
    // 2) ÁRBOL ALTO ESBELTO / CIPRÉS ORGÁNICO (silueta vertical ahusada en 3 pisos)
    trunkH = 2.6 + rand() * 1.2;
    trunkR = 0.21 + rand() * 0.06;
    bendAng = yaw;
    bendAmp = 0.22 + rand() * 0.25;
    const sc = 1.45 + rand() * 0.50;

    const tiers = [
      { dy: 0.7, sx: 1.15, sy: 1.05, sz: 1.05, ox: 0.15, oz: 0.0, taper: 0.28 },
      { dy: 2.1, sx: 0.92, sy: 1.15, sz: 0.88, ox: -0.22, oz: 0.18, taper: 0.38 },
      { dy: 3.4, sx: 0.62, sy: 0.95, sz: 0.60, ox: 0.12, oz: -0.10, taper: 0.48 },
    ];
    for (const t of tiers) {
      const [rx, rz] = rotXZ(t.ox * sc, t.oz * sc);
      canopyLobes.push({
        ox: rx, oy: trunkH + t.dy * sc * 0.78, oz: rz,
        sx: sc * t.sx, sy: sc * t.sy, sz: sc * t.sz,
        taperTop: t.taper, flatBottom: 0.72, seed: rand() * 100, clumps: makeClumps(rand, 18),
      });
    }
  } else if (archetypeIdx === 2) {
    // 3) COSTERO INCLINADO POR EL VIENTO (tronco arqueado + follaje barrido a un lado)
    trunkH = 3.2 + rand() * 1.2;
    trunkR = 0.22 + rand() * 0.06;
    bendAng = yaw;
    bendAmp = 1.05 + rand() * 0.65;
    const sc = 1.75 + rand() * 0.55;

    const plumes = [
      [bendAmp * 0.85, trunkH + sc * 0.45, 0.0, 1.38, 0.62, 0.88, 0.18],
      [bendAmp * 1.55, trunkH + sc * 0.65, 0.35, 1.15, 0.52, 0.75, 0.24],
      [bendAmp * 0.35, trunkH + sc * 0.88, -0.45, 0.85, 0.54, 0.72, 0.15],
    ];
    for (const [lx, ly, lz, sx, sy, sz, taper] of plumes) {
      const [rx, rz] = rotXZ(lx, lz);
      canopyLobes.push({
        ox: rx, oy: ly, oz: rz,
        sx: sc * sx, sy: sc * sy, sz: sc * sz,
        taperTop: taper, flatBottom: 0.50, seed: rand() * 100, clumps: makeClumps(rand, 16),
      });
    }
    const [bx, bz] = rotXZ(bendAmp * 1.35, 0.25);
    extraBranches.push({ fromT: 0.78, to: [bx, trunkH + sc * 0.5, bz], rStart: trunkR * 0.50, rEnd: trunkR * 0.18 });
  } else if (archetypeIdx === 3) {
    // 4) TRONCO BIFURCADO EN Y (dos copas separadas a distinta altura con aire entre medio)
    trunkH = 2.0 + rand() * 0.9;
    trunkR = 0.25 + rand() * 0.07;
    bendAng = yaw;
    bendAmp = 0.20 + rand() * 0.22;
    const sc = 1.65 + rand() * 0.55;

    // Rama A (más alta y grande)
    const [ax, az] = rotXZ(1.45, 0.25);
    const ay = trunkH + 2.1 + rand() * 0.8;
    extraBranches.push({ fromT: 0.68, to: [ax, ay, az], rStart: trunkR * 0.64, rEnd: trunkR * 0.24 });
    canopyLobes.push({
      ox: ax * 1.05, oy: ay + sc * 0.45, oz: az * 1.05,
      sx: sc * 1.18, sy: sc * 0.78, sz: sc * 1.02,
      taperTop: 0.18, flatBottom: 0.60, seed: rand() * 100, clumps: makeClumps(rand, 18),
    });

    // Rama B (más baja y extendida hacia el lado opuesto)
    const [bx, bz] = rotXZ(-1.55, -0.35);
    const by = trunkH + 1.15 + rand() * 0.6;
    extraBranches.push({ fromT: 0.58, to: [bx, by, bz], rStart: trunkR * 0.58, rEnd: trunkR * 0.22 });
    canopyLobes.push({
      ox: bx * 1.08, oy: by + sc * 0.35, oz: bz * 1.08,
      sx: sc * 0.98, sy: sc * 0.65, sz: sc * 0.88,
      taperTop: 0.14, flatBottom: 0.55, seed: rand() * 100, clumps: makeClumps(rand, 16),
    });
  } else {
    // 5) PINO / COPA ESCALONADA EN CAPAS (3 plataformas planas angostándose hacia arriba)
    trunkH = 2.4 + rand() * 1.0;
    trunkR = 0.22 + rand() * 0.06;
    bendAng = yaw;
    bendAmp = 0.18 + rand() * 0.20;
    const sc = 1.9 + rand() * 0.55;

    const layers = [
      { dy: 0.35, sx: 1.38, sy: 0.46, sz: 1.28, ox: 0.12, oz: -0.08, taper: 0.34 },
      { dy: 1.55, sx: 1.02, sy: 0.48, sz: 0.98, ox: -0.14, oz: 0.12, taper: 0.40 },
      { dy: 2.65, sx: 0.64, sy: 0.56, sz: 0.62, ox: 0.06, oz: -0.04, taper: 0.52 },
    ];
    for (const l of layers) {
      const [rx, rz] = rotXZ(l.ox * sc, l.oz * sc);
      canopyLobes.push({
        ox: rx, oy: trunkH + l.dy * sc * 0.72, oz: rz,
        sx: sc * l.sx, sy: sc * l.sy, sz: sc * l.sz,
        taperTop: l.taper, flatBottom: 0.38, seed: rand() * 100, clumps: makeClumps(rand, 18),
      });
    }
    // Tronco atraviesa las capas superiores
    trunkH += sc * 1.45;
  }

  return {
    trunkH,
    trunkR,
    bendAng,
    bendAmp,
    hasLowerTwig: rand() > 0.38,
    twigAng: rand() * Math.PI * 2,
    canopyLobes,
    extraBranches,
  };
}

/**
 * Construye árboles procedurales variados (5 arquetipos botánicos distintos)
 * con troncos orgánicos curvos y copas frondosas Voronoi.
 */
export function buildTrees(seed, noise, getHeight, rockFootprints = []) {
  const rand = mulberry32(seed ^ 0x3c6ef372);
  const { playRadius, spawnX, spawnZ } = WORLD_CONFIG;

  const trees = [];
  const trunkFootprints = [];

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
        const grove = groveCenters[i % groveCenters.length];
        const ga = rand() * Math.PI * 2;
        const gd = 3.5 + Math.sqrt(rand()) * 11.5;
        tx = grove.x + Math.cos(ga) * gd;
        tz = grove.z + Math.sin(ga) * gd;
      } else {
        const ang = rand() * Math.PI * 2;
        const rad = 12 + Math.sqrt(rand()) * (playRadius - 16);
        tx = Math.cos(ang) * rad;
        tz = Math.sin(ang) * rad;
      }

      if (Math.hypot(tx, tz) > playRadius - 5) continue;
      if (Math.hypot(tx - spawnX, tz - spawnZ) < 10.5) continue;

      const h0 = getHeight(tx, tz);
      if (h0 < 1.65) continue;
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
        if (Math.hypot(tx - tf.x, tz - tf.z) < 5.0) {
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

    // Alternar arquetipos garantizando variedad en cada bosquecillo
    const archetypeIdx = (i + Math.floor(rand() * 2)) % 5;
    const recipe = createTreeArchetype(rand, archetypeIdx);

    trees.push({
      x: tx,
      z: tz,
      colorVar: rand(),
      ...recipe,
    });

    trunkFootprints.push({ x: tx, z: tz, r: recipe.trunkR * 2.2 });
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

    const segs = 5;
    const mainPts = [];
    const mainRadii = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const y = groundY - 0.55 + t * (tree.trunkH + 0.85);
      const curve = Math.sin(t * Math.PI * 0.85) * tree.bendAmp;
      const x = tree.x + cosB * curve;
      const z = tree.z + sinB * curve;
      const flare = t < 0.2 ? (1.0 - t / 0.2) * 0.35 : 0.0;
      const r = tree.trunkR * (1.0 - t * 0.45 + flare);
      mainPts.push(new THREE.Vector3(x, y, z));
      mainRadii.push(r);
    }
    appendOrganicTube(mainPts, mainRadii, 7, trunkPos, trunkNorm, trunkIdx);

    // Ramas definidas por el arquetipo
    for (const br of tree.extraBranches) {
      const idxF = Math.min(segs - 1, Math.max(1, Math.round(br.fromT * segs)));
      const origin = mainPts[idxF];
      const target = new THREE.Vector3(
        tree.x + br.to[0],
        groundY + br.to[1],
        tree.z + br.to[2]
      );
      const mid = origin.clone().lerp(target, 0.5);
      mid.y += 0.24;
      appendOrganicTube(
        [origin, mid, target],
        [br.rStart, (br.rStart + br.rEnd) * 0.55, br.rEnd],
        6,
        trunkPos,
        trunkNorm,
        trunkIdx
      );
    }

    // Ramita lateral expuesta opcional
    if (tree.hasLowerTwig) {
      const startPt = mainPts[Math.floor(segs * 0.56)];
      const ta = tree.twigAng;
      const len = 0.72 + tree.trunkR * 2.3;
      const midPt = new THREE.Vector3(
        startPt.x + Math.cos(ta) * len * 0.55,
        startPt.y + 0.34,
        startPt.z + Math.sin(ta) * len * 0.55
      );
      const tipPt = new THREE.Vector3(
        startPt.x + Math.cos(ta) * len,
        startPt.y + 0.82,
        startPt.z + Math.sin(ta) * len
      );
      appendOrganicTube(
        [startPt, midPt, tipPt],
        [tree.trunkR * 0.34, tree.trunkR * 0.20, tree.trunkR * 0.08],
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
    let minCrownY = Infinity;
    let maxCrownY = -Infinity;
    for (const lobe of tree.canopyLobes) {
      minCrownY = Math.min(minCrownY, groundY + lobe.oy - lobe.sy);
      maxCrownY = Math.max(maxCrownY, groundY + lobe.oy + lobe.sy);
    }
    const crownSpanH = Math.max(1.5, maxCrownY - minCrownY);

    for (const lobe of tree.canopyLobes) {
      const vOffset = lobeGlobalIdx * vertsPerLobe;
      const iOffset = lobeGlobalIdx * indicesPerLobe;
      const localPts = new Array(vertsPerLobe);

      const cx = tree.x + lobe.ox;
      const cy = groundY + lobe.oy;
      const cz = tree.z + lobe.oz;

      for (let v = 0; v < vertsPerLobe; v++) {
        const [vx, vy, vz] = HI_SPHERE.verts[v];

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
        const clumpBulge = Math.pow(edgeDist, 0.48) * (bestPuff * 1.50) - (1.0 - edgeDist) * 0.15;

        const n1 = noise.noise3D(vx * 3.4 + lobe.seed, vy * 3.4 - lobe.seed * 0.4, vz * 3.4 + lobe.seed * 0.6);
        const ridge = (1.0 - Math.abs(n1)) * 0.20 - 0.08;

        const r = 0.90 + clumpBulge + ridge;

        // Ahusamiento superior (taper) y base aplanada para romper la geometría esférica
        const topT = Math.max(0, (vy + 0.35) / 1.35);
        const taper = 1.0 - lobe.taperTop * topT;
        const yScale = vy < 0 ? lobe.flatBottom : 1.0;

        const wx = cx + vx * r * lobe.sx * taper;
        const wy = cy + vy * r * lobe.sy * yScale;
        const wz = cz + vz * r * lobe.sz * taper;

        localPts[v] = [wx, wy, wz];
        const p3 = (vOffset + v) * 3;
        positions[p3] = wx;
        positions[p3 + 1] = wy;
        positions[p3 + 2] = wz;

        heightFactors[vOffset + v] = Math.max(0, Math.min(1, (wy - minCrownY) / crownSpanH));
        colorVars[vOffset + v] = tree.colorVar;
        creviceAOs[vOffset + v] = Math.max(0, Math.min(1, edgeDist * 0.85 + 0.15));
      }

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

      for (let v = 0; v < vertsPerLobe; v++) {
        const n3 = (vOffset + v) * 3;
        const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
        const snx = normals[n3] / len;
        const sny = normals[n3 + 1] / len;
        const snz = normals[n3 + 2] / len;

        const p = localPts[v];
        let dnx = p[0] - cx;
        let dny = p[1] - cy + 0.30;
        let dnz = p[2] - cz;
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

/**
 * Construye un único árbol centrado en el origen (0, 0, 0) para el Catálogo 3D,
 * permitiendo inspeccionar cada uno de los 5 arquetipos botánicos individualmente.
 */
export function buildSingleTreeArchetype(archetypeIdx, seed, noise) {
  const rand = mulberry32(seed ^ (archetypeIdx * 2654435761));
  const recipe = createTreeArchetype(rand, archetypeIdx);

  const trunkPos = [];
  const trunkNorm = [];
  const trunkIdx = [];

  const cosB = Math.cos(recipe.bendAng);
  const sinB = Math.sin(recipe.bendAng);
  const segs = 5;
  const mainPts = [];
  const mainRadii = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const y = -0.2 + t * (recipe.trunkH + 0.5);
    const curve = Math.sin(t * Math.PI * 0.85) * recipe.bendAmp;
    const flare = t < 0.2 ? (1.0 - t / 0.2) * 0.35 : 0.0;
    const r = recipe.trunkR * (1.0 - t * 0.45 + flare);
    mainPts.push(new THREE.Vector3(cosB * curve, y, sinB * curve));
    mainRadii.push(r);
  }
  appendOrganicTube(mainPts, mainRadii, 7, trunkPos, trunkNorm, trunkIdx);

  for (const br of recipe.extraBranches) {
    const idxF = Math.min(segs - 1, Math.max(1, Math.round(br.fromT * segs)));
    const origin = mainPts[idxF];
    const target = new THREE.Vector3(br.to[0], br.to[1], br.to[2]);
    const mid = origin.clone().lerp(target, 0.5);
    mid.y += 0.24;
    appendOrganicTube(
      [origin, mid, target],
      [br.rStart, (br.rStart + br.rEnd) * 0.55, br.rEnd],
      6,
      trunkPos,
      trunkNorm,
      trunkIdx
    );
  }

  if (recipe.hasLowerTwig) {
    const startPt = mainPts[Math.floor(segs * 0.56)];
    const ta = recipe.twigAng;
    const len = 0.72 + recipe.trunkR * 2.3;
    const midPt = new THREE.Vector3(startPt.x + Math.cos(ta) * len * 0.55, startPt.y + 0.34, startPt.z + Math.sin(ta) * len * 0.55);
    const tipPt = new THREE.Vector3(startPt.x + Math.cos(ta) * len, startPt.y + 0.82, startPt.z + Math.sin(ta) * len);
    appendOrganicTube([startPt, midPt, tipPt], [recipe.trunkR * 0.34, recipe.trunkR * 0.20, recipe.trunkR * 0.08], 5, trunkPos, trunkNorm, trunkIdx);
  }

  const trunkGeometry = new THREE.BufferGeometry();
  trunkGeometry.setAttribute('position', new THREE.Float32BufferAttribute(trunkPos, 3));
  trunkGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(trunkNorm, 3));
  trunkGeometry.setIndex(trunkIdx);
  trunkGeometry.computeBoundingSphere();

  const vertsPerLobe = HI_SPHERE.verts.length;
  const indicesPerLobe = HI_SPHERE.faces.length * 3;
  const totalVerts = recipe.canopyLobes.length * vertsPerLobe;
  const totalIndices = recipe.canopyLobes.length * indicesPerLobe;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const heightFactors = new Float32Array(totalVerts);
  const colorVars = new Float32Array(totalVerts);
  const creviceAOs = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  let minCrownY = Infinity;
  let maxCrownY = -Infinity;
  for (const lobe of recipe.canopyLobes) {
    minCrownY = Math.min(minCrownY, lobe.oy - lobe.sy);
    maxCrownY = Math.max(maxCrownY, lobe.oy + lobe.sy);
  }
  const crownSpanH = Math.max(1.5, maxCrownY - minCrownY);
  const colorVar = rand();

  for (let l = 0; l < recipe.canopyLobes.length; l++) {
    const lobe = recipe.canopyLobes[l];
    const vOffset = l * vertsPerLobe;
    const iOffset = l * indicesPerLobe;
    const localPts = new Array(vertsPerLobe);

    for (let v = 0; v < vertsPerLobe; v++) {
      const [vx, vy, vz] = HI_SPHERE.verts[v];
      let d1 = 999, d2 = 999, bestPuff = 0.16;
      for (let c = 0; c < lobe.clumps.length; c++) {
        const cl = lobe.clumps[c];
        const dist = Math.hypot(vx - cl.x, vy - cl.y, vz - cl.z);
        if (dist < d1) { d2 = d1; d1 = dist; bestPuff = cl.puff; }
        else if (dist < d2) { d2 = dist; }
      }
      const edgeDist = Math.min(1, (d2 - d1) / 0.35);
      const clumpBulge = Math.pow(edgeDist, 0.48) * (bestPuff * 1.50) - (1.0 - edgeDist) * 0.15;
      const n1 = noise.noise3D(vx * 3.4 + lobe.seed, vy * 3.4 - lobe.seed * 0.4, vz * 3.4 + lobe.seed * 0.6);
      const ridge = (1.0 - Math.abs(n1)) * 0.20 - 0.08;
      const r = 0.90 + clumpBulge + ridge;

      const topT = Math.max(0, (vy + 0.35) / 1.35);
      const taper = 1.0 - lobe.taperTop * topT;
      const yScale = vy < 0 ? lobe.flatBottom : 1.0;

      const wx = lobe.ox + vx * r * lobe.sx * taper;
      const wy = lobe.oy + vy * r * lobe.sy * yScale;
      const wz = lobe.oz + vz * r * lobe.sz * taper;
      localPts[v] = [wx, wy, wz];

      const p3 = (vOffset + v) * 3;
      positions[p3] = wx; positions[p3 + 1] = wy; positions[p3 + 2] = wz;
      heightFactors[vOffset + v] = Math.max(0, Math.min(1, (wy - minCrownY) / crownSpanH));
      colorVars[vOffset + v] = colorVar;
      creviceAOs[vOffset + v] = Math.max(0, Math.min(1, edgeDist * 0.85 + 0.15));
    }

    for (let f = 0; f < HI_SPHERE.faces.length; f++) {
      const [ia, ib, ic] = HI_SPHERE.faces[f];
      const A = localPts[ia], B = localPts[ib], C = localPts[ic];
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const idx of [ia, ib, ic]) {
        const n3 = (vOffset + idx) * 3;
        normals[n3] += nx; normals[n3 + 1] += ny; normals[n3 + 2] += nz;
      }
      const f3 = iOffset + f * 3;
      indices[f3] = vOffset + ia; indices[f3 + 1] = vOffset + ib; indices[f3 + 2] = vOffset + ic;
    }

    for (let v = 0; v < vertsPerLobe; v++) {
      const n3 = (vOffset + v) * 3;
      const len = Math.hypot(normals[n3], normals[n3 + 1], normals[n3 + 2]) || 1;
      const snx = normals[n3] / len, sny = normals[n3 + 1] / len, snz = normals[n3 + 2] / len;
      const p = localPts[v];
      let dnx = p[0] - lobe.ox, dny = p[1] - lobe.oy + 0.30, dnz = p[2] - lobe.oz;
      const dlen = Math.hypot(dnx, dny, dnz) || 1;
      dnx /= dlen; dny /= dlen; dnz /= dlen;
      const mx = snx * 0.72 + dnx * 0.28, my = sny * 0.72 + dny * 0.28, mz = snz * 0.72 + dnz * 0.28;
      const mlen = Math.hypot(mx, my, mz) || 1;
      normals[n3] = mx / mlen; normals[n3 + 1] = my / mlen; normals[n3 + 2] = mz / mlen;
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

  return { canopyGeometry, trunkGeometry };
}
