import './catalog.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SeededNoise } from './core/noise.js';
import { LIGHTING_PRESETS, SURFACE_COLORS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { createRockMaterial, applyRockPreset } from './shaders/rockMaterial.js';
import { createBushMaterial, applyBushPreset } from './shaders/bushMaterial.js';
import { createGrassMaterial, applyGrassPreset } from './shaders/grassMaterial.js';
import {
  createTreeCanopyMaterial,
  createTreeTrunkMaterial,
  createPineCanopyMaterial,
  applyTreePresets,
} from './shaders/treeMaterial.js';
import { createCelPropMaterial, applyCelPropPreset } from './shaders/celPropMaterial.js';
import { createSketchLines } from './shaders/sketchEdges.js';
import { buildRocksGeometry } from './world/RockBuilder.js';
import { buildBushes } from './world/BushBuilder.js';
import { buildSingleTreeArchetype } from './world/TreeBuilder.js';
import { buildConicalPine } from './world/PineBuilder.js';
import { buildGrassMesh } from './world/GrassBuilder.js';
import {
  buildCoastalHouseGeometry,
  buildWoodenShedGeometry,
  buildDormerHouseGeometry,
  buildLowPorchHouseGeometry,
  buildLShapedHouseGeometry,
  buildFlatTowerHouseGeometry,
  buildNarrowChimneyHouseGeometry,
} from './world/HouseBuilder.js';
import { buildPalmTreeGeometry } from './world/PalmBuilder.js';
import { createBirdFlock } from './world/BirdBuilder.js';
import { buildStreetLampGeometry, buildWoodenBenchGeometry } from './world/PropBuilder.js';
import {
  DEFAULT_BUILDER_CONFIG,
  assembleCustomModularCombo,
  buildModularPiecesShowcase,
  assembleModularCottage,
  assembleModularLInn,
  assembleModularLookoutVilla,
  buildWinterPiecesShowcase,
  assembleSnowyWatermill,
  assembleSnowyTownhouse,
} from './world/ModularAssembler.js';

// =========================================================================
// 1. RENDERIZADOR, CÁMARA Y ORBIT CONTROLS
// =========================================================================
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 320);
camera.position.set(16.5, 11.5, 19.0);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2.0;
controls.maxDistance = 42.0;
controls.autoRotate = true;
controls.autoRotateSpeed = 1.0;

// =========================================================================
// 2. ILUMINACIÓN, CIELO Y PEDESTAL
// =========================================================================
let presetIndex = 0;
let currentSeed = 1042;
let currentAssetId = 'houses';
let currentHouseVariant = 'village';
let currentTreeVariant = 'all';
let currentModularVariant = 'pieces';
let currentWinterVariant = 'winter_pieces';

function getCatalogPreset(idx) {
  const base = LIGHTING_PRESETS[idx];
  return {
    ...base,
    sunDir: new THREE.Vector3(-base.sunDir.x, base.sunDir.y, -base.sunDir.z).normalize(),
  };
}

const initialPreset = getCatalogPreset(presetIndex);

