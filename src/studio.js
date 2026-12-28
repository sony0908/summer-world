import './studio.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LIGHTING_PRESETS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { createTerrainMaterial, applyTerrainPreset } from './shaders/terrainMaterial.js';
import { createCelPropMaterial, applyCelPropPreset } from './shaders/celPropMaterial.js';
import { createSketchLines } from './shaders/sketchEdges.js';
import { WorldManager } from './world/WorldManager.js';
import { createRainSystem } from './world/RainSystem.js';
import { createLightningSystem } from './world/LightningSystem.js';
import { createLowMistSystem } from './world/LowMistSystem.js';
import { CameraDirector } from './studio/CameraDirector.js';
import { ScenePropManager, STUDIO_ASSET_CATALOG } from './studio/ScenePropManager.js';
import { AssetPreviewer } from './studio/AssetPreviewer.js';
import { GoogleDriveSync } from './studio/GoogleDriveSync.js';
import { StoryboardPlayer } from './studio/StoryboardPlayer.js';
import { ScriptStudio } from './studio/ScriptStudio.js';
import { VideoExporter } from './export/VideoExporter.js';
import {
  validateStoryboardCinematography,
  applySafeCinematographyFixes,
} from './studio/CinematographyValidator.js';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import {
  serializeSceneState,
  applySceneRecipe,
  loadDirectorMemory,
  saveDirectorMemory,
  createEmptyMemory,
  getGenreMemory,
  recordDirectorCorrection,
  buildMemoryPromptContext,
  loadAssetWishlist,
  saveAssetWishlist,
  addWishlistAssets,
  generateLocalScriptFromIdea,
  generateLocalStoryboardFromScript,
} from './studio/SceneSerializer.js';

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

// Conectar contexto anti-clipping (terreno + bounding boxes de estructuras colocadas)
const _tmpObstacleBox = new THREE.Box3();
director.setCollisionContext({
  getGroundHeight: (x, z) => (activeGetHeight ? activeGetHeight(x, z) : 0),
  getObstacleBoxes: () => {
    const boxes = [];
    for (const item of propManager.items) {
      if (!item?.object || item.type === 'birds') continue;
      const box = _tmpObstacleBox.setFromObject(item.object).clone();
      if (!box.isEmpty()) boxes.push(box);
    }
    return boxes;
  },
});

// Indicador de carga flotante (spinner + cronómetro) para todas las llamadas a IA
const aiLoaderPill = document.getElementById('ai-loader-pill');
const aiLoaderText = document.getElementById('ai-loader-text');
const aiLoaderTime = document.getElementById('ai-loader-time');
let aiLoaderTimer = null;
let aiLoaderStartMs = 0;

function setAiLoader(active, label = 'Gemini trabajando…') {
  if (!aiLoaderPill) return;
  if (active) {
    aiLoaderStartMs = performance.now();
    if (aiLoaderText) aiLoaderText.textContent = label;
    if (aiLoaderTime) aiLoaderTime.textContent = '0s';
    aiLoaderPill.classList.remove('hidden');
    if (aiLoaderTimer) clearInterval(aiLoaderTimer);
    aiLoaderTimer = setInterval(() => {
      const sec = Math.floor((performance.now() - aiLoaderStartMs) / 1000);
      if (aiLoaderTime) aiLoaderTime.textContent = `${sec}s`;
    }, 500);
  } else {
    if (aiLoaderTimer) {
      clearInterval(aiLoaderTimer);
      aiLoaderTimer = null;
    }
    aiLoaderPill.classList.add('hidden');
  }
}
const previewCanvas = document.getElementById('asset-preview-canvas');
const assetPreviewer = previewCanvas ? new AssetPreviewer(previewCanvas, currentPreset) : null;
let activeTab = 'camera';

const appVersionEl = document.getElementById('app-version');
if (appVersionEl) {
  const buildTag = typeof __STUDIO_BUILD__ !== 'undefined' ? __STUDIO_BUILD__ : 'v0.3.0';
  appVersionEl.textContent = `${buildTag} · Ctrl+Shift+R`;
}

const toastEl = document.getElementById('studio-toast');
let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

let cleanDioramaMat = null;

