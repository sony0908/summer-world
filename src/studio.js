import './studio.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LIGHTING_PRESETS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { createTerrainMaterial, applyTerrainPreset } from './shaders/terrainMaterial.js';
import { WorldManager } from './world/WorldManager.js';
import { createRainSystem } from './world/RainSystem.js';
import { createLightningSystem } from './world/LightningSystem.js';
import { createLowMistSystem } from './world/LowMistSystem.js';
import { fetchElevationSampler } from './map/GeoDataLoader.js';
import { getVillaSanPedroData } from './map/VillaSanPedroMap.js';
import { RealMapWorld, MAP_WORLD_SIZE } from './map/RealMapWorld.js';
import { CameraDirector } from './studio/CameraDirector.js';
import { ScenePropManager, STUDIO_ASSET_CATALOG } from './studio/ScenePropManager.js';
import { AssetPreviewer } from './studio/AssetPreviewer.js';

// =========================================================================
// 1. RENDERER (preserveDrawingBuffer para capturas PNG limpias) Y ESCENA
// =========================================================================
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.15, 420);
camera.position.set(16, 11, 28);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 2.0;
controls.maxDistance = 120.0;
controls.target.set(0, 3.5, 8);
controls.update();

const paperPost = createPaperPostProcess(renderer);

// =========================================================================
// 2. ILUMINACIÓN, CIELO Y SISTEMAS DE CLIMA
// =========================================================================
let presetIndex = 0;
let currentPreset = LIGHTING_PRESETS[presetIndex];

const SHADOW_EXTENT = 42;
const SHADOW_SIZE = 2048;