const sunLight = new THREE.DirectionalLight(0xffffff, 1.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.left = -22;
sunLight.shadow.camera.right = 22;
sunLight.shadow.camera.top = 22;
sunLight.shadow.camera.bottom = -22;
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 72;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.5;
scene.add(sunLight);
scene.add(sunLight.target);

function syncSunPosition(preset) {
  sunLight.position.set(preset.sunDir.x * 32, preset.sunDir.y * 32, preset.sunDir.z * 32);
  sunLight.target.position.set(0, 0, 0);
  sunLight.target.updateMatrixWorld();
}
syncSunPosition(initialPreset);

const skyDome = createSkyDome(initialPreset);
scene.add(skyDome);

const rockMat = createRockMaterial(initialPreset);
const bushMat = createBushMaterial(initialPreset);
const grassMat = createGrassMaterial(initialPreset);
const treeCanopyMat = createTreeCanopyMaterial(initialPreset);
const treeTrunkMat = createTreeTrunkMaterial(initialPreset);
const pineCanopyMat = createPineCanopyMaterial(initialPreset);
const propMat = createCelPropMaterial(initialPreset, { fog: false });

const pedestalGeo = new THREE.CylinderGeometry(16.5, 15.2, 0.7, 64);
const pedestalColor = new Float32Array(pedestalGeo.attributes.position.count * 3);
for (let i = 0; i < pedestalGeo.attributes.position.count; i++) {
  pedestalColor[i * 3] = SURFACE_COLORS.grassBase.r;
  pedestalColor[i * 3 + 1] = SURFACE_COLORS.grassBase.g;
  pedestalColor[i * 3 + 2] = SURFACE_COLORS.grassBase.b;
}
pedestalGeo.setAttribute('color', new THREE.BufferAttribute(pedestalColor, 3));
const pedestalMat = createCelPropMaterial(initialPreset, { fog: false });
const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
pedestal.position.y = -0.35;
pedestal.receiveShadow = true;
scene.add(pedestal);

let isSnowy = false;
function setPedestalSnow(snowy) {
  const colAttr = pedestalGeo.attributes.color;
  const r = snowy ? 0.91 : SURFACE_COLORS.grassBase.r;
  const g = snowy ? 0.95 : SURFACE_COLORS.grassBase.g;
  const b = snowy ? 0.99 : SURFACE_COLORS.grassBase.b;
  for (let i = 0; i < colAttr.count; i++) {
    colAttr.setXYZ(i, r, g, b);
  }
  colAttr.needsUpdate = true;
}

// =========================================================================
// 3. HELPERS COMPARTIDOS
// =========================================================================
function wrapWithSketchLines(mesh, seed, thresholdAngle = 24) {
  const lines = createSketchLines(mesh.geometry, { seed, thresholdAngle });
  mesh.add(lines);
  return mesh;
}

function makePropMesh(geo, seed, thresholdAngle = 24) {
  const mesh = new THREE.Mesh(geo, propMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return wrapWithSketchLines(mesh, seed, thresholdAngle);
}

function makeTreeMeshPair(canopyGeometry, trunkGeometry) {
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(canopyGeometry, treeCanopyMat);
  const trunk = new THREE.Mesh(trunkGeometry, treeTrunkMat);
  canopy.castShadow = canopy.receiveShadow = true;
  trunk.castShadow = trunk.receiveShadow = true;
  g.add(canopy, trunk);
  return g;
}

function makePineMesh(seed) {
  const p = buildConicalPine(seed);
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(p.canopyGeometry, pineCanopyMat);
  const trunk = new THREE.Mesh(p.trunkGeometry, treeTrunkMat);
  canopy.castShadow = canopy.receiveShadow = true;
  trunk.castShadow = trunk.receiveShadow = true;
  g.add(canopy, trunk);
  return g;
}

// =========================================================================
// 4. SUB-VARIANTES DEL APARTADO "CASAS"
// =========================================================================
const HOUSE_VARIANTS = [
  {
    id: 'village',
    label: 'Todas (aldea)',
    module: 'HouseBuilder.js',
    desc: 'Aldea completa con los 7 tipos de construcciones herméticas y líneas dibujadas: cabaña costera, casa con buhardillas, casita con porche, casa en L, torre de techo plano, casa estrecha con chimenea y cobertizo.',
    camPos: [17.5, 11.8, 20.5],
    targetY: 2.2,
    build(seed) {
      const group = new THREE.Group();
      const layout = [
        { pos: [-7.0, 0, -4.5], rotY: 0.25,  build: () => makePropMesh(buildDormerHouseGeometry(seed + 1), seed + 1) },
        { pos: [ 0.5, 0, -7.2], rotY: -0.15, build: () => makePropMesh(buildFlatTowerHouseGeometry(seed + 2), seed + 2) },
        { pos: [ 7.0, 0, -4.0], rotY: -0.45, build: () => makePropMesh(buildCoastalHouseGeometry(seed + 3), seed + 3) },
        { pos: [-6.5, 0,  3.5], rotY: 0.50,  build: () => makePropMesh(buildNarrowChimneyHouseGeometry(seed + 4), seed + 4) },
        { pos: [ 0.0, 0,  6.5], rotY: 0.05,  build: () => makePropMesh(buildLowPorchHouseGeometry(seed + 5), seed + 5) },
        { pos: [ 6.8, 0,  4.2], rotY: -0.35, build: () => makePropMesh(buildLShapedHouseGeometry(seed + 6), seed + 6) },
        { pos: [-0.5, 0,  0.0], rotY: 0.20,  build: () => makePropMesh(buildWoodenShedGeometry(seed + 7), seed + 7, 28) },
      ];
      for (const item of layout) {
        const obj = item.build();
        obj.position.set(...item.pos);
        obj.rotation.y = item.rotY;
        group.add(obj);
      }
      return group;
    },
  },
  {
    id: 'coastal',
    label: 'Cabaña costera',
    module: 'HouseBuilder.js',
    desc: 'Cabaña detallada estilo Summer Afternoon: vigas de madera, puerta en arco, persiana verde con lamas, ventana superior en arco y jardinera con hojas esculpidas y ménsulas huecas.',
    camPos: [8.6, 4.8, 10.2],
    targetY: 2.5,
    build(seed) {
      return makePropMesh(buildCoastalHouseGeometry(seed), seed);
    },
  },
  {
    id: 'dormer',
    label: 'Con buhardillas',
    module: 'HouseBuilder.js',
    desc: 'Casa alta de 2 pisos con 2 lucarnas/buhardillas encastradas en el techo, chimenea y porche techado con pilares.',
    camPos: [9.5, 5.4, 11.2],
    targetY: 2.8,
    build(seed) {
      return makePropMesh(buildDormerHouseGeometry(seed), seed);
    },
  },
  {
    id: 'low_porch',
    label: 'Casita con porche',
    module: 'HouseBuilder.js',
    desc: 'Casita acogedora de 1 piso con alero delantero inclinado sobre pilares de madera y ventanas con marco.',
    camPos: [7.6, 4.0, 9.0],
    targetY: 1.9,
    build(seed) {
      return makePropMesh(buildLowPorchHouseGeometry(seed), seed);
    },
  },
  {
    id: 'l_shaped',
    label: 'Casa en L',
    module: 'HouseBuilder.js',
    desc: 'Doble volumen: cuerpo principal de 2 pisos unido a un anexo lateral de 1 piso con pequeño alero y cajas de madera apiladas.',
    camPos: [10.5, 5.6, 12.0],
    targetY: 2.6,
    build(seed) {
      return makePropMesh(buildLShapedHouseGeometry(seed), seed);
    },
  },
  {
    id: 'tower',
    label: 'Torre techo plano',
    module: 'HouseBuilder.js',
    desc: 'Casa torre esbelta de 3 pisos con techo plano rodeado por parapeto perimetral y ventanas escalonadas.',
    camPos: [8.5, 5.6, 10.2],
    targetY: 3.4,
    build(seed) {
      return makePropMesh(buildFlatTowerHouseGeometry(seed), seed);
    },
  },
  {
    id: 'narrow_chimney',
    label: 'Estrecha con chimenea',
    module: 'HouseBuilder.js',
    desc: 'Casa angosta de 2 pisos con chimenea exterior alta pegada al muro lateral y ventana de ático en el hastial.',
    camPos: [8.4, 4.8, 9.8],
    targetY: 2.8,
    build(seed) {
      return makePropMesh(buildNarrowChimneyHouseGeometry(seed), seed);
    },
  },
  {
    id: 'shed',
    label: 'Cobertizo de madera',
    module: 'HouseBuilder.js',
    desc: 'Cobertizo rústico con lámina fina sinusoidal de zinc, tablas verticales individuales en madera miel y puerta rehundida con manilla horizontal.',
    camPos: [5.4, 3.0, 6.4],
    targetY: 1.4,
    build(seed) {
      return makePropMesh(buildWoodenShedGeometry(seed), seed, 28);
    },
  },
];

// =========================================================================
// 5. SUB-VARIANTES DEL APARTADO "ÁRBOLES"
// =========================================================================
const TREE_VARIANTS = [
  {
    id: 'all',
    label: 'Todos los árboles',
    module: 'TreeBuilder + Pine + Palm',
    desc: 'Vista general de todos los tipos de árboles disponibles: pino cónico clásico, roble ancho, ciprés esbelto, costero inclinado, bifurcado en Y, pino escalonado y palmera costera.',
    camPos: [14.5, 8.2, 16.5],
    targetY: 3.2,
    build(seed) {
      const noise = new SeededNoise(seed);
      const group = new THREE.Group();

      const items = [
        { pos: [-6.5, 0, -2.5], build: () => makePineMesh(seed + 11) },
        { pos: [-2.0, 0, -4.5], build: () => { const t = buildSingleTreeArchetype(0, seed + 22, noise); return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry); } },
        { pos: [3.5, 0, -3.5], build: () => { const t = buildSingleTreeArchetype(1, seed + 33, noise); return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry); } },
        { pos: [6.8, 0, 1.5], build: () => { const m = new THREE.Mesh(buildPalmTreeGeometry(seed + 44), propMat); m.castShadow = m.receiveShadow = true; return m; } },
        { pos: [2.2, 0, 4.2], build: () => { const t = buildSingleTreeArchetype(4, seed + 55, noise); return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry); } },
        { pos: [-3.5, 0, 3.8], build: () => { const t = buildSingleTreeArchetype(3, seed + 66, noise); return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry); } },
        { pos: [0.0, 0, 0.2], build: () => { const t = buildSingleTreeArchetype(2, seed + 77, noise); return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry); } },
      ];

      for (const it of items) {
        const obj = it.build();
        obj.position.set(...it.pos);
        group.add(obj);
      }
      return group;
    },
  },
  {
    id: 'pine_conical',
    label: 'Pino cónico',
    module: 'PineBuilder.js',
    desc: 'Pino bosque oscuro de alta densidad poligonal con 6 a 7 faldones volumétricos tallados con racimos Voronoi y tronco con raíces acampanadas, 100% coherente con el resto de árboles.',
    camPos: [7.8, 4.8, 8.8],
    targetY: 3.4,
    build(seed) {
      return makePineMesh(seed);
    },
  },
  {
    id: 'oak',
    label: 'Roble ancho',
    module: 'TreeBuilder.js',
    desc: 'Copa amplia tipo sombrilla compuesta por 4 masas Voronoi asimétricas sostenidas por ramas gruesas.',
    camPos: [9.0, 5.4, 10.2],
    targetY: 3.4,
    build(seed) {
      const t = buildSingleTreeArchetype(0, seed, new SeededNoise(seed));
      return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry);
    },
  },
  {
    id: 'palm',
    label: 'Palmera costera',
    module: 'PalmBuilder.js',
    desc: 'Palmera estilizada de tronco alto, esbelto y curvado con corona frondosa tipo roseta de ~56 hojas puntiagudas anchas en tonos verde oliva cálido a bosque profundo.',
    camPos: [8.6, 5.2, 9.4],
    targetY: 3.9,
    build(seed) {
      const geo = buildPalmTreeGeometry(seed);
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    },
  },
  {
    id: 'forked',
    label: 'Bifurcado en Y',
    module: 'TreeBuilder.js',
    desc: 'Tronco que se divide bajo en dos ramas divergentes con copas a distinta altura y espacio libre entre ellas.',
    camPos: [8.8, 5.0, 9.8],
    targetY: 3.2,
    build(seed) {
      const t = buildSingleTreeArchetype(3, seed, new SeededNoise(seed));
      return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry);
    },
  },
  {
    id: 'windswept',
    label: 'Costero inclinado',
    module: 'TreeBuilder.js',
    desc: 'Árbol moldeado por la brisa marina con tronco arqueado y follaje extendido hacia un costado.',
    camPos: [8.8, 5.0, 9.8],
    targetY: 3.2,
    build(seed) {
      const t = buildSingleTreeArchetype(2, seed, new SeededNoise(seed));
      return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry);
    },
  },
  {
    id: 'tiered_pine',
    label: 'Pino escalonado',
    module: 'TreeBuilder.js',
    desc: 'Pino estilizado de 3 plataformas frondosas planas y anchas abajo que se angostan hacia la cima.',
    camPos: [8.6, 5.0, 9.6],
    targetY: 3.4,
    build(seed) {
      const t = buildSingleTreeArchetype(4, seed, new SeededNoise(seed));
      return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry);
    },
  },
  {
    id: 'cypress',
    label: 'Ciprés esbelto',
    module: 'TreeBuilder.js',
    desc: 'Silueta alta y vertical en 3 pisos irregulares ahusados para romper el horizonte.',
    camPos: [8.4, 5.2, 9.4],
    targetY: 3.6,
    build(seed) {
      const t = buildSingleTreeArchetype(1, seed, new SeededNoise(seed));
      return makeTreeMeshPair(t.canopyGeometry, t.trunkGeometry);
    },
  },
];