function disposeCurrentLocation() {
  if (activeWorld) {
    if (activeWorld.disposeMeshes) activeWorld.disposeMeshes();
    if (activeWorld.dispose) activeWorld.dispose();
    scene.remove(activeWorld.group);
    activeWorld = null;
  }
  if (cleanSetGroup) {
    scene.remove(cleanSetGroup);
    cleanSetGroup.traverse((c) => {
      if ((c.isMesh || c.isLineSegments) && c.geometry) c.geometry.dispose();
      if (c.isLineSegments && c.material) c.material.dispose();
    });
    cleanSetGroup = null;
  }
  if (cleanTerrainMat) {
    cleanTerrainMat.dispose();
    cleanTerrainMat = null;
  }
  if (cleanDioramaMat) {
    cleanDioramaMat.dispose();
    cleanDioramaMat = null;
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
  } else if (locId === 'diorama') {
    // Escenario Diorama / Explicativo: plataforma flotante estilo Ghibli
    cleanSetGroup = new THREE.Group();
    cleanTerrainMat = createTerrainMaterial(currentPreset);
    cleanDioramaMat = createCelPropMaterial(currentPreset, { fog: true });

    // Superficie superior circular de prado suave
    const topGeo = new THREE.CylinderGeometry(16.0, 16.4, 0.55, 32, 1);
    const deps = new Float32Array(topGeo.attributes.position.count).fill(0.05);
    topGeo.setAttribute('aDepression', new THREE.BufferAttribute(deps, 1));
    const topMesh = new THREE.Mesh(topGeo, cleanTerrainMat);
    topMesh.position.y = 2.0 - 0.275;
    topMesh.receiveShadow = true;
    topMesh.castShadow = true;
    cleanSetGroup.add(topMesh);

    // Base flotante biselada de tierra/roca pintada en gouache
    const baseGeo = new THREE.CylinderGeometry(16.3, 8.8, 4.6, 16, 1);
    const posAttr = baseGeo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    const colTop = new THREE.Color('#9a7b58');
    const colBot = new THREE.Color('#6b6359');
    const tmpCol = new THREE.Color();
    for (let i = 0; i < posAttr.count; i++) {
      const yNorm = THREE.MathUtils.clamp((posAttr.getY(i) + 2.3) / 4.6, 0, 1);
      tmpCol.copy(colBot).lerp(colTop, yNorm);
      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }
    baseGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const baseMesh = new THREE.Mesh(baseGeo, cleanDioramaMat);
    baseMesh.position.y = 2.0 - 0.55 - 2.3;
    baseMesh.receiveShadow = true;
    baseMesh.castShadow = true;
    baseMesh.add(createSketchLines(baseGeo, { seed: 404, thresholdAngle: 24 }));
    cleanSetGroup.add(baseMesh);

    scene.add(cleanSetGroup);
    activeGetHeight = () => 2.0;
    camera.position.set(13, 9.5, 19);
    controls.target.set(0, 3.0, -1);
    controls.update();
    showToast('Locación: Escenario Diorama (Explicativo)');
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
  if (cleanDioramaMat?.uniforms?.uFogDensity) {
    cleanDioramaMat.uniforms.uFogDensity.value = currentFog;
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
  if (cleanDioramaMat) applyCelPropPreset(cleanDioramaMat, currentPreset);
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

// Encuadre cinematográfico (Libre / 16:9 / 9:16 / 1:1) + zona segura + focalX por toma
let currentAspect = 'free';
let currentFocalX = 0;
const frameBox = document.getElementById('frame-box');
const chkSafeZone = document.getElementById('chk-safe-zone');
const slFocalX = document.getElementById('sl-focal-x');
const valFocalX = document.getElementById('val-focal-x');

function setCurrentFocalX(val, { syncActiveShot = false } = {}) {
  currentFocalX = Math.max(-1, Math.min(1, Number(val) || 0));
  if (slFocalX) slFocalX.value = String(currentFocalX);
  if (valFocalX) valFocalX.textContent = currentFocalX.toFixed(2);
  if (syncActiveShot && activeStoryboard?.shots?.[activeShotIndex]) {
    if (!activeStoryboard.shots[activeShotIndex].camera) {
      activeStoryboard.shots[activeShotIndex].camera = {};
    }
    activeStoryboard.shots[activeShotIndex].camera.focalX = Math.round(currentFocalX * 100) / 100;
  }
  updateAspectOverlay();
}

function updateAspectOverlay() {
  if (currentAspect === 'free') {
    frameBox.classList.remove('cropped', 'show-safe-zone');
    frameBox.style.width = '100%';
    frameBox.style.height = '100%';
    frameBox.style.transform = '';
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
  frameBox.classList.toggle('show-safe-zone', currentAspect === '9:16' && Boolean(chkSafeZone?.checked));
  frameBox.style.width = `${Math.round(w)}px`;
  frameBox.style.height = `${Math.round(h)}px`;

  // Desplazamiento horizontal idéntico a VideoExporter._computeSourceCrop
  const maxShiftPx = Math.max(0, (vw - w) * 0.5);
  const shiftPx = Math.round(currentFocalX * maxShiftPx);
  frameBox.style.transform = shiftPx !== 0 ? `translateX(${shiftPx}px)` : '';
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
chkSafeZone?.addEventListener('change', () => updateAspectOverlay());
slFocalX?.addEventListener('input', (e) => setCurrentFocalX(e.target.value, { syncActiveShot: true }));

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

// Barra flotante de transporte cinematográfico (Inicio / Atrás / Pausa / Detener / Adelantar)
const transportBar = document.getElementById('transport-bar');
const btnTrStart = document.getElementById('btn-tr-start');
const btnTrBack = document.getElementById('btn-tr-back');
const btnTrPause = document.getElementById('btn-tr-pause');
const btnTrStop = document.getElementById('btn-tr-stop');
const btnTrFwd = document.getElementById('btn-tr-fwd');
const trStatusEl = document.getElementById('tr-status');

const MOTION_LABELS = {
  none: 'Fija',
  dolly: 'Travelling',
  orbit: 'Órbita',
  push: 'Acercar',
  crane: 'Grúa',
  pan: 'Paneo',
  aerial: 'Aéreo',
};

btnTrStart?.addEventListener('click', () => {
  propManager.resetPathsToStart(activeGetHeight);
  if (director.rewindToStart()) showToast('Cámara y personajes al inicio');
});
btnTrBack?.addEventListener('click', () => {
  director.stepMotion(-2.0);
});
btnTrPause?.addEventListener('click', () => {
  const paused = director.togglePause();
  if (director.isPlaying || director.autoMotion !== 'none') {
    showToast(paused ? 'Cámara en pausa' : 'Cámara reanudada');
  }
});
btnTrStop?.addEventListener('click', () => {
  director.stopAndReset();
  propManager.resetPathsToStart(activeGetHeight);
  showToast('Movimiento detenido');
});
btnTrFwd?.addEventListener('click', () => {
  director.stepMotion(2.0);
});

// Keyframes de cámara
const kfListEl = document.getElementById('kf-list');
const kfDurEl = document.getElementById('kf-duration');
const btnPlayKf = document.getElementById('btn-play-kf');
const btnRec = document.getElementById('btn-rec');
const recLabel = document.getElementById('rec-label');
const recTimer = document.getElementById('rec-timer');

director.onStateChange(({ keyframes, isPlaying, isPaused, isRecording, autoMotion, motionDir }) => {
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

  // Sincronizar barra de transporte flotante
  const activeMove = isPlaying || autoMotion !== 'none';
  if (btnTrPause) {
    btnTrPause.textContent = (!activeMove || isPaused) ? '▶' : '⏸';
    btnTrPause.classList.toggle('paused', activeMove && isPaused);
  }
  if (trStatusEl) {
    if (isPlaying) trStatusEl.textContent = isPaused ? 'Tomas (Pausa)' : 'Reproduciendo';
    else if (autoMotion !== 'none') trStatusEl.textContent = `${MOTION_LABELS[autoMotion] || autoMotion}${isPaused ? ' (Pausa)' : ''}`;
    else trStatusEl.textContent = 'Fija';
  }
  if (transportBar) {
    transportBar.classList.toggle('hidden', isRecording);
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

document.getElementById('btn-snap').addEventListener('click', async () => {
  propManager.setSelectionVisible(false);
  paperPost.render(scene, camera);
  director.captureSnapshotPNG();
  const snapData = await director.captureSnapshotBlob();
  propManager.setSelectionVisible(!director.isRecording);
  showToast('Captura PNG guardada');
  if (driveSync.isConnected() && chkDriveAutosave?.checked && snapData?.blob) {
    try {
      await driveSync.uploadBlob('videos', snapData.filename, snapData.blob, 'image/png');
      showToast('Captura PNG subida a Drive (GhibliStudio/videos)');
    } catch (err) {
      console.error(err);
      showToast('Error al subir captura a Drive');
    }
  }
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
const objAnimBox = document.getElementById('obj-anim-box');
const selObjAnim = document.getElementById('sel-obj-anim');
const objPathStatus = document.getElementById('obj-path-status');
const slPathDur = document.getElementById('sl-path-dur');
const valPathDur = document.getElementById('val-path-dur');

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

    // Selector de animaciones (personajes procedurales o .glb de Mixamo/VRoid)
    const clips = selected.animClips || [];
    if (objAnimBox && selObjAnim) {
      if (clips.length > 0) {
        objAnimBox.classList.remove('hidden');
        selObjAnim.innerHTML = clips
          .map((c) => `<option value="${c}" ${c === selected.activeClip ? 'selected' : ''}>${c}</option>`)
          .join('');
      } else {
        objAnimBox.classList.add('hidden');
      }
    }

    // Estado del recorrido Punto A -> Punto B
    const wp = selected.walkPath;
    if (objPathStatus) {
      if (wp?.start && wp?.end) {
        objPathStatus.textContent = 'Activo A→B';
        objPathStatus.classList.add('connected');
      } else if (wp?.start) {
        objPathStatus.textContent = 'Falta B';
        objPathStatus.classList.remove('connected');
      } else {
        objPathStatus.textContent = 'Fijo';
        objPathStatus.classList.remove('connected');
      }
    }
    if (slPathDur && valPathDur && wp?.duration) {
      slPathDur.value = String(wp.duration);
      valPathDur.textContent = `${Number(wp.duration).toFixed(1)}s`;
    }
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

selObjAnim?.addEventListener('change', (e) => {
  propManager.setSelectedAnimation(e.target.value);
});
document.getElementById('btn-path-a')?.addEventListener('click', () => {
  propManager.setSelectedPathStart();
  showToast('Punto A fijado (ahora mueve el personaje y pulsa Punto B)');
});
document.getElementById('btn-path-b')?.addEventListener('click', () => {
  propManager.setSelectedPathEnd();
  showToast('Recorrido A → B activado 🚶');
});
document.getElementById('btn-path-clear')?.addEventListener('click', () => {
  propManager.clearSelectedPath();
  showToast('Recorrido quitado');
});
slPathDur?.addEventListener('input', (e) => {
  const sec = Number(e.target.value);
  if (valPathDur) valPathDur.textContent = `${sec.toFixed(1)}s`;
  propManager.setSelectedPathDuration(sec);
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

// =========================================================================
// 7.5 DIRECTOR IA (GUION → ESCENA), MEMORIA DE APRENDIZAJE Y GOOGLE DRIVE
// =========================================================================
const driveSync = new GoogleDriveSync();
const chkDriveAutosave = document.getElementById('chk-drive-autosave');
const aiGenreEl = document.getElementById('ai-genre');
const aiDurationEl = document.getElementById('ai-duration');
const aiIdeaEl = document.getElementById('ai-idea');
const btnAiScript = document.getElementById('btn-ai-script');
const aiScriptEl = document.getElementById('ai-script');
const btnAiGenerate = document.getElementById('btn-ai-generate');
const aiShotsBox = document.getElementById('ai-shots-box');
const aiShotsCountEl = document.getElementById('ai-shots-count');
const aiShotsListEl = document.getElementById('ai-shots-list');
const aiShotNarrationEl = document.getElementById('ai-shot-narration');
const aiMissingBox = document.getElementById('ai-missing-box');
const aiMissingList = document.getElementById('ai-missing-list');
const aiLearnNoteEl = document.getElementById('ai-learn-note');
const btnAiLearn = document.getElementById('btn-ai-learn');
const btnAiClearMem = document.getElementById('btn-ai-clear-mem');
const aiMemCountEl = document.getElementById('ai-mem-count');
const aiMemSummaryEl = document.getElementById('ai-mem-summary');
const wishlistCountEl = document.getElementById('wishlist-count');
const wishlistListEl = document.getElementById('wishlist-list');
const btnClearWishlist = document.getElementById('btn-clear-wishlist');

const inpDriveClientId = document.getElementById('inp-drive-client-id');
const btnDriveConnect = document.getElementById('btn-drive-connect');
const btnDriveRefresh = document.getElementById('btn-drive-refresh');
const driveStatusEl = document.getElementById('drive-status');
const driveLibraryEl = document.getElementById('drive-library');
const driveAssetsListEl = document.getElementById('drive-assets-list');
const driveScenesListEl = document.getElementById('drive-scenes-list');

let directorMemory = loadDirectorMemory();
let assetWishlist = loadAssetWishlist();
let activeStoryboard = null;
let activeShotIndex = 0;
let lastAISnapshot = null;
let cachedDriveAssetNames = [];

function getActiveGenre() {
  return aiGenreEl?.value || 'ciencia_datos';
}

if (inpDriveClientId && driveSync.clientId) {
  inpDriveClientId.value = driveSync.clientId;
  if (import.meta?.env?.VITE_GOOGLE_CLIENT_ID) {
    inpDriveClientId.classList.add('hidden');
  }
}

function getCurrentSceneSnapshot() {
  return serializeSceneState({
    title: activeStoryboard?.title || 'Escena Ghibli',
    script: aiScriptEl?.value?.trim() || '',
    location: activeLocation,
    presetIndex,
    weather: currentWeather,
    fog: currentFog,
    wind: currentWind,
    isSnowy,
    paperEnabled: btnStPaper.classList.contains('active'),
    aspect: currentAspect,
    focalX: currentFocalX,
    camera,
    controls,
    propManager,
    director,
  });
}

async function applyRecipeToStudio(recipe) {
  await applySceneRecipe(recipe, {
    loadLocation: async (loc) => {
      const selLoc = document.getElementById('sel-location');
      if (selLoc) selLoc.value = loc;
      if (loc !== activeLocation) {
        await loadLocation(loc);
      }
    },
    setLighting,
    setAtmosphere: ({ weather, fog, wind, isSnowy: snowy }) => {
      currentWeather = weather;
      currentFog = fog;
      currentWind = wind;
      isSnowy = Boolean(snowy);
      if (isSnowy) currentWetness = 0;
      updateWeatherUI();
    },
    setPaperFilter: (enabled) => {
      const isOn = btnStPaper.classList.contains('active');
      if (isOn !== enabled) {
        btnStPaper.classList.toggle('active', paperPost.toggle());
      }
    },
    setAspect: (aspect) => {
      currentAspect = aspect;
      document.querySelectorAll('.opt-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.aspect === aspect);
      });
      updateAspectOverlay();
    },
    setFocalX: (fx) => setCurrentFocalX(fx),
    camera,
    controls,
    propManager,
    director,
    getActiveHeight: () => activeGetHeight,
  });

  slFov.value = String(Math.round(camera.fov));
  valFov.textContent = `${Math.round(camera.fov)}°`;
  slMotionSpeed.value = String(director.motionSpeed);
  valMotionSpeed.textContent = `${director.motionSpeed.toFixed(1)}×`;
  slHandheld.value = String(director.handheldAmount);
  valHandheld.textContent = `${Math.round(director.handheldAmount * 100)}%`;
}

// =========================================================================
// REPRODUCTOR SECUENCIAL MULTI-TOMA Y TIMELINE HORIZONTAL (FASE 2)
// =========================================================================
const timelineDock = document.getElementById('timeline-dock');
const tlStripEl = document.getElementById('tl-strip');
const tlTimeEl = document.getElementById('tl-time');
const btnTlPlay = document.getElementById('btn-tl-play');
const btnTlStop = document.getElementById('btn-tl-stop');
const btnTlPrev = document.getElementById('btn-tl-prev');
const btnTlNext = document.getElementById('btn-tl-next');
const selTlTrans = document.getElementById('sel-tl-trans');
const btnTlSaveShot = document.getElementById('btn-tl-save-shot');
const btnAiPlayShort = document.getElementById('btn-ai-play-short');
const liveCaptionEl = document.getElementById('live-caption');

const storyboardPlayer = new StoryboardPlayer({
  onLoadShot: async (shot, idx) => {
    activeShotIndex = idx;
    await applyRecipeToStudio(shot);
    lastAISnapshot = getCurrentSceneSnapshot();
    if (selTlTrans) selTlTrans.value = shot.transition || 'cut';
    renderStoryboardShotsUI();
  },
  getCanvas: () => renderer.domElement,
  overlayEl: document.getElementById('transition-overlay'),
  dissolveImgEl: document.getElementById('dissolve-overlay'),
});

let tlCardProgEls = [];

function renderTimelineDockUI() {
  const shots = activeStoryboard?.shots || [];
  const has = shots.length > 0;
  if (timelineDock) timelineDock.classList.toggle('hidden', !has || director.isRecording);
  if (transportBar) transportBar.classList.toggle('hidden', has || director.isRecording);
  if (!has) {
    if (liveCaptionEl) liveCaptionEl.classList.add('hidden');
    return;
  }

  if (tlStripEl) {
    tlStripEl.innerHTML = '';
    tlCardProgEls = [];
    shots.forEach((s, i) => {
      const card = document.createElement('div');
      card.className = 'tl-card' + (i === activeShotIndex ? ' active' : '');
      const trTag = s.transition === 'fade_black' ? 'fade' : s.transition === 'dissolve' ? 'diss' : 'cut';
      card.innerHTML = `
        <div class="tl-card-top"><span>Toma #${i + 1}</span><span>${Number(s.durationSec || 5).toFixed(0)}s · ${trTag}</span></div>
        <div class="tl-card-txt">${(s.narration || s.location || '').replace(/</g, '&lt;')}</div>
        <div class="tl-card-prog"></div>
      `;
      card.addEventListener('click', () => storyboardPlayer.goToShot(i, { transition: 'cut', keepPlaying: false }));
      tlStripEl.appendChild(card);
      tlCardProgEls.push(card.querySelector('.tl-card-prog'));
    });
  }
}

storyboardPlayer.onStateChange(({ shots, currentIndex, currentShot, isPlaying, shotElapsed, shotDuration, totalElapsed, totalDuration }) => {
  if (btnTlPlay) btnTlPlay.textContent = isPlaying ? '⏸ Pausa' : '▶ Play Corto';
  if (btnAiPlayShort) btnAiPlayShort.textContent = isPlaying ? '⏸ Pausar corto' : '▶ Ver corto completo';
  if (tlTimeEl) tlTimeEl.textContent = `${totalElapsed.toFixed(1)}s / ${totalDuration.toFixed(1)}s`;

  if (liveCaptionEl) {
    const txt = currentShot?.narration || '';
    liveCaptionEl.textContent = txt;
    liveCaptionEl.classList.toggle('hidden', !txt || shots.length === 0);
  }

  // Sincronizar pausa de cámara con pausa del reproductor
  if (shots.length > 0) {
    director.isPaused = !isPlaying && director.autoMotion !== 'none' ? director.isPaused : false;
  }

  // Actualizar barras de progreso en las tarjetas del Timeline
  tlCardProgEls.forEach((el, i) => {
    if (!el) return;
    if (i < currentIndex) el.style.width = '100%';
    else if (i > currentIndex) el.style.width = '0%';
    else el.style.width = `${Math.min(100, (shotElapsed / Math.max(0.1, shotDuration)) * 100).toFixed(1)}%`;
  });
});

btnTlPlay?.addEventListener('click', () => storyboardPlayer.togglePlay());
btnTlStop?.addEventListener('click', () => {
  storyboardPlayer.stop();
  propManager.resetPathsToStart(activeGetHeight);
});
btnTlPrev?.addEventListener('click', () => storyboardPlayer.prevShot());
btnTlNext?.addEventListener('click', () => storyboardPlayer.nextShot());
btnAiPlayShort?.addEventListener('click', async () => {
  if (!storyboardPlayer.hasShots()) return;
  if (window.innerWidth <= 900) {
    drawer.classList.remove('open');
    toggleDrawerBtn.classList.remove('active');
  }
  await storyboardPlayer.togglePlay();
});
selTlTrans?.addEventListener('change', (e) => {
  if (activeStoryboard?.shots?.[activeShotIndex]) {
    activeStoryboard.shots[activeShotIndex].transition = e.target.value;
    renderStoryboardShotsUI();
  }
});
btnTlSaveShot?.addEventListener('click', () => {
  if (!activeStoryboard?.shots?.[activeShotIndex]) return;
  const snap = getCurrentSceneSnapshot();
  activeStoryboard.shots[activeShotIndex] = {
    ...activeStoryboard.shots[activeShotIndex],
    location: snap.location,
    atmosphere: snap.atmosphere,
    camera: snap.camera,
    props: snap.props,
  };
  showToast(`Toma #${activeShotIndex + 1} actualizada 💾`);
});

// =========================================================================
// 6B. EXPORTACIÓN SECUENCIAL 9:16 (P0.1 — VideoExporter + Métricas reales)
// =========================================================================
const selExportPreset = document.getElementById('sel-export-preset');
const btnExport916 = document.getElementById('btn-export-916');
const exportStatusBar = document.getElementById('export-status-bar');

let prevAspectBeforeExport = 'free';
let wasDrawerOpenBeforeExport = false;

const videoExporter = new VideoExporter({
  renderer,
  storyboardPlayer,
  onBeforeStart: () => {
    prevAspectBeforeExport = currentAspect;
    wasDrawerOpenBeforeExport = drawer.classList.contains('open');
    // Forzar encuadre 9:16 y cerrar drawer para despejar pantalla durante exportación
    currentAspect = '9:16';
    document.querySelectorAll('.opt-pill').forEach((b) => b.classList.toggle('active', b.dataset.aspect === '9:16'));
    updateAspectOverlay();
    drawer.classList.remove('open');
    toggleDrawerBtn.classList.remove('active');
    propManager.selectItem(null);
    propManager.resetPathsToStart(activeGetHeight);
  },
  onAfterStop: () => {
    currentAspect = prevAspectBeforeExport;
    document.querySelectorAll('.opt-pill').forEach((b) => b.classList.toggle('active', b.dataset.aspect === currentAspect));
    updateAspectOverlay();
    if (wasDrawerOpenBeforeExport && window.innerWidth > 900) {
      drawer.classList.add('open');
      toggleDrawerBtn.classList.add('active');
    }
  },
});

const btnTlValidate = document.getElementById('btn-tl-validate');
const cineValBar = document.getElementById('cine-val-bar');

function renderCinematographyValidation({ showIfAllOk = true } = {}) {
  if (!cineValBar || !activeStoryboard?.shots?.length) return null;
  const report = validateStoryboardCinematography(activeStoryboard);
  if (!showIfAllOk && report.issueCount === 0) {
    cineValBar.classList.add('hidden');
    return report;
  }
  cineValBar.classList.remove('hidden');
  cineValBar.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'cine-val-head';
  head.innerHTML = `<span>🎬 Validación 9:16: ${report.okCount}/${report.total} tomas OK${report.issueCount ? ` · ${report.issueCount} por ajustar` : ''}</span>`;

  const actions = document.createElement('div');
  actions.style.display = 'flex';
  actions.style.gap = '4px';

  if (report.fixableCount > 0) {
    const fixBtn = document.createElement('button');
    fixBtn.type = 'button';
    fixBtn.className = 'mini-btn';
    fixBtn.textContent = `✨ Auto-corregir (${report.fixableCount})`;
    fixBtn.addEventListener('click', async () => {
      const fixed = applySafeCinematographyFixes(activeStoryboard);
      if (fixed > 0) {
        await storyboardPlayer.goToShot(activeShotIndex, { transition: 'cut', keepPlaying: false });
        showToast(`Auto-corregidos ${fixed} ajustes técnicos seguros`);
      }
      renderCinematographyValidation({ showIfAllOk: true });
    });
    actions.appendChild(fixBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mini-btn';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => cineValBar.classList.add('hidden'));
  actions.appendChild(closeBtn);
  head.appendChild(actions);
  cineValBar.appendChild(head);

  for (const s of report.shots) {
    const row = document.createElement('div');
    row.className = `cine-val-item ${s.status === 'OK' ? 'ok' : 'fix'}`;
    row.textContent = s.status === 'OK'
      ? `✓ Toma #${s.shotNumber}: OK`
      : `⚠ Toma #${s.shotNumber} (Ajustar): ${s.issues.join(' · ')}`;
    cineValBar.appendChild(row);
  }
  return report;
}

btnTlValidate?.addEventListener('click', () => {
  if (!storyboardPlayer.hasShots()) {
    showToast('Crea o carga un Storyboard primero');
    return;
  }
  renderCinematographyValidation({ showIfAllOk: true });
});

videoExporter.onStateChange(({ isExporting }) => {
  if (btnExport916) {
    btnExport916.classList.toggle('exporting', isExporting);
    btnExport916.textContent = isExporting ? '⏹ Cancelar MP4' : '🎬 Exportar MP4';
  }
  if (selExportPreset) selExportPreset.disabled = isExporting;
  if (btnTlValidate) btnTlValidate.disabled = isExporting;
  if (btnTlPlay) btnTlPlay.disabled = isExporting;
  if (btnTlStop) btnTlStop.disabled = isExporting;
  if (btnTlPrev) btnTlPrev.disabled = isExporting;
  if (btnTlNext) btnTlNext.disabled = isExporting;
});

videoExporter.onProgress(({ percent, currentShot, totalShots, liveFps, elapsedSec, codec }) => {
  if (!exportStatusBar) return;
  exportStatusBar.classList.remove('hidden');
  exportStatusBar.classList.add('running');
  exportStatusBar.textContent = `🔴 ${codec || 'MP4'} · Toma ${currentShot}/${totalShots} · ${percent.toFixed(0)}% · ${liveFps} fps · ${elapsedSec}s`;
});

videoExporter.onComplete(async ({ blob, filename, metrics }) => {
  const summary = `✅ ${metrics.resolution} (${metrics.codec}) · ${metrics.avgFps} fps (mín ${metrics.minFps}) · ${metrics.elapsedSec}s · ${metrics.sizeMB} MB (${metrics.realMbps} Mbps)`;
  if (exportStatusBar) {
    exportStatusBar.classList.remove('hidden', 'running');
    exportStatusBar.textContent = summary;
  }
  console.info('[VideoExporter 9:16]', metrics);
  showToast(`MP4 listo: ${metrics.avgFps} fps · ${metrics.sizeMB} MB · ${metrics.codec}`);

  if (driveSync.isConnected() && chkDriveAutosave?.checked && blob) {
    try {
      showToast('Subiendo corto 9:16 a Google Drive…');
      await driveSync.uploadBlob('videos', filename, blob, blob.type || 'video/mp4');
      showToast(`Guardado en Drive: GhibliStudio/videos/${filename}`);
    } catch (err) {
      console.error(err);
      showToast('Video descargado en PC, pero falló la subida a Drive');
    }
  }
});

btnExport916?.addEventListener('click', async () => {
  if (videoExporter.isExporting) {
    videoExporter.cancel();
    if (exportStatusBar) {
      exportStatusBar.classList.remove('running');
      exportStatusBar.textContent = '⏹ Exportación 9:16 cancelada.';
    }
    showToast('Exportación 9:16 cancelada');
    return;
  }
  if (!storyboardPlayer.hasShots()) {
    showToast('Crea o carga un Storyboard primero');
    return;
  }
  // Ejecutar checklist cinematográfico pre-exportación (auto-corrige solo parámetros técnicos seguros si existen)
  const preReport = renderCinematographyValidation({ showIfAllOk: false });
  if (preReport && preReport.fixableCount > 0) {
    const fixed = applySafeCinematographyFixes(activeStoryboard);
    if (fixed > 0) {
      showToast(`Ajustados ${fixed} límites anti-clipping/focalX antes de exportar`);
      renderCinematographyValidation({ showIfAllOk: false });
    }
  }
  try {
    const presetId = selExportPreset?.value || 'hd720';
    const title = activeStoryboard?.title || 'corto-916';
    await videoExporter.exportStoryboard({ presetId, title });
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'Error al exportar 9:16');
  }
});

async function loadStoryboardShot(idx) {
  await storyboardPlayer.goToShot(idx, { transition: 'cut', keepPlaying: false });
}

function renderStoryboardShotsUI() {
  renderTimelineDockUI();
  if (!aiShotsBox || !aiShotsListEl) return;
  const shots = activeStoryboard?.shots || [];
  if (shots.length === 0) {
    aiShotsBox.classList.add('hidden');
    return;
  }
  aiShotsBox.classList.remove('hidden');
  if (aiShotsCountEl) aiShotsCountEl.textContent = String(shots.length);
  aiShotsListEl.innerHTML = '';
  shots.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'kf-item' + (i === activeShotIndex ? ' active' : '');
    const trTag = s.transition === 'fade_black' ? 'fade' : s.transition === 'dissolve' ? 'dissolve' : 'cut';
    row.innerHTML = `<span>#${i + 1} · ${s.durationSec || 5}s (${trTag})</span><span style="opacity:.7;font-size:10px;">${s.location || ''}</span>`;
    row.addEventListener('click', () => loadStoryboardShot(i));
    aiShotsListEl.appendChild(row);
  });
  const cur = shots[activeShotIndex];
  if (aiShotNarrationEl) {
    aiShotNarrationEl.textContent = cur?.narration ? `🎙 "${cur.narration}"` : '';
  }
}

function renderMissingAssets(missing) {
  if (!aiMissingBox || !aiMissingList) return;
  if (!Array.isArray(missing) || missing.length === 0) {
    aiMissingBox.classList.add('hidden');
    aiMissingList.innerHTML = '';
    return;
  }
  aiMissingBox.classList.remove('hidden');
  aiMissingList.innerHTML = missing
    .map((m) => `<li><strong>${m.name}</strong>${m.shotIndex ? ` (Toma #${m.shotIndex})` : ''}${m.suggestion ? ` — ${m.suggestion}` : ''}</li>`)
    .join('');
}

function renderWishlistUI() {
  if (!wishlistListEl) return;
  if (wishlistCountEl) wishlistCountEl.textContent = String(assetWishlist.length);
  wishlistListEl.innerHTML = '';
  if (assetWishlist.length === 0) {
    wishlistListEl.innerHTML = '<div class="empty-note">Cuando un guion pida un modelo difícil, quedará anotado aquí y en Drive (wishlist-assets.json).</div>';
    return;
  }
  for (const w of assetWishlist) {
    const row = document.createElement('div');
    row.className = 'kf-item';
    row.innerHTML = `<span title="${w.suggestion || ''}">📦 ${w.name} <em style="opacity:.65;font-size:10px;">(${w.genre || 'general'})</em></span>`;
    const del = document.createElement('button');
    del.className = 'kf-del';
    del.textContent = '×';
    del.title = 'Marcar como resuelto / quitar';
    del.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      assetWishlist = saveAssetWishlist(assetWishlist.filter((x) => x.id !== w.id));
      renderWishlistUI();
      if (driveSync.isConnected()) {
        try { await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', assetWishlist, { overwrite: true }); } catch { /* ignore */ }
      }
    });
    row.appendChild(del);
    wishlistListEl.appendChild(row);
  }
}
renderWishlistUI();

btnClearWishlist?.addEventListener('click', async () => {
  assetWishlist = saveAssetWishlist([]);
  renderWishlistUI();
  showToast('Registro de activos complejos limpiado');
  if (driveSync.isConnected()) {
    try { await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', assetWishlist, { overwrite: true }); } catch { /* ignore */ }
  }
});

function renderDirectorMemoryUI() {
  const bucket = getGenreMemory(directorMemory, getActiveGenre());
  const count = (bucket.corrections?.length || 0) + (bucket.preferences?.length || 0);
  if (aiMemCountEl) aiMemCountEl.textContent = `${count} ${count === 1 ? 'lección' : 'lecciones'}`;
  if (!aiMemSummaryEl) return;
  if (count === 0) {
    aiMemSummaryEl.textContent = 'Edita la toma generada y pulsa "Aprender cambios" para entrenar tu estilo en este género.';
  } else {
    const last = bucket.corrections?.[bucket.corrections.length - 1];
    const lastText = last?.changes?.slice(0, 2).join(' · ') || bucket.preferences?.slice(-1)[0] || '';
    aiMemSummaryEl.textContent = `Último aprendizaje: ${lastText}`;
  }
}
renderDirectorMemoryUI();
aiGenreEl?.addEventListener('change', () => renderDirectorMemoryUI());

// PASO 1: Idea + Género -> Guion narrativo editable
btnAiScript?.addEventListener('click', async () => {
  const idea = aiIdeaEl?.value?.trim() || '';
  if (!idea) {
    showToast('Escribe una idea primero');
    return;
  }
  const genre = getActiveGenre();
  const durationSec = Number(aiDurationEl?.value) || 45;
  btnAiScript.disabled = true;
  btnAiScript.textContent = '⏳ Redactando guion…';
  setAiLoader(true, 'Gemini redactando guion…');
  try {
    let result = null;
    let apiErr = '';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 28000);
      let res;
      try {
        res = await fetch('/api/generate-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({ idea, genre, durationSec }),
        });
      } finally {
        clearTimeout(timer);
      }
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload.scriptText) {
        result = payload;
      } else {
        apiErr = payload?.error || `HTTP ${res.status}`;
        console.warn('generate-script API:', apiErr);
      }
    } catch (err) {
      apiErr = err?.name === 'AbortError'
        ? 'Tiempo agotado (>28s) esperando a Gemini'
        : (err?.message || 'Sin conexión a /api/generate-script');
    }

    if (!result || !result.scriptText) {
      showToast(`Error Gemini: ${apiErr.slice(0, 75)}`);
    } else {
      showToast(`Guion creado con ${result.model || 'Gemini'} ✨`);
      if (aiScriptEl) aiScriptEl.value = result.scriptText;
      if (Array.isArray(result.blocks)) {
        scriptStudio.setBlocksFromExternal(result.blocks, result.title || idea.slice(0, 60));
      }
    }
  } finally {
    setAiLoader(false);
    btnAiScript.disabled = false;
    btnAiScript.textContent = '📝 1. Redactar guion narrativo';
  }
});

// =========================================================================
// SALA DE GUION PRO (MÓDULO INDEPENDIENTE ScriptStudio.js)
// =========================================================================
const scriptStudio = new ScriptStudio({
  driveSync,
  showToast,
  onBusyChange: (busy, label) => setAiLoader(busy, label),
  onSendTo3D: ({ title, genre, scriptText }) => {
    if (aiGenreEl && genre) aiGenreEl.value = genre;
    if (aiIdeaEl && title) aiIdeaEl.value = title;
    if (aiScriptEl && scriptText) aiScriptEl.value = scriptText;
    renderDirectorMemoryUI();
    btnAiGenerate?.click();
  },
});

document.getElementById('btn-open-script')?.addEventListener('click', () => {
  scriptStudio.open({
    genre: aiGenreEl?.value,
    durationSec: aiDurationEl?.value,
    idea: aiIdeaEl?.value,
  });
});

// PASO 2: Guion aprobado -> Storyboard Multi-Toma 9:16
btnAiGenerate?.addEventListener('click', async () => {
  const script = aiScriptEl.value.trim();
  if (!script) {
    showToast('Redacta o pega un guion primero');
    return;
  }
  const genre = getActiveGenre();
  const title = (aiIdeaEl?.value?.trim() || script.slice(0, 50)).slice(0, 60);
  btnAiGenerate.disabled = true;
  btnAiGenerate.textContent = '⏳ Dirigiendo storyboard…';
  setAiLoader(true, 'Gemini dirigiendo tomas 9:16…');
  try {
    let storyboard = null;
    let apiErr = '';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 32000);
      let res;
      try {
        res = await fetch('/api/direct-storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            title,
            genre,
            script,
            catalog: STUDIO_ASSET_CATALOG,
            driveAssets: cachedDriveAssetNames,
            memoryContext: buildMemoryPromptContext(directorMemory, genre),
          }),
        });
      } finally {
        clearTimeout(timer);
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.storyboard) {
        storyboard = data.storyboard;
      } else {
        apiErr = data?.error || `HTTP ${res.status}`;
        console.warn('direct-storyboard API:', apiErr);
      }
    } catch (err) {
      apiErr = err?.name === 'AbortError'
        ? 'Tiempo agotado (>32s) esperando a Gemini'
        : (err?.message || 'Sin conexión a /api/direct-storyboard');
    }

    if (!storyboard || !Array.isArray(storyboard.shots) || storyboard.shots.length === 0) {
      storyboard = generateLocalStoryboardFromScript(script, genre, directorMemory);
      showToast(apiErr ? `Storyboard local (${apiErr.slice(0, 50)})` : `Storyboard creado (${storyboard.shots.length} tomas, modo local)`);
    } else {
      showToast(`Storyboard Gemini listo (${storyboard.shots.length} tomas 9:16) ✨`);
    }

    activeStoryboard = storyboard;
    activeShotIndex = 0;
    await storyboardPlayer.setStoryboard(storyboard, { autoStartShot: 0 });
    renderCinematographyValidation({ showIfAllOk: false });
    renderMissingAssets(storyboard.missingAssets);

    // Registrar activos faltantes automáticamente en wishlist (local + Drive)
    if (Array.isArray(storyboard.missingAssets) && storyboard.missingAssets.length > 0) {
      assetWishlist = addWishlistAssets(assetWishlist, storyboard.missingAssets, {
        genre,
        projectTitle: storyboard.title,
      });
      renderWishlistUI();
      if (driveSync.isConnected()) {
        try {
          await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', assetWishlist, { overwrite: true });
        } catch { /* ignore */ }
      }
    }
  } catch (err) {
    console.error(err);
    showToast('No se pudo generar el storyboard');
  } finally {
    setAiLoader(false);
    btnAiGenerate.disabled = false;
    btnAiGenerate.textContent = '🎬 2. Crear Storyboard (9:16)';
  }
});

// PASO 3: Aprender de tus ediciones para el género activo
btnAiLearn?.addEventListener('click', async () => {
  const userSnap = getCurrentSceneSnapshot();
  const note = aiLearnNoteEl?.value?.trim() || '';
  const genre = getActiveGenre();
  if (!lastAISnapshot && !note) {
    showToast('Genera una toma o escribe una nota de preferencia primero');
    return;
  }
  const baseSnap = lastAISnapshot || userSnap;
  const { memory, changes } = recordDirectorCorrection(directorMemory, baseSnap, userSnap, note, genre);
  directorMemory = memory;
  if (changes.length === 0) {
    showToast('No se detectaron cambios respecto a la propuesta IA');
    return;
  }
  if (aiLearnNoteEl) aiLearnNoteEl.value = '';
  lastAISnapshot = userSnap;
  // Actualizar también la toma activa dentro del storyboard si existe
  if (activeStoryboard?.shots?.[activeShotIndex]) {
    activeStoryboard.shots[activeShotIndex] = {
      ...activeStoryboard.shots[activeShotIndex],
      location: userSnap.location,
      atmosphere: userSnap.atmosphere,
      camera: userSnap.camera,
      props: userSnap.props,
    };
  }
  renderDirectorMemoryUI();
  showToast(`Aprendido para este género (${changes.length} ajuste${changes.length > 1 ? 's' : ''}) 🧠`);

  if (driveSync.isConnected()) {
    try {
      await driveSync.saveJsonFile('scenes', 'director-memory.json', directorMemory, { overwrite: true });
    } catch (err) {
      console.warn('No se pudo sincronizar director-memory.json en Drive:', err);
    }
  }
});

btnAiClearMem?.addEventListener('click', async () => {
  const genre = getActiveGenre();
  if (directorMemory.byGenre && directorMemory.byGenre[genre]) {
    directorMemory.byGenre[genre] = {
      preferences: [],
      corrections: [],
      stats: {
        preferredSpeedSum: 0,
        preferredSpeedCount: 0,
        preferredFovSum: 0,
        preferredFovCount: 0,
        preferredHandheldSum: 0,
        preferredHandheldCount: 0,
      },
    };
  }
  directorMemory = saveDirectorMemory(directorMemory);
  renderDirectorMemoryUI();
  showToast('Memoria de este género reiniciada');
  if (driveSync.isConnected()) {
    try {
      await driveSync.saveJsonFile('scenes', 'director-memory.json', directorMemory, { overwrite: true });
    } catch { /* ignore */ }
  }
});

// Guardar / Cargar proyecto JSON (soporta Storyboard v2 multi-toma y escena v1)
document.getElementById('btn-save-scene')?.addEventListener('click', async () => {
  const snap = getCurrentSceneSnapshot();
  const payload = activeStoryboard
    ? { ...activeStoryboard, updatedAt: new Date().toISOString() }
    : snap;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const filename = `proyecto-ghibli-${stamp}.json`;

  if (driveSync.isConnected()) {
    try {
      await driveSync.saveJsonFile('scenes', filename, payload, { overwrite: true });
      showToast(`Proyecto guardado en Drive (${filename})`);
      refreshDriveLibrary();
      return;
    } catch (err) {
      console.error(err);
      showToast('Fallo en Drive, descargando copia local…');
    }
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Proyecto descargado (.json)');
});

async function openProjectData(data) {
  if (data && Array.isArray(data.shots) && data.shots.length > 0) {
    activeStoryboard = data;
    activeShotIndex = 0;
    if (data.genre && aiGenreEl) aiGenreEl.value = data.genre;
    if (data.script && aiScriptEl) aiScriptEl.value = data.script;
    renderDirectorMemoryUI();
    await storyboardPlayer.setStoryboard(data, { autoStartShot: 0 });
    renderMissingAssets(data.missingAssets || []);
  } else {
    activeStoryboard = null;
    await storyboardPlayer.setStoryboard(null);
    renderStoryboardShotsUI();
    await applyRecipeToStudio(data);
    if (data?.script && aiScriptEl) aiScriptEl.value = data.script;
  }
}

document.getElementById('inp-load-scene')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    await openProjectData(data);
    showToast(`Proyecto "${file.name}" cargado`);
  } catch (err) {
    console.error(err);
    showToast('Archivo de proyecto JSON inválido');
  }
  e.target.value = '';
});

// Auto-subida de videos .webm grabados a Google Drive
director.onRecordingComplete(async (blob, filename) => {
  if (!driveSync.isConnected() || !chkDriveAutosave?.checked) return;
  showToast('Subiendo video a Google Drive…');
  try {
    await driveSync.uploadBlob('videos', filename, blob, blob.type || 'video/webm');
    showToast('Video guardado en Drive (GhibliStudio/videos) ☁️');
  } catch (err) {
    console.error(err);
    showToast('No se pudo subir el video a Drive');
  }
});

// Interfaz y biblioteca bajo demanda de Google Drive
async function refreshDriveLibrary() {
  if (!driveSync.isConnected()) return;
  try {
    const [assets, scenes] = await Promise.all([
      driveSync.listFiles('assets'),
      driveSync.listFiles('scenes'),
    ]);

    const glbs = assets.filter((f) => /\.(glb|gltf)$/i.test(f.name));
    cachedDriveAssetNames = glbs.map((f) => f.name);
    driveAssetsListEl.innerHTML = '';
    if (glbs.length === 0) {
      driveAssetsListEl.innerHTML = '<div class="empty-note">Sube modelos .glb a GhibliStudio/assets-3d/ para cargarlos bajo demanda.</div>';
    } else {
      for (const f of glbs) {
        const row = document.createElement('div');
        row.className = 'kf-item';
        const mb = f.size ? ` (${(Number(f.size) / (1024 * 1024)).toFixed(1)} MB)` : '';
        row.innerHTML = `<span title="${f.name}">${f.name.replace(/\.(glb|gltf)$/i, '')}${mb}</span>`;
        const addBtn = document.createElement('button');
        addBtn.className = 'mini-btn';
        addBtn.textContent = '+ Colocar';
        addBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          showToast(`Descargando ${f.name} desde Drive…`);
          try {
            const blob = await driveSync.downloadBlob(f.id);
            const t = controls.target;
            const pos = new THREE.Vector3(t.x, activeGetHeight(t.x, t.z), t.z);
            await propManager.importGLBBlob(blob, f.name, pos, { driveFileId: f.id });
            showToast(`${f.name} estilizado en escena`);
          } catch (err) {
            console.error(err);
            showToast('Error al cargar modelo desde Drive');
          }
        });
        row.appendChild(addBtn);
        driveAssetsListEl.appendChild(row);
      }
    }

    const sceneFiles = scenes.filter(
      (f) => /\.json$/i.test(f.name) && f.name !== 'director-memory.json' && f.name !== 'wishlist-assets.json'
    );
    driveScenesListEl.innerHTML = '';
    if (sceneFiles.length === 0) {
      driveScenesListEl.innerHTML = '<div class="empty-note">Sin escenas guardadas en Drive todavía.</div>';
    } else {
      for (const f of sceneFiles) {
        const row = document.createElement('div');
        row.className = 'kf-item';
        row.innerHTML = `<span>${f.name.replace(/\.json$/i, '')}</span>`;
        row.addEventListener('click', async () => {
          showToast(`Cargando ${f.name}…`);
          try {
            const blob = await driveSync.downloadBlob(f.id);
            const data = JSON.parse(await blob.text());
            await openProjectData(data);
            showToast('Proyecto cargado desde Drive');
          } catch (err) {
            console.error(err);
            showToast('No se pudo abrir el proyecto de Drive');
          }
        });
        driveScenesListEl.appendChild(row);
      }
    }
  } catch (err) {
    console.error(err);
    showToast('Error al listar archivos de Drive');
  }
}