const sunLight = new THREE.DirectionalLight(0xffffff, 1.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
sunLight.shadow.camera.left = -SHADOW_EXTENT;
sunLight.shadow.camera.right = SHADOW_EXTENT;
sunLight.shadow.camera.top = SHADOW_EXTENT;
sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
sunLight.shadow.camera.near = 6;
sunLight.shadow.camera.far = 175;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.6;
scene.add(sunLight);
scene.add(sunLight.target);

const skyDome = createSkyDome(currentPreset, { clouds: true });
scene.add(skyDome);

const rainSystem = createRainSystem(777);
scene.add(rainSystem.mesh);

const lightningSystem = createLightningSystem();
scene.add(lightningSystem.group);

const lowMistSystem = createLowMistSystem(777);
lowMistSystem.applyPreset(currentPreset);
scene.add(lowMistSystem.mesh);

// =========================================================================
// 3. LOCACIONES INTERCAMBIABLES (ISLA / VILLA SAN PEDRO / SET LIMPIO)
// =========================================================================
let activeLocation = 'island';
let activeWorld = null;
let cleanSetGroup = null;
let cleanTerrainMat = null;
let activeGetHeight = () => 0;

const propManager = new ScenePropManager(scene, currentPreset);
const director = new CameraDirector(camera, controls, renderer);
const previewCanvas = document.getElementById('asset-preview-canvas');
const assetPreviewer = previewCanvas ? new AssetPreviewer(previewCanvas, currentPreset) : null;
let activeTab = 'camera';

const toastEl = document.getElementById('studio-toast');
let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

function disposeCurrentLocation() {
  if (activeWorld) {
    if (activeWorld.disposeMeshes) activeWorld.disposeMeshes();
    if (activeWorld.dispose) activeWorld.dispose();
    scene.remove(activeWorld.group);
    activeWorld = null;
  }
  if (cleanSetGroup) {
    scene.remove(cleanSetGroup);
    cleanSetGroup.traverse((c) => { if (c.isMesh && c.geometry) c.geometry.dispose(); });
    cleanSetGroup = null;
  }
  if (cleanTerrainMat) {
    cleanTerrainMat.dispose();
    cleanTerrainMat = null;
  }
}

async function loadLocation(locId) {
  activeLocation = locId;
  disposeCurrentLocation();

  if (locId === 'island') {
    const w = new WorldManager(scene, currentPreset);
    w.generate(1042);
    activeWorld = w;
    activeGetHeight = w.getHeight;
    const sp = w.getSpawnPoint();
    camera.position.set(sp.x + 14, sp.y + 8, sp.z + 18);
    controls.target.set(sp.x, sp.y + 2, sp.z - 6);
    controls.update();
    showToast('Locación: Isla Costera');
  } else if (locId === 'villa_san_pedro') {
    showToast('Cargando Villa San Pedro, Pucón…');
    const elev = await fetchElevationSampler(-39.2689, -71.7853, MAP_WORLD_SIZE);
    const osm = getVillaSanPedroData();
    const baseH = elev.getHeight(0, 10);
    const heightFn = (x, z) => {
      const raw = elev.getHeight(x, z);
      const dx = Math.max(0, Math.abs(x - 10) - 96);
      const dz = Math.max(0, Math.abs(z + 4) - 96);
      const outer = Math.min(1, Math.hypot(dx, dz) / 48);
      return baseH + (raw - baseH) * (0.14 + 0.86 * outer * outer);
    };
    const rw = new RealMapWorld(scene, currentPreset);
    rw.buildFromGeoData({ getHeight: heightFn, osm, seed: 3926 });
    activeWorld = rw;
    activeGetHeight = rw.getHeight;
    const sp = rw.getSpawnPoint();
    camera.position.set(sp.x + 12, sp.y + 9, sp.z + 16);
    controls.target.set(sp.x + 4, sp.y + 3, sp.z - 22);
    controls.update();
    showToast('Locación: Villa San Pedro, Pucón');
  } else {
    // Set limpio (prado suave infinito listo para armar tu escena desde cero)
    cleanSetGroup = new THREE.Group();
    const geo = new THREE.PlaneGeometry(240, 240, 48, 48);
    geo.rotateX(-Math.PI * 0.5);
    const deps = new Float32Array(geo.attributes.position.count).fill(0.15);
    geo.setAttribute('aDepression', new THREE.BufferAttribute(deps, 1));
    cleanTerrainMat = createTerrainMaterial(currentPreset);
    const ground = new THREE.Mesh(geo, cleanTerrainMat);
    ground.position.y = 2.0;
    ground.receiveShadow = true;
    cleanSetGroup.add(ground);
    scene.add(cleanSetGroup);

    activeGetHeight = () => 2.0;
    camera.position.set(12, 8.5, 16);
    controls.target.set(0, 3.2, 0);
    controls.update();
    showToast('Locación: Set Limpio (coloca casas y objetos)');
  }

  lowMistSystem.rebuildHeights(activeGetHeight);
  syncAllAtmosphere();
}

// =========================================================================
// 4. CLIMA, ILUMINACIÓN Y ESTILO VISUAL
// =========================================================================
let currentWeather = 0.35;
let currentFog = 0.0;
let currentWind = 0.15;
let currentWetness = 0.0;
let isSnowy = false;

function syncAllAtmosphere() {
  skyDome.material.uniforms.uWeather.value = currentWeather;
  skyDome.material.uniforms.uFogDensity.value = currentFog;

  if (activeWorld) {
    if (activeWorld.seaMaterial) activeWorld.seaMaterial.uniforms.uWeather.value = currentWeather;
    activeWorld.setSnowAmount(isSnowy ? 1 : 0);
    activeWorld.setFogDensity(currentFog);
    activeWorld.setWindStrength(currentWind);
    activeWorld.setRainWetness(currentWetness);
  }
  if (cleanTerrainMat) {
    cleanTerrainMat.uniforms.uSnowAmount.value = isSnowy ? 1 : 0;
    cleanTerrainMat.uniforms.uFogDensity.value = currentFog;
    cleanTerrainMat.uniforms.uRainWetness.value = currentWetness;
  }

  propManager.setSnowAmount(isSnowy ? 1 : 0);
  propManager.setFogDensity(currentFog);
  propManager.setWindStrength(currentWind);
  if (assetPreviewer) assetPreviewer.setSnowAmount(isSnowy ? 1 : 0);
}

function setLighting(idx) {
  presetIndex = ((idx % LIGHTING_PRESETS.length) + LIGHTING_PRESETS.length) % LIGHTING_PRESETS.length;
  currentPreset = LIGHTING_PRESETS[presetIndex];
  applySkyPreset(skyDome, currentPreset);
  lowMistSystem.applyPreset(currentPreset);
  if (activeWorld) activeWorld.applyLightingPreset(currentPreset);
  if (cleanTerrainMat) applyTerrainPreset(cleanTerrainMat, currentPreset);
  propManager.applyLightingPreset(currentPreset);
  if (assetPreviewer) assetPreviewer.applyLightingPreset(currentPreset);
  document.querySelectorAll('.light-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.light) === presetIndex);
  });
}

