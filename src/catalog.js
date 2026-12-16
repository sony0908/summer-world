import './catalog.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SeededNoise } from './core/noise.js';
import { LIGHTING_PRESETS, SURFACE_COLORS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createRockMaterial, applyRockPreset } from './shaders/rockMaterial.js';
import { createBushMaterial, applyBushPreset } from './shaders/bushMaterial.js';
import { createGrassMaterial, applyGrassPreset } from './shaders/grassMaterial.js';
import {
  createTreeCanopyMaterial,
  createTreeTrunkMaterial,
  applyTreePresets,
} from './shaders/treeMaterial.js';
import { createCelPropMaterial, applyCelPropPreset } from './shaders/celPropMaterial.js';
import { createSketchLines } from './shaders/sketchEdges.js';
import { buildSingleCloudGeometry, createCloudMaterial, applyCloudPreset } from './world/CloudBuilder.js';
import { buildRocksGeometry } from './world/RockBuilder.js';
import { buildBushes } from './world/BushBuilder.js';
import { buildSingleTreeArchetype } from './world/TreeBuilder.js';
import { buildConicalPine } from './world/PineBuilder.js';
import { buildGrassMesh } from './world/GrassBuilder.js';
import { buildCoastalHouseGeometry, buildWoodenShedGeometry } from './world/HouseBuilder.js';
import { buildPalmTreeGeometry } from './world/PalmBuilder.js';
import { createBirdFlock } from './world/BirdBuilder.js';
import { buildStreetLampGeometry, buildWoodenBenchGeometry } from './world/PropBuilder.js';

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
camera.position.set(8.8, 5.2, 10.2);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2.0;
controls.maxDistance = 32.0;
controls.autoRotate = true;
controls.autoRotateSpeed = 1.1;

// =========================================================================
// 2. ILUMINACIÓN, CIELO Y PEDESTAL
// =========================================================================
let presetIndex = 0;
let currentSeed = 1042;
let currentAssetId = 'house';
let currentTreeVariant = 'all';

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
sunLight.shadow.camera.left = -16;
sunLight.shadow.camera.right = 16;
sunLight.shadow.camera.top = 16;
sunLight.shadow.camera.bottom = -16;
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 56;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.5;
scene.add(sunLight);
scene.add(sunLight.target);

