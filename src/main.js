import './style.css';
import * as THREE from 'three';
import { LIGHTING_PRESETS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { WorldManager } from './world/WorldManager.js';
import { createRainSystem } from './world/RainSystem.js';
import { createLightningSystem } from './world/LightningSystem.js';
import { createLowMistSystem } from './world/LowMistSystem.js';
import { FirstPersonController } from './player/FirstPersonController.js';

// =========================================================================
// 1. RENDERIZADOR, ESCENA Y CÁMARA
// =========================================================================
const container = document.getElementById('app');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.12, 340);
const paperPost = createPaperPostProcess(renderer);

// =========================================================================
// 2. LUZ SOLAR CON MAPA DE SOMBRAS DE ALTA RESOLUCIÓN CENTRADO EN EL JUGADOR
// =========================================================================
let presetIndex = 0;
let currentSeed = 1042;
const initialPreset = LIGHTING_PRESETS[presetIndex];

const SHADOW_EXTENT = 30; // 60x60 m alrededor del jugador -> alta densidad sin pixelado
const SHADOW_SIZE = 2048;

const sunLight = new THREE.DirectionalLight(0xffffff, 1.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
sunLight.shadow.camera.left = -SHADOW_EXTENT;
sunLight.shadow.camera.right = SHADOW_EXTENT;
sunLight.shadow.camera.top = SHADOW_EXTENT;
sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
sunLight.shadow.camera.near = 8;
sunLight.shadow.camera.far = 145;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.6;
scene.add(sunLight);
scene.add(sunLight.target);

// =========================================================================
// 3. CIELO CON NUBES, LLUVIA/NIEVE, RAYOS 3D, NUBES BAJAS DE NIEBLA Y MUNDO
// =========================================================================
const skyDome = createSkyDome(initialPreset, { clouds: true });
scene.add(skyDome);

const rainSystem = createRainSystem(currentSeed);
scene.add(rainSystem.mesh);

const lightningSystem = createLightningSystem();
scene.add(lightningSystem.group);

const lowMistSystem = createLowMistSystem(currentSeed);
lowMistSystem.applyPreset(initialPreset);
scene.add(lowMistSystem.mesh);

const world = new WorldManager(scene, initialPreset);
const controller = new FirstPersonController(camera, renderer.domElement);

let currentWeather = 0.35;
let currentFog = 0.0;
let currentWind = 0.15;
let isSnowy = false;

function getWeatherLabel(v) {
  if (v <= 0.05) return 'Despejado';
  if (v < 0.38) return 'Pocas nubes';
  if (v < 0.64) return 'Nublado';
  if (v < 0.85) return isSnowy ? 'Nevando' : 'Lluvia';
  return isSnowy ? 'Ventisca ⚡' : 'Tormenta ⚡';
}

function getFogLabel(v) {
  if (v <= 0.04) return 'Sin neblina';
  if (v < 0.45) return 'Bruma suave';
  if (v < 0.78) return 'Neblina';
  return 'Muy densa';
}

function getWindLabel(v) {
  if (v < 0.25) return 'Brisa suave';
  if (v < 0.60) return 'Viento';
  if (v < 0.85) return 'Fuerte';
  return 'Vendaval';
}

function setWeather(val) {
  currentWeather = Math.max(0, Math.min(1, Number(val)));
  skyDome.material.uniforms.uWeather.value = currentWeather;
  world.seaMaterial.uniforms.uWeather.value = currentWeather;
  const lbl = document.getElementById('weather-label');
  const pct = document.getElementById('w-cloud-val');
  const sl = document.getElementById('weather-slider');
  if (lbl) lbl.textContent = getWeatherLabel(currentWeather);
  if (pct) pct.textContent = `${Math.round(currentWeather * 100)}%`;
  if (sl && Math.abs(Number(sl.value) - currentWeather) > 0.005) sl.value = String(currentWeather);
}

function setFogDensity(val) {
  currentFog = Math.max(0, Math.min(1, Number(val)));
  skyDome.material.uniforms.uFogDensity.value = currentFog;
  world.setFogDensity(currentFog);
  const lbl = document.getElementById('fog-label');
  const sl = document.getElementById('fog-slider');
  if (lbl) lbl.textContent = getFogLabel(currentFog);
  if (sl && Math.abs(Number(sl.value) - currentFog) > 0.005) sl.value = String(currentFog);
}

function setWindStrength(val) {
  currentWind = Math.max(0, Math.min(1, Number(val)));
  world.setWindStrength(currentWind);
  const lbl = document.getElementById('wind-label');
  const sl = document.getElementById('wind-slider');
  if (lbl) lbl.textContent = getWindLabel(currentWind);
  if (sl && Math.abs(Number(sl.value) - currentWind) > 0.005) sl.value = String(currentWind);
}

function setLightingPresetIndex(idx) {
  presetIndex = ((idx % LIGHTING_PRESETS.length) + LIGHTING_PRESETS.length) % LIGHTING_PRESETS.length;
  const preset = LIGHTING_PRESETS[presetIndex];
  applySkyPreset(skyDome, preset);
  lowMistSystem.applyPreset(preset);
  world.applyLightingPreset(preset);
}

let currentWetness = 0.0;
const snowBtn = document.getElementById('btn-snow');
function setSnowMode(enabled) {
  isSnowy = Boolean(enabled);
  world.setSnowAmount(isSnowy ? 1 : 0);
  if (isSnowy) {
    currentWetness = 0.0;
    world.setRainWetness(0.0);
  }
  if (snowBtn) snowBtn.classList.toggle('active', isSnowy);
  const lbl = document.getElementById('weather-label');
  if (lbl) lbl.textContent = getWeatherLabel(currentWeather);
}

function applyClimatePreset(name) {
  if (name === 'clear') {
    setLightingPresetIndex(0);
    setSnowMode(false);
    setWeather(0.32);
    setFogDensity(0.0);
    setWindStrength(0.15);
  } else if (name === 'night') {
    setLightingPresetIndex(3); // Noche de luna
    setWeather(0.22);
    setFogDensity(0.12);
    setWindStrength(0.18);
  } else if (name === 'fog') {
    setWeather(0.55);
    setFogDensity(0.85);
    setWindStrength(0.18);
  } else if (name === 'storm') {
    setSnowMode(false);
    setWeather(0.96);
    setFogDensity(0.35);
    setWindStrength(0.92);
    currentWetness = Math.max(currentWetness, 0.78);
    world.setRainWetness(currentWetness);
    lightningSystem.triggerNow(camera.position);
  } else if (name === 'blizzard') {
    setSnowMode(true);
    setWeather(0.92);
    setFogDensity(0.62);
    setWindStrength(0.88);
  }
}

const weatherBar = document.getElementById('weather-bar');
const weatherToggle = document.getElementById('weather-toggle');
const weatherSlider = document.getElementById('weather-slider');
const fogSlider = document.getElementById('fog-slider');
const windSlider = document.getElementById('wind-slider');

if (weatherBar) {
  ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) => {
    weatherBar.addEventListener(ev, (e) => e.stopPropagation());
  });
}
if (weatherToggle && weatherBar) {
  weatherToggle.addEventListener('click', () => {
    const open = weatherBar.classList.toggle('open');
    weatherToggle.setAttribute('aria-expanded', String(open));
  });
}
if (weatherSlider) weatherSlider.addEventListener('input', (e) => setWeather(e.target.value));
if (fogSlider) fogSlider.addEventListener('input', (e) => setFogDensity(e.target.value));
if (windSlider) windSlider.addEventListener('input', (e) => setWindStrength(e.target.value));