// =========================================================================
// 5. UI DEL ESTUDIO (PESTAÑAS, KEYFRAMES, PROPS, GRABACIÓN, ENCUADRE)
// =========================================================================
const drawer = document.getElementById('studio-drawer');
const toggleDrawerBtn = document.getElementById('btn-toggle-drawer');
toggleDrawerBtn.addEventListener('click', () => {
  const open = drawer.classList.toggle('open');
  toggleDrawerBtn.classList.toggle('active', open);
});
if (window.innerWidth <= 760) {
  drawer.classList.remove('open');
  toggleDrawerBtn.classList.remove('active');
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === tab));
    if (activeTab === 'scene' && assetPreviewer) {
      assetPreviewer.render(0, 0);
    }
  });
});

document.getElementById('sel-location').addEventListener('change', (e) => loadLocation(e.target.value));

// Encuadre cinematográfico (Libre / 16:9 / 9:16 / 1:1)
let currentAspect = 'free';
const frameBox = document.getElementById('frame-box');
function updateAspectOverlay() {
  if (currentAspect === 'free') {
    frameBox.classList.remove('cropped');
    frameBox.style.width = '100%';
    frameBox.style.height = '100%';
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ratios = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };
  const r = ratios[currentAspect] || (vw / vh);
  let w = vw;
  let h = w / r;
  if (h > vh) {
    h = vh;
    w = h * r;
  }
  frameBox.classList.add('cropped');
  frameBox.style.width = `${Math.round(w)}px`;
  frameBox.style.height = `${Math.round(h)}px`;
}

document.querySelectorAll('.opt-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentAspect = btn.dataset.aspect;
    document.querySelectorAll('.opt-pill').forEach((b) => b.classList.toggle('active', b === btn));
    updateAspectOverlay();
  });
});
document.getElementById('chk-thirds').addEventListener('change', (e) => {
  frameBox.classList.toggle('show-thirds', e.target.checked);
});

// FOV y movimiento automático
const slFov = document.getElementById('sl-fov');
const valFov = document.getElementById('val-fov');
slFov.addEventListener('input', (e) => {
  camera.fov = Number(e.target.value);
  camera.updateProjectionMatrix();
  valFov.textContent = `${camera.fov}°`;
});

const motionSubpanel = document.getElementById('motion-subpanel');
const btnDirNeg = document.getElementById('btn-dir-neg');
const btnDirPos = document.getElementById('btn-dir-pos');
const slMotionSpeed = document.getElementById('sl-motion-speed');
const valMotionSpeed = document.getElementById('val-motion-speed');
const slHandheld = document.getElementById('sl-handheld');
const valHandheld = document.getElementById('val-handheld');

if (motionSubpanel) motionSubpanel.classList.add('dimmed');

document.querySelectorAll('.motion-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    director.setAutoMotion(btn.dataset.motion);
  });
});

document.querySelectorAll('.dir-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    director.setMotionDirection(Number(btn.dataset.dir));
  });
});

slMotionSpeed.addEventListener('input', (e) => {
  const v = Number(e.target.value);
  director.setMotionSpeed(v);
  valMotionSpeed.textContent = `${v.toFixed(1)}×`;
});

slHandheld.addEventListener('input', (e) => {
  const v = Number(e.target.value);
  director.setHandheldAmount(v);
  valHandheld.textContent = `${Math.round(v * 100)}%`;
});

