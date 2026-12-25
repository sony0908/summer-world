import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededNoise, mulberry32 } from '../core/noise.js';
import { createMapTerrainMaterial, applyMapTerrainPreset } from './MapTerrainMaterial.js';
import { createRockMaterial, applyRockPreset } from '../shaders/rockMaterial.js';
import { createBushMaterial, applyBushPreset } from '../shaders/bushMaterial.js';
import { createGrassMaterial, applyGrassPreset } from '../shaders/grassMaterial.js';
import {
  createTreeCanopyMaterial,
  createTreeTrunkMaterial,
  createPineCanopyMaterial,
  applyTreePresets,
} from '../shaders/treeMaterial.js';
import { createCelPropMaterial, applyCelPropPreset } from '../shaders/celPropMaterial.js';
import { createSketchLines } from '../shaders/sketchEdges.js';
import { buildConicalPine } from '../world/PineBuilder.js';
import { buildSingleTreeArchetype } from '../world/TreeBuilder.js';
import { buildBushes } from '../world/BushBuilder.js';
import { buildGrassMesh } from '../world/GrassBuilder.js';
import {
  buildCoastalHouseGeometry,
  buildWoodenShedGeometry,
  buildDormerHouseGeometry,
  buildLowPorchHouseGeometry,
  buildLShapedHouseGeometry,
  buildNarrowChimneyHouseGeometry,
} from '../world/HouseBuilder.js';
import { buildStreetLampGeometry, buildWoodenBenchGeometry } from '../world/PropBuilder.js';
import {
  sampleFootprintHeights,
  buildHillsideFoundationGeometry,
} from '../world/HillsideFoundationBuilder.js';

export const MAP_WORLD_SIZE = 340;

/**
 * Construye una textura máscara 1024x1024 (R = caminos/calles, G = ríos/agua)
 * desde los vectores reales de OpenStreetMap y devuelve un sampler rápido CPU.
 */
