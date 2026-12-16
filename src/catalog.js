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
import { buildSingleCloudGeometry, createCloudMaterial, applyCloudPreset } from './world/CloudBuilder.js';
import { buildRocksGeometry } from './world/RockBuilder.js';
import { buildBushes } from './world/BushBuilder.js';
import { buildTrees } from './world/TreeBuilder.js';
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
camera.position.set(7.5, 4.8, 9.5);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2.0;
controls.maxDistance = 28.0;
controls.autoRotate = true;
controls.autoRotateSpeed = 1.2;

// =========================================================================
// 2. ILUMINACIÓN, CIELO Y PEDESTAL DE PASTO
// =========================================================================
let presetIndex = 0;
let currentSeed = 1042;
let currentAssetId = 'house';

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
sunLight.shadow.camera.left = -12;
sunLight.shadow.camera.right = 12;
sunLight.shadow.camera.top = 12;
sunLight.shadow.camera.bottom = -12;
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 48;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.5;
scene.add(sunLight);
scene.add(sunLight.target);

function syncSunPosition(preset) {
  sunLight.position.set(preset.sunDir.x * 22, preset.sunDir.y * 22, preset.sunDir.z * 22);
  sunLight.target.position.set(0, 0, 0);
  sunLight.target.updateMatrixWorld();
}
syncSunPosition(initialPreset);

const skyDome = createSkyDome(initialPreset);
scene.add(skyDome);

// Materiales compartidos del catálogo
const rockMat = createRockMaterial(initialPreset);
const bushMat = createBushMaterial(initialPreset);
const grassMat = createGrassMaterial(initialPreset);
const treeCanopyMat = createTreeCanopyMaterial(initialPreset);
const treeTrunkMat = createTreeTrunkMaterial(initialPreset);
const propMat = createCelPropMaterial(initialPreset, { fog: false });
const cloudMat = createCloudMaterial(initialPreset);

// Pedestal circular de pasto pastel (recibe sombras nítidas)
const pedestalGeo = new THREE.CylinderGeometry(7.2, 6.6, 0.55, 48);
const pedestalColor = new Float32Array(pedestalGeo.attributes.position.count * 3);
for (let i = 0; i < pedestalGeo.attributes.position.count; i++) {
  pedestalColor[i * 3] = SURFACE_COLORS.grassBase.r;
  pedestalColor[i * 3 + 1] = SURFACE_COLORS.grassBase.g;
  pedestalColor[i * 3 + 2] = SURFACE_COLORS.grassBase.b;
}
pedestalGeo.setAttribute('color', new THREE.BufferAttribute(pedestalColor, 3));
const pedestalMat = createCelPropMaterial(initialPreset, { fog: false });
const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
pedestal.position.y = -0.275;
pedestal.receiveShadow = true;
scene.add(pedestal);

// =========================================================================
// 3. DEFINICIÓN DEL CATÁLOGO DE OBJETOS PROCEDURALES
// =========================================================================
const flatHeight = () => 0;

function extractCenteredSubset(mesh, targetRadius = 5.5) {
  // Recalcula bounding box y centra el objeto en X/Z con la base apoyada en Y=0
  const box = new THREE.Box3().setFromObject(mesh);
  const center = box.getCenter(new THREE.Vector3());
  mesh.position.x -= center.x;
  mesh.position.z -= center.z;
  mesh.position.y -= box.min.y;
  const size = box.getSize(new THREE.Vector3());
  return { size, maxDim: Math.max(size.x, size.y, size.z, targetRadius * 0.4) };
}