// Keyframes de cámara
const kfListEl = document.getElementById('kf-list');
const kfDurEl = document.getElementById('kf-duration');
const btnPlayKf = document.getElementById('btn-play-kf');
const btnRec = document.getElementById('btn-rec');
const recLabel = document.getElementById('rec-label');
const recTimer = document.getElementById('rec-timer');

director.onStateChange(({ keyframes, isPlaying, isRecording, autoMotion, motionDir }) => {
  document.querySelectorAll('.motion-pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.motion === autoMotion);
  });
  document.querySelectorAll('.dir-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.dir) === motionDir);
  });
  if (motionSubpanel) {
    motionSubpanel.classList.toggle('dimmed', autoMotion === 'none');
  }
  if (btnDirNeg && btnDirPos) {
    if (autoMotion === 'push') {
      btnDirNeg.textContent = '◀ Alejar';
      btnDirPos.textContent = 'Acercar ▶';
    } else if (autoMotion === 'crane') {
      btnDirNeg.textContent = '▼ Bajar';
      btnDirPos.textContent = 'Subir ▲';
    } else {
      btnDirNeg.textContent = '◀ Izquierda';
      btnDirPos.textContent = 'Derecha ▶';
    }
  }
  btnPlayKf.textContent = isPlaying ? '⏹ Detener' : '▶ Reproducir';
  btnPlayKf.classList.toggle('active', isPlaying);

  btnRec.classList.toggle('recording', isRecording);
  recLabel.textContent = isRecording ? 'STOP' : 'REC';
  if (!isRecording) recTimer.textContent = '';

  // Ocultar aro de selección durante la grabación para video 100% limpio
  propManager.setSelectionVisible(!isRecording);

  kfDurEl.textContent = `${director.getTotalDuration().toFixed(1)}s`;
  kfListEl.innerHTML = '';
  if (keyframes.length === 0) {
    kfListEl.innerHTML = '<div class="empty-note">Mueve la cámara y captura 2 o más tomas para animar un plano secuencia.</div>';
  } else {
    keyframes.forEach((kf, idx) => {
      const row = document.createElement('div');
      row.className = 'kf-item';
      row.innerHTML = `<span>#${idx + 1} ${kf.label} (${Math.round(kf.fov)}°)</span>`;
      row.addEventListener('click', () => director.jumpToKeyframe(idx));
      const del = document.createElement('button');
      del.className = 'kf-del';
      del.textContent = '×';
      del.addEventListener('click', (e) => { e.stopPropagation(); director.removeKeyframe(idx); });
      row.appendChild(del);
      kfListEl.appendChild(row);
    });
  }
});

document.getElementById('btn-add-kf').addEventListener('click', () => {
  director.addKeyframe();
  showToast(`Toma #${director.keyframes.length} capturada`);
});
document.getElementById('btn-clear-kf').addEventListener('click', () => director.clearKeyframes());
document.getElementById('sl-seg-dur').addEventListener('input', (e) => {
  director.setSegmentDuration(e.target.value);
  document.getElementById('val-seg-dur').textContent = `${Number(e.target.value).toFixed(1)}s`;
  kfDurEl.textContent = `${director.getTotalDuration().toFixed(1)}s`;
});
btnPlayKf.addEventListener('click', () => {
  if (director.isPlaying) director.stopPlayback();
  else if (!director.startPlayback()) showToast('Captura al menos 2 tomas primero');
});
document.getElementById('btn-rec-kf').addEventListener('click', () => {
  if (!director.startPlayback({ recordTake: true })) {
    showToast('Captura al menos 2 tomas para grabar un plano');
  } else {
    drawer.classList.remove('open');
    toggleDrawerBtn.classList.remove('active');
    showToast('Grabando recorrido cinematográfico…');
  }
});

btnRec.addEventListener('click', () => {
  if (director.isRecording) {
    director.stopRecording();
    showToast('Video guardado (.webm)');
  } else {
    if (director.startRecording(30)) {
      showToast('Grabando video en vivo…');
    }
  }
});