document.querySelectorAll('.wp-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyClimatePreset(btn.dataset.preset));
});

setWeather(currentWeather);
setFogDensity(currentFog);
setWindStrength(currentWind);

function regenerateWorld(seed) {
  currentSeed = seed;
  const cloudSeed = (seed % 997) * 0.037;
  skyDome.material.uniforms.uSeed.value = cloudSeed;
  world.seaMaterial.uniforms.uSeed.value = cloudSeed;
  world.generate(seed);
  lowMistSystem.rebuildHeights(world.getHeight);
  controller.reset(world.getSpawnPoint());
  document.getElementById('seed-badge').textContent = '#' + currentSeed;
}

function cycleLightingPreset() {
  setLightingPresetIndex(presetIndex + 1);
}

const paperBtn = document.getElementById('btn-paper');
function togglePaperFilter() {
  const active = paperPost.toggle();
  paperBtn.classList.toggle('active', active);
}

function toggleSnowMode() {
  setSnowMode(!isSnowy);
}

regenerateWorld(currentSeed);

// =========================================================================
// 4. INTERFAZ HUD Y ATAJOS
// =========================================================================
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && !e.repeat) {
    regenerateWorld(Math.floor(1000 + Math.random() * 8999));
  } else if (e.code === 'KeyL' && !e.repeat) {
    cycleLightingPreset();
  } else if (e.code === 'KeyN' && !e.repeat) {
    toggleSnowMode();
  } else if (e.code === 'KeyT' && !e.repeat) {
    applyClimatePreset(currentWeather >= 0.86 ? 'clear' : 'storm');
  } else if (e.code === 'KeyP' && !e.repeat) {
    togglePaperFilter();
  }
});