// =========================================================================
// 5B. SUB-VARIANTES DEL APARTADO "KIT MODULAR"
// =========================================================================
const MODULAR_VARIANTS = [
  {
    id: 'pieces',
    label: 'Todas las piezas (19)',
    module: 'ModularKit.js',
    desc: 'Las 19 piezas armables en grilla estricta (U=2.0m, H=2.6m, solapamiento 4cm): muros lisos, entramado de madera, tablones rústicos, ventanas con persianas/tapaventanas madera/arco, puertas rectas y en arco, pilares, porches, balcón, buhardilla, chimeneas, escalera y 4 tipos de techos.',
    camPos: [18.5, 11.8, 20.5],
    targetY: 1.8,
    build(seed) {
      return makePropMesh(buildModularPiecesShowcase(), seed, 24);
    },
  },
  {
    id: 'cottage',
    label: 'Ensamblaje: Cabaña 2×2',
    module: 'ModularAssembler.js',
    desc: 'Cabaña armada con el kit modular: puerta en arco, tapaventanas de madera con lamas, entramado de vigas, porche, buhardilla y chimenea incrustados sin rendijas.',
    camPos: [9.4, 5.4, 10.6],
    targetY: 2.3,
    build(seed) {
      return makePropMesh(assembleModularCottage(seed), seed, 24);
    },
  },
  {
    id: 'l_inn',
    label: 'Ensamblaje: Posada en L',
    module: 'ModularAssembler.js',
    desc: 'Posada modular de 2 pisos en L con puerta y ventana en arco, tapaventanas de madera, esquina interior sellada automáticamente, porche doble, balcón y chimenea.',
    camPos: [12.5, 7.2, 13.8],
    targetY: 3.1,
    build(seed) {
      return makePropMesh(assembleModularLInn(seed), seed, 24);
    },
  },
  {
    id: 'lookout_villa',
    label: 'Ensamblaje: Villa mirador',
    module: 'ModularAssembler.js',
    desc: 'Villa costera Ghibli armada con el kit: cabaña principal 2×2 con porche y chimenea exterior + torre mirador esbelta con techo piramidal y ventanas en arco + cobertizo anexo de tablones y zinc acanalado.',
    camPos: [12.2, 6.8, 13.4],
    targetY: 2.9,
    build(seed) {
      return makePropMesh(assembleModularLookoutVilla(seed), seed, 24);
    },
  },
];