function syncSunPosition(preset) {
  sunLight.position.set(preset.sunDir.x * 26, preset.sunDir.y * 26, preset.sunDir.z * 26);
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
const propMat = createCelPropMaterial(initialPreset, { fog: false });
const cloudMat = createCloudMaterial(initialPreset);

const pedestalGeo = new THREE.CylinderGeometry(11.5, 10.6, 0.6, 56);
const pedestalColor = new Float32Array(pedestalGeo.attributes.position.count * 3);
for (let i = 0; i < pedestalGeo.attributes.position.count; i++) {
  pedestalColor[i * 3] = SURFACE_COLORS.grassBase.r;
  pedestalColor[i * 3 + 1] = SURFACE_COLORS.grassBase.g;
  pedestalColor[i * 3 + 2] = SURFACE_COLORS.grassBase.b;
}
pedestalGeo.setAttribute('color', new THREE.BufferAttribute(pedestalColor, 3));
const pedestalMat = createCelPropMaterial(initialPreset, { fog: false });
const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
pedestal.position.y = -0.3;
pedestal.receiveShadow = true;
scene.add(pedestal);

// =========================================================================
// 3. SUB-VARIANTES DEL APARTADO "ÁRBOLES"
// =========================================================================
function makeTreeMeshPair(canopyGeometry, trunkGeometry) {
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(canopyGeometry, treeCanopyMat);
  const trunk = new THREE.Mesh(trunkGeometry, treeTrunkMat);
  canopy.castShadow = canopy.receiveShadow = true;
  trunk.castShadow = trunk.receiveShadow = true;
  g.add(canopy, trunk);
  return g;
}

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
        { pos: [-6.5, 0, -2.5], build: () => { const p = buildConicalPine(seed + 11); return makeTreeMeshPair(p.canopyGeometry, p.trunkGeometry); } },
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
    desc: 'Pino clásico de bosque con 5 a 6 faldones cónicos festoneados y sombreado cel-shaded en 3 tonos verde bosque.',
    camPos: [7.8, 4.8, 8.8],
    targetY: 3.3,
    build(seed) {
      const p = buildConicalPine(seed);
      return makeTreeMeshPair(p.canopyGeometry, p.trunkGeometry);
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
    desc: 'Palmera veraniega de tronco curvo anillado y corona de 8–9 frondas arqueadas en verde esmeralda.',
    camPos: [7.8, 4.8, 8.6],
    targetY: 3.1,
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
// 4. APARTADOS PRINCIPALES DEL CATÁLOGO
// =========================================================================
const flatHeight = () => 0;

function wrapWithSketchLines(mesh, seed, thresholdAngle = 24) {
  const group = new THREE.Group();
  const lines = createSketchLines(mesh.geometry, { seed, thresholdAngle });
  group.add(mesh, lines);
  return group;
}

const CATALOG_ITEMS = [
  {
    id: 'house',
    name: 'Casa costera',
    tag: 'Arquitectura',
    module: 'HouseBuilder.js',
    desc: 'Techo sellado sin rendijas, vigas de madera, puerta en arco, persiana verde con lamas, jardinera con plantitas y líneas discontinuas estilo dibujado. Pulsa R para variar estilo y paleta.',
    showPedestal: true,
    camPos: [8.6, 4.8, 10.2],
    targetY: 2.5,
    build(seed) {
      const geo = buildCoastalHouseGeometry(seed);
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = mesh.receiveShadow = true;
      return { object: wrapWithSketchLines(mesh, seed, 24) };
    },
  },
  {
    id: 'shed',
    name: 'Cobertizo de madera',
    tag: 'Arquitectura',
    module: 'HouseBuilder.js',
    desc: 'Cabaña de tablas verticales con puerta metálica clara, techo de zinc acanalado sellado con la inclinación corregida y trazos dibujados no uniformes.',
    showPedestal: true,
    camPos: [5.4, 3.0, 6.4],
    targetY: 1.4,
    build(seed) {
      const geo = buildWoodenShedGeometry();
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = mesh.receiveShadow = true;
      return { object: wrapWithSketchLines(mesh, seed + 5, 22) };
    },
  },
  {
    id: 'trees',
    name: 'Árboles',
    tag: '7 especies + palmeras',
    module: 'TreeBuilder + Pine + Palm',
    desc: 'Apartado completo de árboles: selecciona arriba entre pino cónico, roble ancho, palmera costera, bifurcado en Y, costero inclinado, pino escalonado, ciprés o todos juntos.',
    showPedestal: true,
    hasTreeVariants: true,
    camPos: [14.5, 8.2, 16.5],
    targetY: 3.2,
    build(seed) {
      const variant = TREE_VARIANTS.find((v) => v.id === currentTreeVariant) || TREE_VARIANTS[0];
      return {
        object: variant.build(seed),
        overrideMeta: {
          name: `Árboles · ${variant.label}`,
          module: variant.module,
          desc: variant.desc,
          camPos: variant.camPos,
          targetY: variant.targetY,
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
        mesh.position.set(-footprints[0].x, 0.25, -footprints[0].z);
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
        mesh.position.set(-footprints[0].x, 0.15, -footprints[0].z);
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
      return { object: mesh };
    },
  },
  {
    id: 'cloud',
    name: 'Nube cúmulo 3D',
    tag: 'Cielo',
    module: 'CloudBuilder.js',
    desc: 'Escultura 3D de cúmulo de verano con base plana, volumen abultado y 3 bandas cálidas (crema -> durazno -> sombra fría) sobre cielo azul despejado.',
    showPedestal: false,
    camPos: [5.6, 1.8, 6.8],
    targetY: 0.8,
    build(seed) {
      const geo = buildSingleCloudGeometry(seed, 1.45);
      const mesh = new THREE.Mesh(geo, cloudMat);
      mesh.position.y = 0.4;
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
    desc: 'Poste de luz curvo con ampolleta cálida y banca de madera con líneas sutiles dibujadas para caminos y miradores.',
    showPedestal: true,
    camPos: [5.6, 3.2, 6.2],
    targetY: 2.0,
    build(seed) {
      const group = new THREE.Group();
      const lamp = new THREE.Mesh(buildStreetLampGeometry(), propMat);
      lamp.position.set(-1.3, 0, 0);
      lamp.castShadow = lamp.receiveShadow = true;

      const bench = new THREE.Mesh(buildWoodenBenchGeometry(), propMat);
      bench.position.set(1.1, 0, 0.3);
      bench.rotation.y = -0.35;
      bench.castShadow = bench.receiveShadow = true;

      group.add(
        wrapWithSketchLines(lamp, seed + 1, 26),
        wrapWithSketchLines(bench, seed + 2, 26)
      );
      return { object: group };
    },
  },
];

// =========================================================================
// 5. GESTIÓN DEL ESCENARIO Y SELECTORES
// =========================================================================
let activeRoot = null;
let activeUpdater = null;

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

const subBar = document.getElementById('sub-variants');
for (const v of TREE_VARIANTS) {
  const pill = document.createElement('button');
  pill.className = 'sub-pill';
  pill.dataset.vid = v.id;
  pill.textContent = v.label;
  pill.addEventListener('click', () => {
    currentTreeVariant = v.id;
    showAsset('trees', true);
  });
  subBar.appendChild(pill);
}

function showAsset(id, resetCamera = true) {
  const item = CATALOG_ITEMS.find((x) => x.id === id) || CATALOG_ITEMS[0];
  currentAssetId = item.id;

  disposeObject(activeRoot);
  activeUpdater = null;

  const built = item.build(currentSeed);
  activeRoot = built.object;
  activeUpdater = built.update || null;
  scene.add(activeRoot);

  const meta = built.overrideMeta || item;
  pedestal.visible = item.showPedestal;
  subBar.classList.toggle('visible', Boolean(item.hasTreeVariants));

  if (resetCamera) {
    camera.position.set(...meta.camPos);
    controls.target.set(0, meta.targetY, 0);
    controls.update();
  }

  document.getElementById('asset-name').textContent = meta.name;
  document.getElementById('asset-module').textContent = meta.module;
  document.getElementById('asset-desc').textContent = meta.desc;
  document.getElementById('item-stats').textContent = `${countTriangles(activeRoot).toLocaleString('es-CL')} triángulos · #${currentSeed}`;

  document.querySelectorAll('.cat-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.id === item.id);
  });
  document.querySelectorAll('.sub-pill').forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.vid === currentTreeVariant);
  });
}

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
  applyCelPropPreset(propMat, preset);
  applyCelPropPreset(pedestalMat, preset);
  applyCloudPreset(cloudMat, preset);
}

function randomizeSeed() {
  currentSeed = Math.floor(1000 + Math.random() * 8999);
  showAsset(currentAssetId, false);
}

document.getElementById('btn-seed').addEventListener('click', randomizeSeed);
document.getElementById('btn-sun').addEventListener('click', cycleLighting);

const spinBtn = document.getElementById('btn-spin');
spinBtn.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  spinBtn.classList.toggle('active', controls.autoRotate);
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && !e.repeat) randomizeSeed();
  if (e.code === 'KeyL' && !e.repeat) cycleLighting();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

showAsset('house', true);

// =========================================================================
// 6. BUCLE DE ANIMACIÓN
// =========================================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const elapsed = clock.elapsedTime;

  controls.update();
  skyDome.position.copy(camera.position);

  bushMat.uniforms.uTime.value = elapsed;
  grassMat.uniforms.uTime.value = elapsed;
  treeCanopyMat.uniforms.uTime.value = elapsed;
  if (activeUpdater) activeUpdater(elapsed);

  renderer.render(scene, camera);
}

animate();