document.getElementById('btn-seed').addEventListener('click', () => {
  regenerateWorld(Math.floor(1000 + Math.random() * 8999));
});
document.getElementById('btn-sun').addEventListener('click', cycleLightingPreset);
if (snowBtn) snowBtn.addEventListener('click', toggleSnowMode);
document.getElementById('btn-lock').addEventListener('click', () => controller.togglePointerLock());
paperBtn.addEventListener('click', togglePaperFilter);

const infoModal = document.getElementById('info-modal');
document.getElementById('btn-info').addEventListener('click', () => infoModal.classList.toggle('open'));
document.getElementById('close-info').addEventListener('click', () => infoModal.classList.remove('open'));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  paperPost.resize();
});

// =========================================================================
// 5. BUCLE PRINCIPAL
// =========================================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;

  controller.update(dt, world.colliderBVH, world.getHeight);
  world.update(elapsed);

  // Tormenta eléctrica automática cuando el clima está en el tramo superior (>= 0.85)
  const flash = lightningSystem.update(dt, camera.position, currentWeather >= 0.85);
  skyDome.material.uniforms.uLightning.value = flash;
  world.setLightningFlash(flash);

  // Precipitación: lluvia intensa en modo normal o copos de nieve reales en modo nieve
  rainSystem.update(elapsed, camera.position, currentWeather, currentWind, isSnowy ? 1 : 0, flash);

  // Pozas de lluvia de distintos tamaños en el terreno (se llenan al llover y se secan al despejar)
  const targetWet = isSnowy ? 0.0 : Math.max(0, Math.min(1, (currentWeather - 0.56) / 0.34));
  const wetRate = targetWet > currentWetness ? 0.55 : 0.35;
  currentWetness += (targetWet - currentWetness) * Math.min(1, dt * wetRate);
  world.setRainWetness(currentWetness);

  // Nubes bajas difuminadas flotando entre los árboles cuando hay neblina
  lowMistSystem.update(elapsed, currentFog, currentWind, flash);

  // Mantener cielo y nubes 2D pintadas centrados en la cámara con deriva suave
  skyDome.position.copy(camera.position);
  skyDome.material.uniforms.uTime.value = elapsed;

  // Seguir al jugador con la cámara de sombras (cuantizado a texels para cero parpadeo)
  const preset = LIGHTING_PRESETS[presetIndex];
  const texelWorld = (SHADOW_EXTENT * 2) / SHADOW_SIZE;
  const fx = Math.round(controller.position.x / texelWorld) * texelWorld;
  const fy = Math.round(controller.position.y / texelWorld) * texelWorld;
  const fz = Math.round(controller.position.z / texelWorld) * texelWorld;

  sunLight.target.position.set(fx, fy, fz);
  sunLight.position.set(
    fx + preset.sunDir.x * 65,
    fy + preset.sunDir.y * 65,
    fz + preset.sunDir.z * 65
  );
  sunLight.target.updateMatrixWorld();

  paperPost.render(scene, camera);
}

animate();