const WINTER_VARIANTS = [
  {
    id: 'winter_pieces',
    label: 'Piezas nevadas (11)',
    module: 'WinterVillageKit.js',
    desc: 'Las 11 piezas extraídas de Midnight Village: muro piedra rústica, entramado medieval X, ventana doble cálida, escaparate con cornisa nevada y farol, ventana redonda, porche nevado, buhardilla nevada, chimenea nevada, rueda de molino, farol y techo alpino nevado.',
    camPos: [14.5, 9.2, 16.5],
    targetY: 1.6,
    build(seed) {
      return makePropMesh(buildWinterPiecesShowcase(), seed, 24);
    },
  },
  {
    id: 'watermill',
    label: 'Molino de agua nevado',
    module: 'ModularAssembler.js',
    desc: 'Molino de agua ensamblado con el kit nevado: planta de piedra, anexo entramado, techo alpino nevado empinado, 2 buhardillas nevadas, chimenea con nieve, farol cálido y rueda hidráulica lateral.',
    camPos: [12.4, 6.8, 13.8],
    targetY: 2.6,
    build(seed) {
      return makePropMesh(assembleSnowyWatermill(seed), seed, 24);
    },
  },
  {
    id: 'townhouse',
    label: 'Posada medieval nevada',
    module: 'ModularAssembler.js',
    desc: 'Posada alpina de 2 pisos en L con entramado Tudor, escaparates encendidos, ventanas dobles, ojo de buey en el ático, porche nevado, buhardilla y chimenea nevada.',
    camPos: [13.5, 7.6, 14.8],
    targetY: 3.4,
    build(seed) {
      return makePropMesh(assembleSnowyTownhouse(seed), seed, 24);
    },
  },
];