driveSync.onStatusChange((connected) => {
  if (driveStatusEl) {
    driveStatusEl.textContent = connected ? 'Conectado' : 'Desconectado';
    driveStatusEl.classList.toggle('connected', connected);
  }
  if (btnDriveConnect) btnDriveConnect.textContent = connected ? 'Desconectar Drive' : '☁️ Conectar Drive';
  if (btnDriveRefresh) btnDriveRefresh.classList.toggle('hidden', !connected);
  if (driveLibraryEl) driveLibraryEl.classList.toggle('hidden', !connected);
});

btnDriveConnect?.addEventListener('click', async () => {
  if (driveSync.isConnected()) {
    driveSync.disconnect();
    showToast('Google Drive desconectado');
    return;
  }
  try {
    const cid = inpDriveClientId?.value?.trim() || '';
    await driveSync.connect(cid);
    showToast('Google Drive conectado (GhibliStudio/) ☁️');

    // Sincronizar memoria por género y wishlist de activos complejos
    try {
      const remoteMem = await driveSync.loadJsonFileByName('scenes', 'director-memory.json');
      if (remoteMem && remoteMem.version === 2) {
        directorMemory = saveDirectorMemory(remoteMem);
        renderDirectorMemoryUI();
      } else {
        await driveSync.saveJsonFile('scenes', 'director-memory.json', directorMemory, { overwrite: true });
      }
    } catch { /* ignore */ }

    try {
      const remoteWish = await driveSync.loadJsonFileByName('scenes', 'wishlist-assets.json');
      if (Array.isArray(remoteWish) && remoteWish.length >= assetWishlist.length) {
        assetWishlist = saveAssetWishlist(remoteWish);
        renderWishlistUI();
      } else if (assetWishlist.length > 0) {
        await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', assetWishlist, { overwrite: true });
      }
    } catch { /* ignore */ }

    await refreshDriveLibrary();
    await scriptStudio.syncBibleFromDrive();
    await scriptStudio.refreshDriveScripts();
  } catch (err) {
    console.error(err);
    showToast(err?.message || 'No se pudo conectar Google Drive');
  }
});