document.getElementById('btn-snap').addEventListener('click', () => {
  propManager.setSelectionVisible(false);
  paperPost.render(scene, camera);
  director.captureSnapshotPNG();
  propManager.setSelectionVisible(!director.isRecording);
  showToast('Captura PNG guardada');
});

// =========================================================================
// 6. ESCENA: COLOCAR OBJETOS, TOCAR SUELO E IMPORTAR .GLB
// =========================================================================
const selAsset = document.getElementById('sel-asset');
const previewTag = document.getElementById('asset-preview-tag');
for (const item of STUDIO_ASSET_CATALOG) {
  const opt = document.createElement('option');
  opt.value = item.id;
  opt.textContent = `${item.group}: ${item.label}`;
  selAsset.appendChild(opt);
}

function updateAssetPreview() {
  const item = STUDIO_ASSET_CATALOG.find((a) => a.id === selAsset.value);
  if (previewTag && item) previewTag.textContent = item.label;
  if (assetPreviewer && selAsset.value) {
    assetPreviewer.showAsset(selAsset.value);
    if (activeTab === 'scene') assetPreviewer.render(0, 0);
  }
}
selAsset.addEventListener('change', updateAssetPreview);
updateAssetPreview();

let clickToPlaceMode = false;
const btnPlaceClick = document.getElementById('btn-place-click');
btnPlaceClick.addEventListener('click', () => {
  clickToPlaceMode = !clickToPlaceMode;
  btnPlaceClick.classList.toggle('active', clickToPlaceMode);
  showToast(clickToPlaceMode ? 'Toca el suelo para colocar el objeto' : 'Modo tocar suelo desactivado');
});

document.getElementById('btn-place-center').addEventListener('click', () => {
  const t = controls.target;
  const pos = new THREE.Vector3(t.x, activeGetHeight(t.x, t.z), t.z);
  propManager.placeAsset(selAsset.value, pos, activeGetHeight);
  showToast('Objeto colocado con nivelación automática');
});

document.getElementById('inp-glb').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  showToast(`Estilizando ${file.name} a Ghibli…`);
  try {
    const t = controls.target;
    const pos = new THREE.Vector3(t.x, activeGetHeight(t.x, t.z), t.z);
    await propManager.importGLBFile(file, pos);
    showToast(`${file.name} estilizado en escena`);
  } catch (err) {
    console.error(err);
    showToast('No se pudo cargar el archivo .glb');
  }
  e.target.value = '';
});

// Selección y transformación de objetos en escena
const selectedPanel = document.getElementById('selected-panel');
const selObjName = document.getElementById('sel-obj-name');
const slObjRot = document.getElementById('sl-obj-rot');
const valObjRot = document.getElementById('val-obj-rot');
const slObjScale = document.getElementById('sl-obj-scale');
const valObjScale = document.getElementById('val-obj-scale');
const objListEl = document.getElementById('obj-list');
const objCountEl = document.getElementById('obj-count');

propManager.onSelectChange((selected, allItems) => {
  objCountEl.textContent = String(allItems.length);
  if (selected) {
    selectedPanel.classList.remove('hidden');
    selObjName.textContent = selected.label;
    const deg = Math.round(((THREE.MathUtils.radToDeg(selected.object.rotation.y) % 360) + 360) % 360);
    slObjRot.value = String(deg);
    valObjRot.textContent = `${deg}°`;
    slObjScale.value = selected.object.scale.x.toFixed(2);
    valObjScale.textContent = `${selected.object.scale.x.toFixed(2)}×`;
  } else {
    selectedPanel.classList.add('hidden');
  }

  objListEl.innerHTML = '';
  for (const item of allItems) {
    const row = document.createElement('div');
    row.className = 'kf-item' + (selected && selected.id === item.id ? ' active' : '');
    row.innerHTML = `<span>${item.label}</span>`;
    row.addEventListener('click', () => propManager.selectItem(item.id));
    objListEl.appendChild(row);
  }
});