// =========================================================================
// 6. APARTADOS PRINCIPALES DEL CATÁLOGO
// =========================================================================
const FLAT_ELEVATION = 3.0;
const flatHeight = () => FLAT_ELEVATION;

const builderConfig = { ...DEFAULT_BUILDER_CONFIG };

const CATALOG_ITEMS = [
  {
    id: 'modular_builder',
    name: 'Combinador modular',
    tag: 'Interactivo',
    module: 'ModularAssembler.js',
    desc: 'Combina libremente planta, pisos, tejado acanalado, de tejas o nevado alpino, puertas en arco/rectas, tapaventanas de madera, ventanas medievales, muros y anexos sin rendijas.',
    showPedestal: true,
    camPos: [12.4, 6.8, 13.6],
    targetY: 2.8,
    build(seed) {
      return {
        object: makePropMesh(assembleCustomModularCombo(builderConfig, seed), seed, 24),
      };
    },
  },
  {
    id: 'winter_kit',
    name: 'Kit Aldea Nevada',
    tag: '11 piezas + 2 casas',
    module: 'WinterVillageKit.js',
    desc: 'Recursos arquitectónicos extraídos de la aldea nevada: muros de piedra y entramado medieval X, techos empinados nevados, ventanas cálidas, buhardillas, chimeneas nevadas y rueda de molino.',
    showPedestal: true,
    variants: WINTER_VARIANTS,
    getVariantId: () => currentWinterVariant,
    setVariantId: (v) => { currentWinterVariant = v; },
    build(seed) {
      const v = WINTER_VARIANTS.find((x) => x.id === currentWinterVariant) || WINTER_VARIANTS[0];
      return {
        object: v.build(seed),
        overrideMeta: {
          name: `Kit Aldea Nevada · ${v.label}`,
          module: v.module,
          desc: v.desc,
          camPos: v.camPos,
          targetY: v.targetY,
        },
      };
    },
  },
  {
    id: 'modular',
    name: 'Kit Modular',
    tag: '19 piezas + reglas',
    module: 'ModularKit + Assembler',
    desc: 'Paquete de piezas 3D armables con 5 reglas de ensamblaje hermético (grilla exacta, solapamiento de 4 cm, sellado de esquinas, cimentación en pendiente y encastre de anexos).',
    showPedestal: true,
    variants: MODULAR_VARIANTS,
    getVariantId: () => currentModularVariant,
    setVariantId: (v) => { currentModularVariant = v; },
    build(seed) {
      const v = MODULAR_VARIANTS.find((x) => x.id === currentModularVariant) || MODULAR_VARIANTS[0];
      return {
        object: v.build(seed),
        overrideMeta: {
          name: `Kit Modular · ${v.label}`,
          module: v.module,
          desc: v.desc,
          camPos: v.camPos,
          targetY: v.targetY,
        },
      };
    },
  },
  {
    id: 'houses',
    name: 'Casas',
    tag: '7 tipos + aldea',
    module: 'HouseBuilder.js',
    desc: 'Apartado completo de arquitectura: selecciona arriba entre toda la aldea o cada tipo de casa y cobertizo por separado.',
    showPedestal: true,
    variants: HOUSE_VARIANTS,
    getVariantId: () => currentHouseVariant,
    setVariantId: (v) => { currentHouseVariant = v; },
    build(seed) {
      const v = HOUSE_VARIANTS.find((x) => x.id === currentHouseVariant) || HOUSE_VARIANTS[0];
      return {
        object: v.build(seed),
        overrideMeta: {
          name: `Casas · ${v.label}`,
          module: v.module,
          desc: v.desc,
          camPos: v.camPos,
          targetY: v.targetY,
        },
      };
    },
  },
  {
    id: 'trees',
    name: 'Árboles',
    tag: '7 especies + palmeras',
    module: 'TreeBuilder + Pine + Palm',
    desc: 'Apartado completo de árboles: selecciona arriba entre pino cónico, roble ancho, palmera costera, bifurcado en Y, costero inclinado, pino escalonado, ciprés o todos juntos.',
    showPedestal: true,
    variants: TREE_VARIANTS,
    getVariantId: () => currentTreeVariant,
    setVariantId: (v) => { currentTreeVariant = v; },
    build(seed) {
      const v = TREE_VARIANTS.find((x) => x.id === currentTreeVariant) || TREE_VARIANTS[0];
      return {
        object: v.build(seed),
        overrideMeta: {
          name: `Árboles · ${v.label}`,
          module: v.module,
          desc: v.desc,
          camPos: v.camPos,
          targetY: v.targetY,
        },
      };
    },
  },
  {
    id: 'bush',
    name: 'Arbusto Voronoi',
    tag: 'Vegetación',
    module: 'BushBuilder.js',
    desc: 'Masa de alta densidad (1,280 triángulos) tallada con racimos Voronoi, 3 tonos verde petróleo parejos y desvanecimiento por líneas horizontales al acercar el zoom.',
    showPedestal: true,
    camPos: [4.2, 2.5, 4.8],
    targetY: 1.0,
    build(seed) {
      const noise = new SeededNoise(seed);
      const { geometry, footprints } = buildBushes(seed, noise, flatHeight, []);
      const mesh = new THREE.Mesh(geometry, bushMat);
      mesh.castShadow = mesh.receiveShadow = true;
      if (footprints.length > 0) {
        mesh.position.set(-footprints[0].x, 0.25 - FLAT_ELEVATION, -footprints[0].z);
      } else {
        mesh.position.y = -FLAT_ELEVATION;
      }
      return { object: mesh };
    },
  },
  {
    id: 'rocks',
    name: 'Rocas (5 arquetipos)',
    tag: 'Terreno',
    module: 'RockBuilder.js',
    desc: 'Bloques inclinados, losas bajas, cuñas asimétricas, cantos redondeados y peñascos tallados con planos biselados y normales suaves.',
    showPedestal: true,
    camPos: [5.5, 3.2, 6.2],
    targetY: 0.9,
    build(seed) {
      const noise = new SeededNoise(seed);
      const { geometry, footprints } = buildRocksGeometry(seed, noise, flatHeight);
      const mesh = new THREE.Mesh(geometry, rockMat);
      mesh.castShadow = mesh.receiveShadow = true;
      if (footprints.length > 0) {
        mesh.position.set(-footprints[0].x, 0.15 - FLAT_ELEVATION, -footprints[0].z);
      } else {
        mesh.position.y = -FLAT_ELEVATION;
      }
      return { object: mesh };
    },
  },
  {
    id: 'grass',
    name: 'Matitas de pasto',
    tag: 'Vegetación',
    module: 'GrassBuilder.js',
    desc: 'Abanicos de 3 hojas anchas redondeadas instanciadas en 1 solo draw call (InstancedMesh), cuya base se funde suavemente con el pasto y ondulan con el viento.',
    showPedestal: true,
    camPos: [3.2, 1.8, 3.6],
    targetY: 0.25,
    build(seed) {
      const noise = new SeededNoise(seed);
      const mesh = buildGrassMesh(seed, noise, flatHeight, grassMat, [], []);
      mesh.position.y = -FLAT_ELEVATION;
      return { object: mesh };
    },
  },
  {
    id: 'birds',
    name: 'Pájaros volando',
    tag: 'Fauna',
    module: 'BirdBuilder.js',
    desc: 'Bandada instanciada de aves costeras estilizadas con aleteo animado en GPU volando en círculos suaves por el cielo.',
    showPedestal: false,
    camPos: [6.4, 2.8, 7.2],
    targetY: 0.4,
    build(seed) {
      const flock = createBirdFlock(9, seed);
      return { object: flock.mesh, update: flock.update };
    },
  },
  {
    id: 'props',
    name: 'Farol y banca',
    tag: 'Mobiliario',
    module: 'PropBuilder.js',
    desc: 'Poste de luz curvo con ampolleta cálida y banca de madera con respaldo delantero y líneas dibujadas.',
    showPedestal: true,
    camPos: [5.6, 3.2, 6.2],
    targetY: 2.0,
    build(seed) {
      const group = new THREE.Group();
      const lamp = makePropMesh(buildStreetLampGeometry(), seed + 1, 26);
      lamp.position.set(-1.3, 0, 0);

      const bench = makePropMesh(buildWoodenBenchGeometry({ snowy: isSnowy }), seed + 2, 26);
      bench.position.set(1.1, 0, 0.3);
      bench.rotation.y = -0.35;

      group.add(lamp, bench);
      return { object: group };
    },
  },
];

