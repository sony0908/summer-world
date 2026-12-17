import './style.css';
import * as THREE from 'three';
import { LIGHTING_PRESETS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { WorldManager } from './world/WorldManager.js';
import { createRainSystem } from './world/RainSystem.js';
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
// 3. CIELO CON NUBES 2D PINTADAS, MUNDO PROCEDURAL + BVH Y CONTROLADOR
// =========================================================================
const skyDome = createSkyDome(initialPreset, { clouds: true });
scene.add(skyDome);

const rainSystem = createRainSystem(currentSeed);
scene.add(rainSystem.mesh);

const world = new WorldManager(scene, initialPreset);
const controller = new FirstPersonController(camera, renderer.domElement);

let currentWeather = 0.35;

function getWeatherLabel(v) {
  if (v <= 0.05) return 'Despejado';
  if (v < 0.38) return 'Pocas nubes';
  if (v < 0.64) return 'Parcialmente nublado';
  if (v < 0.80) return 'Nublado';
  return 'Lluvia';
}

function setWeather(val) {
  currentWeather = Math.max(0, Math.min(1, Number(val)));
  skyDome.material.uniforms.uWeather.value = currentWeather;
  world.seaMaterial.uniforms.uWeather.value = currentWeather;
  const lbl = document.getElementById('weather-label');
  if (lbl) lbl.textContent = getWeatherLabel(currentWeather);
}

const weatherBar = document.getElementById('weather-bar');
const weatherSlider = document.getElementById('weather-slider');
if (weatherBar) {
  ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) => {
    weatherBar.addEventListener(ev, (e) => e.stopPropagation());
  });
}
if (weatherSlider) {
  weatherSlider.addEventListener('input', (e) => setWeather(e.target.value));
}
setWeather(currentWeather);

function regenerateWorld(seed) {
  currentSeed = seed;
  const cloudSeed = (seed % 997) * 0.037;
  skyDome.material.uniforms.uSeed.value = cloudSeed;
  world.seaMaterial.uniforms.uSeed.value = cloudSeed;
  world.generate(seed);
  controller.reset(world.getSpawnPoint());
  document.getElementById('seed-badge').textContent = '#' + currentSeed;
}

function cycleLightingPreset() {
  presetIndex = (presetIndex + 1) % LIGHTING_PRESETS.length;
  const preset = LIGHTING_PRESETS[presetIndex];
  applySkyPreset(skyDome, preset);
  world.applyLightingPreset(preset);
}

const paperBtn = document.getElementById('btn-paper');
function togglePaperFilter() {
  const active = paperPost.toggle();
  paperBtn.classList.toggle('active', active);
}

let isSnowy = false;
const snowBtn = document.getElementById('btn-snow');
function toggleSnowMode() {
  isSnowy = !isSnowy;
  world.setSnowAmount(isSnowy ? 1 : 0);
  if (snowBtn) snowBtn.classList.toggle('active', isSnowy);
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
  rainSystem.update(elapsed, camera.position, currentWeather);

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