slObjRot.addEventListener('input', (e) => {
  const deg = Number(e.target.value);
  valObjRot.textContent = `${deg}°`;
  propManager.setSelectedTransform({ rotDeg: deg, getHeight: activeGetHeight });
});
slObjScale.addEventListener('input', (e) => {
  const sc = Number(e.target.value);
  valObjScale.textContent = `${sc.toFixed(2)}×`;
  propManager.setSelectedTransform({ scale: sc, getHeight: activeGetHeight });
});
document.querySelectorAll('.nudge-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    propManager.setSelectedTransform({
      dx: Number(btn.dataset.dx),
      dz: Number(btn.dataset.dz),
      getHeight: activeGetHeight,
    });
  });
});
document.getElementById('btn-del-obj').addEventListener('click', () => propManager.deleteSelected());
document.getElementById('btn-clear-objs').addEventListener('click', () => propManager.clearAll());

// Raycaster para tocar el suelo y colocar o seleccionar objetos
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  if (clickToPlaceMode) {
    const targets = [];
    if (activeWorld?.group) targets.push(activeWorld.group);
    if (cleanSetGroup) targets.push(cleanSetGroup);
    const hits = raycaster.intersectObjects(targets, true);
    if (hits.length > 0) {
      propManager.placeAsset(selAsset.value, hits[0].point, activeGetHeight);
    }
    return;
  }

  const propHits = raycaster.intersectObject(propManager.group, true);
  if (propHits.length > 0) {
    const id = propManager.pickItemFromObject(propHits[0].object);
    if (id) propManager.selectItem(id);
  }
});

// =========================================================================
// 7. CONTROLES DE CLIMA EN PESTAÑA CLIMA
// =========================================================================
document.querySelectorAll('.light-pill').forEach((btn) => {
  btn.addEventListener('click', () => setLighting(Number(btn.dataset.light)));
});

const stWeather = document.getElementById('st-weather');
const stFog = document.getElementById('st-fog');
const stWind = document.getElementById('st-wind');
const btnStSnow = document.getElementById('btn-st-snow');
const btnStPaper = document.getElementById('btn-st-paper');

function updateWeatherUI() {
  stWeather.value = String(currentWeather);
  stFog.value = String(currentFog);
  stWind.value = String(currentWind);
  document.getElementById('st-cloud-val').textContent = `${Math.round(currentWeather * 100)}%`;
  document.getElementById('st-fog-val').textContent = `${Math.round(currentFog * 100)}%`;
  document.getElementById('st-wind-val').textContent = `${Math.round(currentWind * 100)}%`;
  btnStSnow.classList.toggle('active', isSnowy);
  syncAllAtmosphere();
}

stWeather.addEventListener('input', (e) => { currentWeather = Number(e.target.value); updateWeatherUI(); });
stFog.addEventListener('input', (e) => { currentFog = Number(e.target.value); updateWeatherUI(); });
stWind.addEventListener('input', (e) => { currentWind = Number(e.target.value); updateWeatherUI(); });

btnStSnow.addEventListener('click', () => {
  isSnowy = !isSnowy;
  if (isSnowy) currentWetness = 0;
  updateWeatherUI();
});
btnStPaper.addEventListener('click', () => {
  btnStPaper.classList.toggle('active', paperPost.toggle());
});

document.querySelectorAll('.clim-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const c = btn.dataset.clim;
    if (c === 'clear') { isSnowy = false; currentWeather = 0.25; currentFog = 0; currentWind = 0.15; }
    else if (c === 'fog') { currentWeather = 0.55; currentFog = 0.85; currentWind = 0.18; }
    else if (c === 'storm') {
      isSnowy = false; currentWeather = 0.96; currentFog = 0.35; currentWind = 0.92;
      currentWetness = 0.85;
      lightningSystem.triggerNow(camera.position);
    } else if (c === 'blizzard') {
      isSnowy = true; currentWeather = 0.94; currentFog = 0.62; currentWind = 0.88; currentWetness = 0;
    }
    updateWeatherUI();
  });
});