// =========================================================================
// 7. GESTIÓN DEL ESCENARIO Y BARRA DINÁMICA DE SUB-VARIANTES
// =========================================================================
let activeRoot = null;
let activeUpdater = null;
const subBar = document.getElementById('sub-variants');

function countTriangles(obj) {
  let tris = 0;
  obj.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const g = child.geometry;
    const base = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    const mult = child.isInstancedMesh ? child.count : 1;
    tris += Math.round(base * mult);
  });
  return tris;
}

function disposeObject(obj) {
  if (!obj) return;
  scene.remove(obj);
  obj.traverse((child) => {
    if ((child.isMesh || child.isLineSegments) && child.geometry) {
      child.geometry.dispose();
    }
    if (child.isLineSegments && child.material) {
      child.material.dispose();
    }
  });
}

function renderSubVariants(item) {
  subBar.innerHTML = '';
  if (!item.variants) {
    subBar.classList.remove('visible');
    return;
  }
  const activeVid = item.getVariantId();
  for (const v of item.variants) {
    const pill = document.createElement('button');
    pill.className = 'sub-pill' + (v.id === activeVid ? ' active' : '');
    pill.textContent = v.label;
    pill.addEventListener('click', () => {
      item.setVariantId(v.id);
      showAsset(item.id, true);
    });
    subBar.appendChild(pill);
  }
  subBar.classList.add('visible');
}

let currentRotationDeg = 0;

function applyStructureRotation(deg, pauseAutoSpin = false) {
  currentRotationDeg = ((Math.round(deg) % 360) + 360) % 360;
  if (activeRoot) {
    activeRoot.rotation.y = THREE.MathUtils.degToRad(currentRotationDeg);
  }
  const slider = document.getElementById('mb-rotation');
  const lbl = document.getElementById('mb-rot-val');
  if (slider) slider.value = String(currentRotationDeg);
  if (lbl) lbl.textContent = `${currentRotationDeg}°`;
  document.querySelectorAll('.rot-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.deg) === currentRotationDeg);
  });
  if (pauseAutoSpin && controls.autoRotate) {
    controls.autoRotate = false;
    const sb = document.getElementById('btn-spin');
    if (sb) sb.classList.remove('active');
  }
}