const CATALOG_ITEMS = [
  {
    id: 'house',
    name: 'Casa costera',
    tag: 'Arquitectura',
    module: 'HouseBuilder.js',
    desc: 'Casa procedural de 1 o 2 pisos en tonos pastel con techo a dos aguas terracota/rosa, porche con columnas, ventanas con marco y chimenea. Pulsa R para variar colores y altura.',
    showPedestal: true,
    camPos: [8.8, 5.2, 10.2],
    targetY: 2.6,
    build(seed) {
      const geo = buildCoastalHouseGeometry(seed);
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return { object: mesh };
    },
  },
  {
    id: 'shed',
    name: 'Cobertizo de madera',
    tag: 'Arquitectura',
    module: 'HouseBuilder.js',
    desc: 'Cabaña rústica de madera vertical con techo inclinado de zinc acanalado celeste-gris, fiel al estilo de Summer Afternoon.',
    showPedestal: true,
    camPos: [5.5, 3.2, 6.2],
    targetY: 1.4,
    build() {
      const geo = buildWoodenShedGeometry();
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return { object: mesh };
    },
  },
  {
    id: 'tree',
    name: 'Árbol frondoso',
    tag: 'Vegetación',
    module: 'TreeBuilder.js',
    desc: 'Tronco orgánico curvo con ramas bifurcadas y copa Voronoi multi-lóbulo de 3 bandas cel-shaded que se mece suavemente con la brisa.',
    showPedestal: true,
    camPos: [8.5, 5.2, 9.5],
    targetY: 3.4,
    build(seed) {
      // Construir un único árbol muestra centrado usando la misma receta
      const noise = new SeededNoise(seed);
      const { canopyGeometry, trunkGeometry } = buildTrees(seed, noise, flatHeight, []);
      // Tomar solo el primer árbol extrayendo vértices cercanos al primer tronco
      const group = new THREE.Group();
      const canopy = new THREE.Mesh(canopyGeometry, treeCanopyMat);
      const trunk = new THREE.Mesh(trunkGeometry, treeTrunkMat);
      canopy.castShadow = canopy.receiveShadow = true;
      trunk.castShadow = trunk.receiveShadow = true;
      group.add(canopy, trunk);

      // Reubicar centrando el árbol más cercano al origen
      const posAttr = trunkGeometry.attributes.position;
      let cx = 0, cz = 0;
      if (posAttr.count > 0) {
        cx = posAttr.getX(0);
        cz = posAttr.getZ(0);
      }
      group.position.set(-cx, 0, -cz);
      return { object: group };
    },
  },
  {
    id: 'bush',
    name: 'Arbusto Voronoi',
    tag: 'Vegetación',
    module: 'BushBuilder.js',
    desc: 'Masa de alta densidad (1,280 triángulos) tallada con 18–24 racimos Voronoi, crestas angulares, oclusión ambiental en pliegues y 3 tonos verde petróleo sin degradados.',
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
    id: 'palm',
    name: 'Palmera costera',
    tag: 'Vegetación',
    module: 'PalmBuilder.js',
    desc: 'Palmera veraniega de tronco curvo anillado y corona de 8–9 frondas arqueadas en verde esmeralda profundo.',
    showPedestal: true,
    camPos: [7.8, 4.8, 8.6],
    targetY: 3.1,
    build(seed) {
      const geo = buildPalmTreeGeometry(seed);
      const mesh = new THREE.Mesh(geo, propMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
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
    desc: 'Poste de luz curvo con ampolleta cálida y banca de madera para decorar caminos, plazas y miradores.',
    showPedestal: true,
    camPos: [5.6, 3.2, 6.2],
    targetY: 2.0,
    build() {
      const group = new THREE.Group();
      const lamp = new THREE.Mesh(buildStreetLampGeometry(), propMat);
      lamp.position.set(-1.3, 0, 0);
      lamp.castShadow = lamp.receiveShadow = true;

      const bench = new THREE.Mesh(buildWoodenBenchGeometry(), propMat);
      bench.position.set(1.1, 0, 0.3);
      bench.rotation.y = -0.35;
      bench.castShadow = bench.receiveShadow = true;

      group.add(lamp, bench);
      return { object: group };
    },
  },
];

// =========================================================================
// 4. GESTIÓN DEL ESCENARIO DEL CATÁLOGO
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
    if (child.isMesh && child.geometry) {
      child.geometry.dispose();
    }
  });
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

  pedestal.visible = item.showPedestal;

  if (resetCamera) {
    camera.position.set(...item.camPos);
    controls.target.set(0, item.targetY, 0);
    controls.update();
  }

  document.getElementById('asset-name').textContent = item.name;
  document.getElementById('asset-module').textContent = item.module;
  document.getElementById('asset-desc').textContent = item.desc;
  document.getElementById('item-stats').textContent = `${countTriangles(activeRoot).toLocaleString('es-CL')} triángulos · #${currentSeed}`;

  document.querySelectorAll('.cat-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.id === item.id);
  });
}

// Construir botones del panel lateral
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
// 5. BUCLE DE ANIMACIÓN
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