// Atajos de teclado (WASD para mover cámara libremente + L/N/P/V)
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT'].includes(document.activeElement?.tagName)) return;
  keys.add(e.code);
  if (e.code === 'KeyL' && !e.repeat) setLighting(presetIndex + 1);
  if (e.code === 'KeyN' && !e.repeat) { isSnowy = !isSnowy; updateWeatherUI(); }
  if (e.code === 'KeyP' && !e.repeat) btnStPaper.classList.toggle('active', paperPost.toggle());
  if (e.code === 'KeyV' && !e.repeat) btnRec.click();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  paperPost.resize();
  updateAspectOverlay();
});

// Cargar locación inicial
loadLocation('island');

// =========================================================================
// 8. BUCLE PRINCIPAL DE ESTUDIO
// =========================================================================
const clock = new THREE.Clock();
const moveFwd = new THREE.Vector3();
const moveRight = new THREE.Vector3();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;

  // Vuelo suave WASD + Q/E para posicionar la cámara del estudio
  if (!director.isPlaying && keys.size > 0) {
    const spd = (keys.has('ShiftLeft') ? 22 : 11) * dt;
    camera.getWorldDirection(moveFwd);
    moveFwd.y = 0;
    if (moveFwd.lengthSq() > 0.001) moveFwd.normalize();
    moveRight.crossVectors(moveFwd, camera.up).normalize();

    const delta = new THREE.Vector3();
    if (keys.has('KeyW')) delta.addScaledVector(moveFwd, spd);
    if (keys.has('KeyS')) delta.addScaledVector(moveFwd, -spd);
    if (keys.has('KeyD')) delta.addScaledVector(moveRight, spd);
    if (keys.has('KeyA')) delta.addScaledVector(moveRight, -spd);
    if (keys.has('KeyE')) delta.y += spd * 0.7;
    if (keys.has('KeyQ')) delta.y -= spd * 0.7;

    if (delta.lengthSq() > 0) {
      camera.position.add(delta);
      controls.target.add(delta);
    }
  }

  director.update(dt);
  controls.update();

  if (director.isRecording) {
    recTimer.textContent = director.getRecordingElapsedText();
  }

  if (activeWorld) activeWorld.update(elapsed);
  if (cleanTerrainMat) cleanTerrainMat.uniforms.uTime.value = elapsed;
  propManager.update(elapsed);

  const flash = lightningSystem.update(dt, camera.position, currentWeather >= 0.85);
  skyDome.material.uniforms.uLightning.value = flash;
  if (activeWorld) activeWorld.setLightningFlash(flash);
  if (cleanTerrainMat) cleanTerrainMat.uniforms.uLightning.value = flash;
  propManager.setLightningFlash(flash);

  rainSystem.update(elapsed, camera.position, currentWeather, currentWind, isSnowy ? 1 : 0, flash);

  const targetWet = isSnowy ? 0.0 : Math.max(0, Math.min(1, (currentWeather - 0.56) / 0.34));
  currentWetness += (targetWet - currentWetness) * Math.min(1, dt * 0.45);
  if (activeWorld) activeWorld.setRainWetness(currentWetness);
  if (cleanTerrainMat) cleanTerrainMat.uniforms.uRainWetness.value = currentWetness;

  lowMistSystem.update(elapsed, currentFog, currentWind, flash);

  skyDome.position.copy(camera.position);
  skyDome.material.uniforms.uTime.value = elapsed;

  // Centrar sombras en el objetivo de cámara (texel-snapped)
  const texelWorld = (SHADOW_EXTENT * 2) / SHADOW_SIZE;
  const fx = Math.round(controls.target.x / texelWorld) * texelWorld;
  const fy = Math.round(controls.target.y / texelWorld) * texelWorld;
  const fz = Math.round(controls.target.z / texelWorld) * texelWorld;
  sunLight.target.position.set(fx, fy, fz);
  sunLight.position.set(
    fx + currentPreset.sunDir.x * 75,
    fy + currentPreset.sunDir.y * 75,
    fz + currentPreset.sunDir.z * 75
  );
  sunLight.target.updateMatrixWorld();

  paperPost.render(scene, camera);

  if (assetPreviewer && drawer.classList.contains('open') && activeTab === 'scene' && !director.isRecording) {
    assetPreviewer.render(dt, elapsed);
  }
}

animate();