const builderDrawer = document.getElementById('builder-drawer');
const toggleBuilderBtn = document.getElementById('btn-toggle-builder');
if (toggleBuilderBtn && builderDrawer) {
  toggleBuilderBtn.addEventListener('click', () => {
    builderDrawer.classList.toggle('open');
  });
}

function showAsset(id, resetCamera = true) {
  const item = CATALOG_ITEMS.find((x) => x.id === id) || CATALOG_ITEMS[0];
  const changedCategory = currentAssetId !== item.id;
  currentAssetId = item.id;

  disposeObject(activeRoot);
  activeUpdater = null;

  const built = item.build(currentSeed);
  activeRoot = built.object;
  activeUpdater = built.update || null;
  activeRoot.rotation.y = THREE.MathUtils.degToRad(currentRotationDeg);
  scene.add(activeRoot);

  const meta = built.overrideMeta || item;
  pedestal.visible = item.showPedestal;
  renderSubVariants(item);

  if (builderDrawer) {
    const isBuilder = item.id === 'modular_builder';
    builderDrawer.classList.toggle('visible', isBuilder);
    if (isBuilder && changedCategory) {
      // En escritorio se despliega automáticamente; en celular arranca plegado para no tapar la pantalla
      builderDrawer.classList.toggle('open', window.innerWidth > 760);
    }
  }

  if (resetCamera) {
    camera.position.set(...meta.camPos);
    controls.target.set(0, meta.targetY, 0);
    controls.update();
  }

  const titleEl = document.getElementById('asset-title');
  if (titleEl) titleEl.textContent = meta.name;
  document.getElementById('item-stats').textContent = `${countTriangles(activeRoot).toLocaleString('es-CL')} triángulos · #${currentSeed}`;

  document.querySelectorAll('.cat-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.id === item.id);
  });
}

// =========================================================================
// 7B. CONTROLES INTERACTIVOS DEL COMBINADOR MODULAR Y ROTACIÓN
// =========================================================================
function syncBuilderUI() {
  document.getElementById('mb-layout').value = builderConfig.layout;
  document.getElementById('mb-floors').value = String(builderConfig.floors);
  document.getElementById('mb-roof-style').value = builderConfig.roofStyle;
  document.getElementById('mb-roof-shape').value = builderConfig.roofShape;
  document.getElementById('mb-roof-color').value = `0x${builderConfig.roofColor.toString(16)}`;
  document.getElementById('mb-door').value = builderConfig.doorType;
  document.getElementById('mb-window').value = builderConfig.windowType;
  document.getElementById('mb-sidewall').value = builderConfig.sideWall;
  document.getElementById('mb-porch').checked = builderConfig.hasPorch;
  document.getElementById('mb-balcony').checked = builderConfig.hasBalcony;
  document.getElementById('mb-dormer').checked = builderConfig.hasDormer;
  document.getElementById('mb-chimney').checked = builderConfig.hasChimney;
  document.getElementById('mb-ext-chimney').checked = builderConfig.hasExtChimney;
  document.getElementById('mb-shed').checked = builderConfig.hasShed;
}

function readBuilderUIAndRebuild() {
  builderConfig.layout = document.getElementById('mb-layout').value;
  builderConfig.floors = Number(document.getElementById('mb-floors').value);
  builderConfig.roofStyle = document.getElementById('mb-roof-style').value;
  builderConfig.roofShape = document.getElementById('mb-roof-shape').value;
  builderConfig.roofColor = Number(document.getElementById('mb-roof-color').value);
  builderConfig.doorType = document.getElementById('mb-door').value;
  builderConfig.windowType = document.getElementById('mb-window').value;
  builderConfig.sideWall = document.getElementById('mb-sidewall').value;
  builderConfig.hasPorch = document.getElementById('mb-porch').checked;
  builderConfig.hasBalcony = document.getElementById('mb-balcony').checked;
  builderConfig.hasDormer = document.getElementById('mb-dormer').checked;
  builderConfig.hasChimney = document.getElementById('mb-chimney').checked;
  builderConfig.hasExtChimney = document.getElementById('mb-ext-chimney').checked;
  builderConfig.hasShed = document.getElementById('mb-shed').checked;
  if (currentAssetId === 'modular_builder') {
    showAsset('modular_builder', false);
  }
}

[
  'mb-layout', 'mb-floors', 'mb-roof-style', 'mb-roof-shape',
  'mb-roof-color', 'mb-door', 'mb-window', 'mb-sidewall',
  'mb-porch', 'mb-balcony', 'mb-dormer', 'mb-chimney',
  'mb-ext-chimney', 'mb-shed',
].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', readBuilderUIAndRebuild);
});

// Controles de rotación (botones 0°/90°/180°/270°, slider 0-360° y botón rápido 90° arriba)
document.querySelectorAll('.rot-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyStructureRotation(Number(btn.dataset.deg), true));
});
const rotSlider = document.getElementById('mb-rotation');
if (rotSlider) {
  rotSlider.addEventListener('input', (e) => applyStructureRotation(Number(e.target.value), true));
}
const topRotateBtn = document.getElementById('btn-rotate');
if (topRotateBtn) {
  topRotateBtn.addEventListener('click', () => applyStructureRotation(currentRotationDeg + 90, true));
}