btnDriveRefresh?.addEventListener('click', () => refreshDriveLibrary());

document.getElementById('inp-drive-upload-glb')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file || !driveSync.isConnected()) return;
  showToast(`Subiendo ${file.name} a Drive…`);
  try {
    await driveSync.uploadBlob('assets', file.name, file, 'model/gltf-binary', { overwrite: true });
    showToast(`${file.name} guardado en GhibliStudio/assets-3d/`);
    await refreshDriveLibrary();
  } catch (err) {
    console.error(err);
    showToast('Error al subir .glb a Drive');
  }
  e.target.value = '';
});

// Atajos de teclado (WASD para mover cámara libremente + Espacio/L/N/P/V)
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  keys.add(e.code);
  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    if (storyboardPlayer.hasShots()) storyboardPlayer.togglePlay();
    else btnTrPause?.click();
  }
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

// =========================================================================
// 7B. MODO SKETCH3D — ETAPA 1 (AISLADO Y ADITIVO: NO AFECTA GRABAR/EXPORTAR)
// =========================================================================
let studioMode = 'record'; // 'record' | 'sketch3d'
let liteModeManager = null;
let penTestPanel = null;
let stagePenInput = null;

try {
  const sketchDrawer = document.getElementById('sketch3d-drawer');
  const chkLiteMode = document.getElementById('chk-lite-mode');
  const liteModeInfo = document.getElementById('lite-mode-info');
  const penTestMount = document.getElementById('pen-test-panel-mount');
  const sketchGestureBadge = document.getElementById('sketch-gesture-badge');
  const modeButtons = document.querySelectorAll('[data-studio-mode]');

  liteModeManager = new LiteModeManager({
    renderer,
    sunLight,
    rainSystem,
    lowMistSystem,
    lightningSystem,
    onResize: () => {
      renderer.setSize(window.innerWidth, window.innerHeight);
      paperPost.resize();
    },
  });

  const updateLiteInfo = ({ enabled, autoDetected, renderScale, paintSize, gpu }) => {
    if (chkLiteMode) chkLiteMode.checked = enabled;
    if (!liteModeInfo) return;
    const tag = autoDetected ? ' · Auto Surface/iGPU' : '';
    const gpuShort = gpu ? ` · ${gpu.slice(0, 26)}` : '';
    liteModeInfo.textContent = enabled
      ? `Escala ${renderScale.toFixed(2)}× · Sombras OFF · Clima OFF · Pintura ${paintSize}px${tag}`
      : `Escala ${renderScale.toFixed(2)}× · Sombras ON · Pintura ${paintSize}px${gpuShort}`;
  };

  liteModeManager.onChange(updateLiteInfo);
  updateLiteInfo({
    enabled: false,
    autoDetected: liteModeManager.autoDetected,
    renderScale: renderer.getPixelRatio(),
    paintSize: liteModeManager.getPaintCanvasSize(),
    gpu: liteModeManager.gpuRendererString,
  });

  chkLiteMode?.addEventListener('change', (e) => {
    liteModeManager.setEnabled(e.target.checked);
    showToast(e.target.checked ? 'Modo liviano ON (Surface / 60fps)' : 'Modo liviano OFF (calidad completa)');
  });

  penTestPanel = new PenTestPanel(penTestMount);

  // Órbita/zoom/pan manual para 1/2 dedos táctiles y botón lateral del Surface Pen en el escenario 3D
  const _orbitOffset = new THREE.Vector3();
  const _orbitSpherical = new THREE.Spherical();
  const _panRight = new THREE.Vector3();
  const _panUp = new THREE.Vector3();

  function applyTouchOrbit(dx, dy) {
    _orbitOffset.copy(camera.position).sub(controls.target);
    _orbitSpherical.setFromVector3(_orbitOffset);
    _orbitSpherical.theta -= dx * 0.0055;
    _orbitSpherical.phi = THREE.MathUtils.clamp(_orbitSpherical.phi - dy * 0.0055, 0.08, Math.PI * 0.49);
    _orbitOffset.setFromSpherical(_orbitSpherical);
    camera.position.copy(controls.target).add(_orbitOffset);
    camera.lookAt(controls.target);
  }

  function applyTouchPinchPan(scaleDelta, dx, dy) {
    // Zoom (pinch)
    _orbitOffset.copy(camera.position).sub(controls.target);
    const dist = _orbitOffset.length();
    const nextDist = THREE.MathUtils.clamp(dist / Math.max(0.5, Math.min(2, scaleDelta)), 2.5, 110);
    _orbitOffset.setLength(nextDist);
    camera.position.copy(controls.target).add(_orbitOffset);

    // Pan suave
    const panScale = nextDist * 0.0016;
    _panRight.setFromMatrixColumn(camera.matrix, 0).multiplyScalar(-dx * panScale);
    _panUp.setFromMatrixColumn(camera.matrix, 1).multiplyScalar(dy * panScale);
    camera.position.add(_panRight).add(_panUp);
    controls.target.add(_panRight).add(_panUp);
    camera.lookAt(controls.target);
  }

  stagePenInput = new SurfacePenInput(renderer.domElement, {
    onTelemetry: (t) => penTestPanel?.updateTelemetry(t),
    onOrbitDelta: (dx, dy) => {
      applyTouchOrbit(dx, dy);
      if (sketchGestureBadge) sketchGestureBadge.textContent = 'Órbita 3D';
    },
    onPinchPan: (scaleDelta, dx, dy) => {
      applyTouchPinchPan(scaleDelta, dx, dy);
      if (sketchGestureBadge) sketchGestureBadge.textContent = 'Zoom / Pan';
    },
    onBarrelOrbitChange: (held) => {
      if (sketchGestureBadge) sketchGestureBadge.textContent = held ? 'Órbita (botón)' : 'Listo';
    },
    onStrokeStart: (pt) => {
      if (sketchGestureBadge) {
        sketchGestureBadge.textContent = pt.isEraser ? 'Goma (3D)' : `Lápiz (${pt.pressure.toFixed(2)})`;
      }
    },
    onStrokeEnd: () => {
      if (sketchGestureBadge) sketchGestureBadge.textContent = 'Listo';
    },
    onUndo: () => {
      if (sketchGestureBadge) sketchGestureBadge.textContent = 'Undo (2 dedos)';
      showToast('Gesto Undo (tap 2 dedos) detectado');
    },
    onRedo: () => {
      if (sketchGestureBadge) sketchGestureBadge.textContent = 'Redo (3 dedos)';
      showToast('Gesto Redo (tap 3 dedos) detectado');
    },
  });

  let wasRecordDrawerOpen = true;

  function setStudioMode(nextMode) {
    if (nextMode === studioMode) return;
    if (nextMode === 'sketch3d' && (director.isRecording || videoExporter.isExporting)) {
      showToast('Detén la grabación/exportación antes de entrar a Dibujar 3D');
      return;
    }

    studioMode = nextMode;
    modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.studioMode === studioMode));

    if (studioMode === 'sketch3d') {
      wasRecordDrawerOpen = drawer.classList.contains('open');
      drawer.classList.remove('open');
      toggleDrawerBtn.classList.remove('active');
      sketchDrawer?.classList.remove('hidden');
      controls.enabled = false;
      stagePenInput.attach();
      penTestPanel.setActive(true);
      // Auto-activar Modo liviano en Surface Pro 6 / Intel UHD 620
      if (liteModeManager.autoDetected && !liteModeManager.enabled) {
        liteModeManager.setEnabled(true);
      }
      showToast('Modo Dibujar 3D activo (Surface Pen listo)');
    } else {
      stagePenInput.detach();
      penTestPanel.setActive(false);
      sketchDrawer?.classList.add('hidden');
      controls.enabled = true;
      // Restaurar calidad completa al volver a Grabar
      if (liteModeManager.enabled) {
        liteModeManager.setEnabled(false);
      }
      if (wasRecordDrawerOpen) {
        drawer.classList.add('open');
        toggleDrawerBtn.classList.add('active');
      }
      showToast('Modo Grabar activo');
    }
  }

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => setStudioMode(btn.dataset.studioMode));
  });
} catch (err) {
  console.error('[Sketch3D Etapa 1] Error aislado:', err);
}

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

  storyboardPlayer.update(dt);
  director.update(dt);
  if (controls.enabled) controls.update();

  if (director.isRecording) {
    recTimer.textContent = director.getRecordingElapsedText();
  }

  if (activeWorld) activeWorld.update(elapsed);
  if (cleanTerrainMat) cleanTerrainMat.uniforms.uTime.value = elapsed;
  propManager.update(elapsed, dt, activeGetHeight);

  const isLite = Boolean(liteModeManager?.enabled);
  if (!isLite) {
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
  }

  skyDome.position.copy(camera.position);
  skyDome.material.uniforms.uTime.value = elapsed;

  // Centrar sombras en el objetivo de cámara (texel-snapped) solo cuando sombras están activas
  if (!isLite) {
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
  }

  paperPost.render(scene, camera);
  videoExporter.captureFrame();

  if (studioMode === 'sketch3d' && penTestPanel) {
    penTestPanel.tickFps();
  }

  if (assetPreviewer && drawer.classList.contains('open') && activeTab === 'scene' && !director.isRecording && !videoExporter.isExporting) {
    assetPreviewer.render(dt, elapsed);
  }
}

animate();