function buildRoadAndWaterMask(roads, waterways, worldSize) {
  const res = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, res, res);

  const toPx = (v) => ((v / worldSize) + 0.5) * res;
  const pxPerMeter = res / worldSize;

  // 1) Dibujar ríos/agua en canal G
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const w of waterways) {
    if (w.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(toPx(w.pts[0].x), toPx(w.pts[0].z));
    for (let i = 1; i < w.pts.length; i++) {
      ctx.lineTo(toPx(w.pts[i].x), toPx(w.pts[i].z));
    }
    if (w.isArea) {
      ctx.closePath();
      ctx.fillStyle = 'rgb(0, 255, 0)';
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgb(0, 255, 0)';
      ctx.lineWidth = Math.max(4, w.width * pxPerMeter);
      ctx.stroke();
    }
  }

  // 2) Dibujar calles/caminos en canal R (usando lighten para no borrar el canal G)
  ctx.globalCompositeOperation = 'lighter';
  for (const r of roads) {
    if (r.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(toPx(r.pts[0].x), toPx(r.pts[0].z));
    for (let i = 1; i < r.pts.length; i++) {
      ctx.lineTo(toPx(r.pts[i].x), toPx(r.pts[i].z));
    }
    ctx.strokeStyle = 'rgb(255, 0, 0)';
    ctx.lineWidth = Math.max(4, r.width * pxPerMeter);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';

  const imgData = ctx.getImageData(0, 0, res, res).data;
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const isOnRoadOrWater = (x, z, padMeters = 1.5) => {
    const cx = Math.floor(toPx(x));
    const cz = Math.floor(toPx(z));
    const padPx = Math.max(1, Math.round(padMeters * pxPerMeter));
    const samples = [
      [cx, cz],
      [cx - padPx, cz],
      [cx + padPx, cz],
      [cx, cz - padPx],
      [cx, cz + padPx],
    ];
    for (const [px, pz] of samples) {
      if (px < 0 || px >= res || pz < 0 || pz >= res) continue;
      const idx = (pz * res + px) * 4;
      if (imgData[idx] > 40 || imgData[idx + 1] > 40) return true;
    }
    return false;
  };

  return { texture, isOnRoadOrWater };
}

/**
 * Construye geometría de terreno real con normales suaves y atributo aDepression.
 */
function buildRealTerrainGeometry(getHeight, worldSize = MAP_WORLD_SIZE, gridRes = 176) {
  const half = worldSize * 0.5;
  const vertsPerSide = gridRes + 1;
  const vertCount = vertsPerSide * vertsPerSide;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const depressions = new Float32Array(vertCount);
  const eps = 1.0;
  const r1 = 3.2;
  const r2 = 6.5;

  let ptr = 0;
  let vIdx = 0;
  for (let gz = 0; gz <= gridRes; gz++) {
    const z = -half + (gz / gridRes) * worldSize;
    for (let gx = 0; gx <= gridRes; gx++) {
      const x = -half + (gx / gridRes) * worldSize;
      const y = getHeight(x, z);

      const hL = getHeight(x - eps, z);
      const hR = getHeight(x + eps, z);
      const hD = getHeight(x, z - eps);
      const hU = getHeight(x, z + eps);
      const nx = hL - hR;
      const ny = 2.0 * eps;
      const nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;

      const avg1 = (
        getHeight(x - r1, z) + getHeight(x + r1, z) +
        getHeight(x, z - r1) + getHeight(x, z + r1)
      ) * 0.25;
      const avg2 = (
        getHeight(x - r2, z - r2) + getHeight(x + r2, z - r2) +
        getHeight(x - r2, z + r2) + getHeight(x + r2, z + r2)
      ) * 0.25;
      depressions[vIdx++] = (avg1 * 0.6 + avg2 * 0.4) - y;

      positions[ptr] = x;
      positions[ptr + 1] = y;
      positions[ptr + 2] = z;
      normals[ptr] = nx / len;
      normals[ptr + 1] = ny / len;
      normals[ptr + 2] = nz / len;
      ptr += 3;
    }
  }

  const indices = new Uint32Array(gridRes * gridRes * 6);
  let idx = 0;
  for (let gz = 0; gz < gridRes; gz++) {
    for (let gx = 0; gx < gridRes; gx++) {
      const a = gz * vertsPerSide + gx;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices[idx++] = a;
      indices[idx++] = c;
      indices[idx++] = b;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('aDepression', new THREE.BufferAttribute(depressions, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Ensambla un escenario 3D jugable estilo Ghibli a partir de datos reales (OSM + DEM):
 * terreno real con caminos/ríos, casas reales convertidas a nuestra arquitectura hermética,
 * bosque nativo/pinos de Pucón, arbustos, pasto y faroles/bancas.
 */
export class RealMapWorld {
  constructor(scene, initialPreset) {
    this.scene = scene;
    this.preset = initialPreset;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.rockMaterial = createRockMaterial(initialPreset);
    this.bushMaterial = createBushMaterial(initialPreset);
    this.grassMaterial = createGrassMaterial(initialPreset);
    this.treeCanopyMaterial = createTreeCanopyMaterial(initialPreset);
    this.pineCanopyMaterial = createPineCanopyMaterial(initialPreset);
    this.treeTrunkMaterial = createTreeTrunkMaterial(initialPreset);
    this.propMaterial = createCelPropMaterial(initialPreset, { fog: true });

    this.terrainMaterial = null;
    this.maskTexture = null;
    this.colliderGeometry = null;
    this.colliderBVH = null;
    this.getHeight = () => 2.0;
    this.spawnPoint = new THREE.Vector3(0, 2.5, 0);
    this.stats = { buildings: 0, roads: 0, trees: 0, pines: 0 };
  }

  buildFromGeoData({ getHeight, osm, seed = 3926 }) {
    this.dispose();
    this.getHeight = getHeight;
    const rand = mulberry32(seed);
    const noise = new SeededNoise(seed);

    // Si Overpass devolvió vacío (rate-limit o sector rural sin calles mapeadas), trazar camino principal de paso por el valle
    const roads = osm.roads.length > 0 ? osm.roads : [
      {
        pts: [
          { x: -155, z: 24 },
          { x: -90, z: 12 },
          { x: -20, z: -4 },
          { x: 55, z: -14 },
          { x: 155, z: -26 },
        ],
        width: 7.4,
        type: 'secondary',
        name: 'Camino Pucón - Huife',
      },
      {
        pts: [
          { x: -12, z: -2 },
          { x: -4, z: 48 },
          { x: 14, z: 110 },
        ],
        width: 5.0,
        type: 'residential',
        name: 'Acceso Villa San Pedro',
      },
    ];

    const { texture, isOnRoadOrWater } = buildRoadAndWaterMask(roads, osm.waterways, MAP_WORLD_SIZE);
    this.maskTexture = texture;
    this.terrainMaterial = createMapTerrainMaterial(this.preset, texture, MAP_WORLD_SIZE);

    // 1) Terreno real
    const terrainGeo = buildRealTerrainGeometry(getHeight, MAP_WORLD_SIZE, 176);
    const terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMaterial);
    terrainMesh.castShadow = true;
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    const colliderPieces = [terrainGeo];
    const occupied = [];

    // 2) Preparar lista de edificios reales OSM (+ enriquecimiento suave a borde de calle si hay muy pocos mapeados)
    const buildings = [...osm.buildings];
    if (buildings.length < 12 && roads.length > 0) {
      for (const road of roads) {
        for (let i = 0; i < road.pts.length - 1 && buildings.length < 24; i++) {
          const a = road.pts[i];
          const b = road.pts[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (segLen < 12) continue;
          const angle = Math.atan2(b.z - a.z, b.x - a.x);
          const nx = -Math.sin(angle);
          const nz = Math.cos(angle);
          const stepsOnSeg = Math.min(3, Math.max(1, Math.floor(segLen / 28)));
          for (let st = 0; st < stepsOnSeg && buildings.length < 24; st++) {
            const frac = (st + 0.5) / stepsOnSeg;
            const bx0 = a.x + (b.x - a.x) * frac;
            const bz0 = a.z + (b.z - a.z) * frac;
            const side = (i + st) % 2 === 0 ? 1 : -1;
            const distFromRoad = road.width * 0.5 + 8.5 + rand() * 5.0;
            const mx = bx0 + nx * side * distFromRoad;
            const mz = bz0 + nz * side * distFromRoad;
            if (Math.hypot(mx, mz) > 130) continue;
            if (isOnRoadOrWater(mx, mz, 5.2)) continue;
            if (occupied.some((o) => Math.hypot(o.x - mx, o.z - mz) < 15)) continue;

            buildings.push({
              cx: mx,
              cz: mz,
              width: 5.5 + rand() * 3.2,
              depth: 4.5 + rand() * 2.5,
              angle: -angle + (side > 0 ? Math.PI : 0),
              levels: rand() > 0.65 ? 2 : 1,
              kind: 'house',
            });
            occupied.push({ x: mx, z: mz, r: 8.5 });
          }
        }
      }
    }

    // 3) Convertir cada edificio real en una casa Ghibli limpia orientada a su calle
    //    con validación estricta de 5 puntos (centro + 4 esquinas) para CERO casas sobre caminos
    const houseBuilders1F = [
      buildLowPorchHouseGeometry,
      buildCoastalHouseGeometry,
      buildWoodenShedGeometry,
    ];
    const houseBuilders2F = [
      buildDormerHouseGeometry,
      buildLShapedHouseGeometry,
      buildNarrowChimneyHouseGeometry,
      buildCoastalHouseGeometry,
    ];

    const isFootprintOnRoad = (cx, cz, w, d, angle) => {
      if (isOnRoadOrWater(cx, cz, 1.4)) return true;
      const hw = w * 0.46;
      const hd = d * 0.46;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const corners = [
        [-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd],
        [0, -hd], [0, hd], [-hw, 0], [hw, 0],
      ];
      for (const [lx, lz] of corners) {
        const wx = cx + lx * c + lz * s;
        const wz = cz - lx * s + lz * c;
        if (isOnRoadOrWater(wx, wz, 1.0)) return true;
      }
      return false;
    };

    const openClearings = osm.openClearings || [];
    const isInClearing = (x, z, pad = 0) =>
      openClearings.some((cl) => Math.abs(x - cl.cx) < cl.rx + pad && Math.abs(z - cl.cz) < cl.rz + pad);

    const placedBuildingsList = [];
    let placedBuildings = 0;
    for (let i = 0; i < buildings.length && placedBuildings < 95; i++) {
      const b = buildings[i];
      if (Math.hypot(b.cx, b.cz) > 152) continue;
      if (isFootprintOnRoad(b.cx, b.cz, b.width, b.depth, b.angle)) continue;
      if (isInClearing(b.cx, b.cz, 1.0)) continue;

      const isSmall = b.kind === 'shed' || (b.width * b.depth < 24);
      const builderFn = b.kind === 'school'
        ? buildDormerHouseGeometry
        : b.kind === 'market'
          ? buildLShapedHouseGeometry
          : isSmall
            ? buildWoodenShedGeometry
            : (b.levels >= 2
              ? houseBuilders2F[i % houseBuilders2F.length]
              : houseBuilders1F[i % houseBuilders1F.length]);

      const geo = builderFn(seed + i * 17 + 3);
      geo.computeBoundingBox();
      const bb = geo.boundingBox;
      const baseW = Math.max(1, bb.max.x - bb.min.x);
      const baseD = Math.max(1, bb.max.z - bb.min.z);

      // Ajustar escala respetando proporciones limpias del estilo Ghibli
      const maxScale = b.kind === 'school' ? 2.4 : 1.55;
      const sx = THREE.MathUtils.clamp(b.width / baseW, 0.72, maxScale);
      const sz = THREE.MathUtils.clamp(b.depth / baseD, 0.72, maxScale);
      const sy = THREE.MathUtils.clamp((sx + sz) * 0.5, 0.85, b.kind === 'school' ? 1.42 : 1.24);

      // Regla de oro: apoyar la casa sobre el punto más alto del terreno (0 paredes enterradas)
      // y nivelar con base de piedra + balcón/pasadizo de madera en pendientes
      const info = sampleFootprintHeights(b.cx, b.cz, baseW * sx, baseD * sz, b.angle, getHeight, 0.14);

      const houseGroup = new THREE.Group();
      houseGroup.position.set(b.cx, info.floorY, b.cz);
      houseGroup.rotation.y = b.angle;

      const mesh = new THREE.Mesh(geo, this.propMaterial);
      mesh.scale.set(sx, sy, sz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.add(createSketchLines(geo, { seed: seed + i * 13, thresholdAngle: 26 }));
      houseGroup.add(mesh);

      const foundGeo = buildHillsideFoundationGeometry({
        width: baseW * sx,
        depth: baseD * sz,
        foundationDepth: info.foundationDepth,
        slopeDrop: info.slopeDrop,
        doorDrop: Math.max(0, info.floorY - info.doorGroundY),
        sideHeights: info.sideHeights,
        floorY: info.floorY,
        seed: seed + i * 23,
      });
      const fMesh = new THREE.Mesh(foundGeo, this.propMaterial);
      fMesh.castShadow = true;
      fMesh.receiveShadow = true;
      fMesh.add(createSketchLines(foundGeo, { seed: seed + i * 23, thresholdAngle: 28 }));
      houseGroup.add(fMesh);

      this.group.add(houseGroup);

      // Caja de colisión simple para la casa + base de piedra en el BVH
      const totalH = (bb.max.y - bb.min.y) * sy + info.foundationDepth;
      const colBox = new THREE.BoxGeometry(b.width * 0.88, totalH, b.depth * 0.88);
      colBox.translate(0, ((bb.max.y - bb.min.y) * sy - info.foundationDepth) * 0.5, 0);
      colBox.rotateY(b.angle);
      colBox.translate(b.cx, info.floorY, b.cz);
      colliderPieces.push(colBox);

      occupied.push({ x: b.cx, z: b.cz, r: Math.max(b.width, b.depth) * 0.55 + 1.8 });
      placedBuildingsList.push(b);
      placedBuildings++;
    }

    // 4) Faroles y bancas a lo largo de las calles principales y alrededor de la cancha/plaza
    let propsPlaced = 0;
    for (const road of roads) {
      for (let i = 0; i < road.pts.length - 1 && propsPlaced < 20; i++) {
        const a = road.pts[i];
        const b = road.pts[i + 1];
        if (Math.hypot(a.x, a.z) > 115) continue;
        const angle = Math.atan2(b.z - a.z, b.x - a.x);
        const nx = -Math.sin(angle);
        const nz = Math.cos(angle);
        const px = a.x + nx * (road.width * 0.5 + 1.3);
        const pz = a.z + nz * (road.width * 0.5 + 1.3);
        if (isOnRoadOrWater(px, pz, 0.9)) continue;
        if (occupied.some((o) => Math.hypot(o.x - px, o.z - pz) < o.r)) continue;

        const py = getHeight(px, pz);
        const lampGeo = buildStreetLampGeometry();
        const lamp = new THREE.Mesh(lampGeo, this.propMaterial);
        lamp.position.set(px, py - 0.05, pz);
        lamp.rotation.y = -angle;
        lamp.castShadow = true;
        lamp.add(createSketchLines(lampGeo, { seed: seed + propsPlaced * 7, thresholdAngle: 28 }));
        this.group.add(lamp);

        if (propsPlaced % 3 === 0) {
          const bx = px + Math.cos(angle) * 2.2;
          const bz = pz + Math.sin(angle) * 2.2;
          if (!isOnRoadOrWater(bx, bz, 1.0)) {
            const benchGeo = buildWoodenBenchGeometry();
            const bench = new THREE.Mesh(benchGeo, this.propMaterial);
            bench.position.set(bx, getHeight(bx, bz) - 0.04, bz);
            bench.rotation.y = -angle;
            bench.castShadow = true;
            bench.receiveShadow = true;
            bench.add(createSketchLines(benchGeo, { seed: seed + propsPlaced * 11, thresholdAngle: 28 }));
            this.group.add(bench);
          }
        }

        occupied.push({ x: px, z: pz, r: 2.2 });
        propsPlaced++;
      }
    }

    // 5) Bosque sureño de Pucón: cinturón denso en el perímetro + árboles de patio en el interior
    const pineCanopies = [];
    const pineTrunks = [];
    const treeCanopies = [];
    const treeTrunks = [];
    const treeFootprints = [...occupied];
    const isInsideCore = osm.isInsideVillageCore || (() => false);

    let pineCount = 0;
    let treeCount = 0;
    const totalAttempts = 420;

    for (let i = 0; i < totalAttempts && (pineCount + treeCount) < 135; i++) {
      const x = (rand() - 0.5) * (MAP_WORLD_SIZE - 36);
      const z = (rand() - 0.5) * (MAP_WORLD_SIZE - 36);
      const inside = isInsideCore(x, z);

      // En el interior del pueblo solo dejamos árboles dispersos en patios; afuera bosque denso
      if (inside && rand() > 0.24) continue;
      if (isInClearing(x, z, 2.0)) continue;
      if (isOnRoadOrWater(x, z, inside ? 3.5 : 3.0)) continue;

      const minSep = inside ? 3.2 : 2.6;
      if (treeFootprints.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + minSep)) continue;

      const y = getHeight(x, z);
      const isPine = inside ? rand() < 0.35 : rand() < 0.62; // Más pinos en el bosque exterior, más caducifolios en patios
      const scale = inside ? (0.72 + rand() * 0.34) : (0.90 + rand() * 0.48);

      if (isPine) {
        const p = buildConicalPine(seed + i * 29);
        p.canopyGeometry.scale(scale, scale, scale);
        p.canopyGeometry.translate(x, y - 0.15, z);
        p.trunkGeometry.scale(scale, scale, scale);
        p.trunkGeometry.translate(x, y - 0.15, z);
        pineCanopies.push(p.canopyGeometry);
        pineTrunks.push(p.trunkGeometry);
        pineCount++;
      } else {
        const t = buildSingleTreeArchetype(i % 5, seed + i * 31, noise);
        t.canopyGeometry.scale(scale, scale, scale);
        t.canopyGeometry.translate(x, y - 0.15, z);
        t.trunkGeometry.scale(scale, scale, scale);
        t.trunkGeometry.translate(x, y - 0.15, z);
        treeCanopies.push(t.canopyGeometry);
        treeTrunks.push(t.trunkGeometry);
        treeCount++;
      }
      treeFootprints.push({ x, z, r: 2.5 * scale });
    }

    const safeMerge = (geos) => {
      const normalized = geos.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(normalized, false);
      geos.forEach((g) => g.dispose());
      normalized.forEach((g) => { if (!geos.includes(g)) g.dispose(); });
      return merged;
    };

    if (pineCanopies.length > 0) {
      const mergedPineC = safeMerge(pineCanopies);
      if (mergedPineC) {
        const pineMesh = new THREE.Mesh(mergedPineC, this.pineCanopyMaterial);
        pineMesh.castShadow = pineMesh.receiveShadow = true;
        this.group.add(pineMesh);
      }
    }
    if (treeCanopies.length > 0) {
      const mergedTreeC = safeMerge(treeCanopies);
      if (mergedTreeC) {
        const treeMesh = new THREE.Mesh(mergedTreeC, this.treeCanopyMaterial);
        treeMesh.castShadow = treeMesh.receiveShadow = true;
        this.group.add(treeMesh);
      }
    }
    const allTrunks = [...pineTrunks, ...treeTrunks];
    if (allTrunks.length > 0) {
      const mergedTrunks = safeMerge(allTrunks);
      if (mergedTrunks) {
        const trunkMesh = new THREE.Mesh(mergedTrunks, this.treeTrunkMaterial);
        trunkMesh.castShadow = trunkMesh.receiveShadow = true;
        this.group.add(trunkMesh);
        colliderPieces.push(mergedTrunks);
      }
    }

    // 6) Arbustos Voronoi y pasto instanciado (respetando calles y cancha)
    const bushHeight = (x, z) => (isOnRoadOrWater(x, z, 2.2) || isInClearing(x, z, 0) ? -5.0 : getHeight(x, z));
    const { geometry: bushGeo, footprints: bushFootprints } = buildBushes(
      seed + 5,
      noise,
      bushHeight,
      treeFootprints
    );
    if (bushGeo && bushGeo.attributes.position.count > 0) {
      const bushMesh = new THREE.Mesh(bushGeo, this.bushMaterial);
      bushMesh.castShadow = bushMesh.receiveShadow = true;
      this.group.add(bushMesh);
    }

    const grassHeight = (x, z) => (isOnRoadOrWater(x, z, 1.4) ? -5.0 : getHeight(x, z));
    const grassMesh = buildGrassMesh(
      seed + 9,
      noise,
      grassHeight,
      this.grassMaterial,
      treeFootprints,
      bushFootprints
    );
    this.group.add(grassMesh);

    // 7) Colisionador BVH unificado (terreno + casas + troncos)
    const stripped = colliderPieces.map((geo) => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position') g.deleteAttribute(name);
      }
      return g;
    });
    this.colliderGeometry = mergeGeometries(stripped, false);
    stripped.forEach((g) => g.dispose());
    this.colliderBVH = new MeshBVH(this.colliderGeometry);
    this.colliderGeometry.boundsTree = this.colliderBVH;

    // 8) Punto de aparición: usar spawn definido del pueblo o calle más cercana al centro
    let spawnX = 0;
    let spawnZ = 0;
    if (osm.spawn) {
      spawnX = osm.spawn.x;
      spawnZ = osm.spawn.z;
    } else {
      let bestDist = Infinity;
      for (const r of roads) {
        for (const p of r.pts) {
          const d = Math.hypot(p.x, p.z);
          if (d < bestDist && d < 65) {
            bestDist = d;
            spawnX = p.x;
            spawnZ = p.z;
          }
        }
      }
    }
    this.spawnPoint.set(spawnX, getHeight(spawnX, spawnZ) + 0.1, spawnZ);
    this.stats = {
      buildings: placedBuildings,
      roads: roads.length,
      trees: treeCount,
      pines: pineCount,
    };
    this.mapLayout = {
      roads,
      waterways: osm.waterways || [],
      buildings: placedBuildingsList,
      openClearings,
      worldSize: MAP_WORLD_SIZE,
    };
  }

  getSpawnPoint() {
    return this.spawnPoint.clone();
  }

  update(elapsedTime) {
    if (this.terrainMaterial) this.terrainMaterial.uniforms.uTime.value = elapsedTime;
    this.bushMaterial.uniforms.uTime.value = elapsedTime;
    this.grassMaterial.uniforms.uTime.value = elapsedTime;
    this.treeCanopyMaterial.uniforms.uTime.value = elapsedTime;
    this.pineCanopyMaterial.uniforms.uTime.value = elapsedTime;
  }

  applyLightingPreset(preset) {
    this.preset = preset;
    if (this.terrainMaterial) applyMapTerrainPreset(this.terrainMaterial, preset);
    applyRockPreset(this.rockMaterial, preset);
    applyBushPreset(this.bushMaterial, preset);
    applyGrassPreset(this.grassMaterial, preset);
    applyTreePresets(this.treeCanopyMaterial, this.treeTrunkMaterial, preset);
    applyTreePresets(this.pineCanopyMaterial, null, preset);
    applyCelPropPreset(this.propMaterial, preset);
  }

  setSnowAmount(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    if (this.terrainMaterial) this.terrainMaterial.uniforms.uSnowAmount.value = v;
    this.rockMaterial.uniforms.uSnowAmount.value = v;
    this.treeCanopyMaterial.uniforms.uSnowAmount.value = v;
    this.pineCanopyMaterial.uniforms.uSnowAmount.value = v;
    this.bushMaterial.uniforms.uSnowAmount.value = v;
    this.grassMaterial.uniforms.uSnowAmount.value = v;
  }

  setRainWetness(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    if (this.terrainMaterial) this.terrainMaterial.uniforms.uRainWetness.value = v;
  }

  setFogDensity(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    if (this.terrainMaterial) this.terrainMaterial.uniforms.uFogDensity.value = v;
    this.rockMaterial.uniforms.uFogDensity.value = v;
    this.treeCanopyMaterial.uniforms.uFogDensity.value = v;
    this.pineCanopyMaterial.uniforms.uFogDensity.value = v;
    this.treeTrunkMaterial.uniforms.uFogDensity.value = v;
    this.bushMaterial.uniforms.uFogDensity.value = v;
    this.grassMaterial.uniforms.uFogDensity.value = v;
  }

  setWindStrength(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.treeCanopyMaterial.uniforms.uWindStrength.value = v;
    this.pineCanopyMaterial.uniforms.uWindStrength.value = v;
    this.bushMaterial.uniforms.uWindStrength.value = v;
    this.grassMaterial.uniforms.uWindStrength.value = v;
  }

  setLightningFlash(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    if (this.terrainMaterial) this.terrainMaterial.uniforms.uLightning.value = v;
    this.rockMaterial.uniforms.uLightning.value = v;
    this.treeCanopyMaterial.uniforms.uLightning.value = v;
    this.pineCanopyMaterial.uniforms.uLightning.value = v;
    this.treeTrunkMaterial.uniforms.uLightning.value = v;
    this.bushMaterial.uniforms.uLightning.value = v;
    this.grassMaterial.uniforms.uLightning.value = v;
  }

  dispose() {
    while (this.group.children.length > 0) {
      const obj = this.group.children[0];
      this.group.remove(obj);
      obj.traverse((child) => {
        if ((child.isMesh || child.isLineSegments) && child.geometry) {
          child.geometry.dispose();
        }
        if (child.isLineSegments && child.material) {
          child.material.dispose();
        }
      });
    }
    if (this.terrainMaterial) {
      this.terrainMaterial.dispose();
      this.terrainMaterial = null;
    }
    if (this.maskTexture) {
      this.maskTexture.dispose();
      this.maskTexture = null;
    }
    if (this.colliderGeometry) {
      this.colliderGeometry.dispose();
      this.colliderGeometry = null;
      this.colliderBVH = null;
    }
  }
}