const randComboBtn = document.getElementById('btn-rand-combo');
if (randComboBtn) {
  randComboBtn.addEventListener('click', () => {
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    builderConfig.layout = pick(['cottage_2x2', 'long_3x2', 'l_shape', 'villa_tower']);
    builderConfig.floors = pick([1, 2]);
    builderConfig.roofStyle = pick(['corrugated', 'tiles', 'snowy']);
    builderConfig.roofShape = pick(['gable', 'gable', 'pyramid']);
    builderConfig.roofColor = pick([0xc96b4b, 0x5c7180, 0x7d8c98, 0xd0924b]);
    builderConfig.doorType = pick(['arched_door', 'door']);
    builderConfig.windowType = pick(['shutter', 'window', 'arched_window', 'double_window', 'shop_window']);
    builderConfig.sideWall = pick(['timber', 'medieval_timber', 'stone_base', 'solid', 'planks']);
    builderConfig.hasPorch = Math.random() > 0.25;
    builderConfig.hasBalcony = builderConfig.floors === 2 && Math.random() > 0.35;
    builderConfig.hasDormer = builderConfig.roofShape === 'gable' && Math.random() > 0.35;
    builderConfig.hasChimney = Math.random() > 0.3;
    builderConfig.hasExtChimney = !builderConfig.hasChimney && Math.random() > 0.4;
    builderConfig.hasShed = Math.random() > 0.45;
    syncBuilderUI();
    showAsset('modular_builder', false);
  });
}
syncBuilderUI();

const listEl = document.getElementById('catalog-list');
for (const item of CATALOG_ITEMS) {
  const btn = document.createElement('button');
  btn.className = 'cat-btn';
  btn.dataset.id = item.id;
  btn.innerHTML = `<span class="cat-title">${item.name}</span><span class="cat-tag">${item.tag}</span>`;
  btn.addEventListener('click', () => showAsset(item.id, true));
  listEl.appendChild(btn);
}

function cycleLighting() {
  presetIndex = (presetIndex + 1) % LIGHTING_PRESETS.length;
  const preset = getCatalogPreset(presetIndex);
  syncSunPosition(preset);
  applySkyPreset(skyDome, preset);
  applyRockPreset(rockMat, preset);
  applyBushPreset(bushMat, preset);
  applyGrassPreset(grassMat, preset);
  applyTreePresets(treeCanopyMat, treeTrunkMat, preset);
  applyTreePresets(pineCanopyMat, null, preset);
  applyCelPropPreset(propMat, preset);
  applyCelPropPreset(pedestalMat, preset);
}

function randomizeSeed() {
  currentSeed = Math.floor(1000 + Math.random() * 8999);
  showAsset(currentAssetId, false);
}

const paperPost = createPaperPostProcess(renderer);
const paperBtn = document.getElementById('btn-paper');
function togglePaperFilter() {
  const active = paperPost.toggle();
  paperBtn.classList.toggle('active', active);
}

const snowBtn = document.getElementById('btn-snow');
function toggleSnowMode() {
  isSnowy = !isSnowy;
  const v = isSnowy ? 1 : 0;
  rockMat.uniforms.uSnowAmount.value = v;
  treeCanopyMat.uniforms.uSnowAmount.value = v;
  pineCanopyMat.uniforms.uSnowAmount.value = v;
  bushMat.uniforms.uSnowAmount.value = v;
  grassMat.uniforms.uSnowAmount.value = v;
  setPedestalSnow(isSnowy);
  if (snowBtn) snowBtn.classList.toggle('active', isSnowy);
  if (currentAssetId === 'props') {
    showAsset('props', false);
  }
}

document.getElementById('btn-seed').addEventListener('click', randomizeSeed);
document.getElementById('btn-sun').addEventListener('click', cycleLighting);
if (snowBtn) snowBtn.addEventListener('click', toggleSnowMode);
paperBtn.addEventListener('click', togglePaperFilter);

const spinBtn = document.getElementById('btn-spin');
spinBtn.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  spinBtn.classList.toggle('active', controls.autoRotate);
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyE' && !e.repeat) applyStructureRotation(currentRotationDeg + 90, true);
  if (e.code === 'KeyR' && !e.repeat) randomizeSeed();
  if (e.code === 'KeyL' && !e.repeat) cycleLighting();
  if (e.code === 'KeyN' && !e.repeat) toggleSnowMode();
  if (e.code === 'KeyP' && !e.repeat) togglePaperFilter();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  paperPost.resize();
});

showAsset('modular_builder', true);

// =========================================================================
// 8. BUCLE DE ANIMACIÓN
// =========================================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const elapsed = clock.elapsedTime;

  controls.update();
  skyDome.position.copy(camera.position);
  skyDome.material.uniforms.uTime.value = elapsed;

  bushMat.uniforms.uTime.value = elapsed;
  grassMat.uniforms.uTime.value = elapsed;
  treeCanopyMat.uniforms.uTime.value = elapsed;
  pineCanopyMat.uniforms.uTime.value = elapsed;
  if (activeUpdater) activeUpdater(elapsed);

  paperPost.render(scene, camera);
}

animate();
