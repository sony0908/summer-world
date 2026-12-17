import './style.css';
import * as THREE from 'three';
import { LIGHTING_PRESETS } from './core/palette.js';
import { createSkyDome, applySkyPreset } from './shaders/skyShader.js';
import { createPaperPostProcess } from './shaders/paperFilter.js';
import { createRainSystem } from './world/RainSystem.js';
import { createLightningSystem } from './world/LightningSystem.js';
import { createLowMistSystem } from './world/LowMistSystem.js';
import { FirstPersonController } from './player/FirstPersonController.js';
import { PRESET_PLACES, fetchElevationSampler, fetchOSMFeatures } from './map/GeoDataLoader.js';
import { getVillaSanPedroData } from './map/VillaSanPedroMap.js';
import { RealMapWorld, MAP_WORLD_SIZE } from './map/RealMapWorld.js';

// =========================================================================
// 1. RENDERIZADOR, ESCENA Y CÁMARA
// =========================================================================
const container = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.12, 380);
const paperPost = createPaperPostProcess(renderer);

// =========================================================================
// 2. LUZ SOLAR, CIELO, LLUVIA/NIEVE, RAYOS 3D Y NUBES BAJAS DE NIEBLA
// =========================================================================
let presetIndex = 0;
const initialPreset = LIGHTING_PRESETS[presetIndex];

const SHADOW_EXTENT = 38;
const SHADOW_SIZE = 2048;

const sunLight = new THREE.DirectionalLight(0xffffff, 1.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
sunLight.shadow.camera.left = -SHADOW_EXTENT;
sunLight.shadow.camera.right = SHADOW_EXTENT;
sunLight.shadow.camera.top = SHADOW_EXTENT;
sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
sunLight.shadow.camera.near = 8;
sunLight.shadow.camera.far = 160;
sunLight.shadow.bias = -0.00015;
sunLight.shadow.normalBias = 0.03;
sunLight.shadow.radius = 1.6;
scene.add(sunLight);
scene.add(sunLight.target);

const skyDome = createSkyDome(initialPreset, { clouds: true });
scene.add(skyDome);

const rainSystem = createRainSystem(3926);
scene.add(rainSystem.mesh);

const lightningSystem = createLightningSystem();
scene.add(lightningSystem.group);

const lowMistSystem = createLowMistSystem(3926);
lowMistSystem.applyPreset(initialPreset);
scene.add(lowMistSystem.mesh);

const world = new RealMapWorld(scene, initialPreset);
const controller = new FirstPersonController(camera, renderer.domElement);
controller.playRadius = MAP_WORLD_SIZE * 0.42;

// =========================================================================
// 3. CLIMA Y ATMÓSFERA
// =========================================================================
let currentWeather = 0.35;
let currentFog = 0.0;
let currentWind = 0.15;
let currentWetness = 0.0;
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
    setLightingPresetIndex(3);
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

// =========================================================================
// 4. ESCÁNER DE MAPA REAL (VILLA SAN PEDRO, PUCÓN POR DEFECTO)
// =========================================================================
const placeNameEl = document.getElementById('place-name');
const placeStatusEl = document.getElementById('place-status');
const placeModal = document.getElementById('info-modal');
const inpLat = document.getElementById('inp-lat');
const inpLon = document.getElementById('inp-lon');

async function loadRealPlace(name, lat, lon, radius = 260) {
  placeNameEl.textContent = name;
  placeStatusEl.textContent = 'Escaneando relieve satelital y plano del pueblo…';
  inpLat.value = lat.toFixed(4);
  inpLon.value = lon.toFixed(4);

  try {
    const isVillaSanPedro = Math.abs(lat - (-39.2689)) < 0.004 && Math.abs(lon - (-71.7853)) < 0.004;

    const elev = await fetchElevationSampler(lat, lon, MAP_WORLD_SIZE);
    const osm = isVillaSanPedro
      ? getVillaSanPedroData()
      : await fetchOSMFeatures(lat, lon, radius);

    // En Villa San Pedro suavizamos suavemente la terraza urbana manteniendo las colinas y ribera reales
    let heightFn = elev.getHeight;
    if (isVillaSanPedro) {
      const baseH = elev.getHeight(0, 10);
      heightFn = (x, z) => {
        const raw = elev.getHeight(x, z);
        const dx = Math.max(0, Math.abs(x - 10) - 96);
        const dz = Math.max(0, Math.abs(z + 4) - 96);
        const edgeDist = Math.hypot(dx, dz);
        const outerFactor = Math.min(1, edgeDist / 48);
        return baseH + (raw - baseH) * (0.14 + 0.86 * outerFactor * outerFactor);
      };
    }

    const seed = Math.abs(Math.round(lat * 10000 + lon * 10000)) || 3926;
    world.buildFromGeoData({ getHeight: heightFn, osm, seed });
    world.setSnowAmount(isSnowy ? 1 : 0);
    world.setFogDensity(currentFog);
    world.setWindStrength(currentWind);
    lowMistSystem.rebuildHeights(world.getHeight);
    controller.reset(world.getSpawnPoint());

    const s = world.stats;
    placeStatusEl.textContent =
      `${s.buildings} casas · ${s.roads} calles · ${s.pines + s.trees} árboles · ${elev.centerElevationM} msnm`;
    renderMinimapBase(world.mapLayout);
  } catch (err) {
    console.error('Error construyendo mapa real:', err);
    placeStatusEl.textContent = `Error al generar: ${err.message || err}`;
  }
}

// =========================================================================
// 4B. MINIMAPA EN VIVO (ESQUINA SUPERIOR IZQUIERDA)
// =========================================================================
const minimapCard = document.getElementById('minimap-card');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
const mmNearEl = document.getElementById('mm-near');
const mmToggleBtn = document.getElementById('btn-toggle-minimap');
const minimapBaseCanvas = document.createElement('canvas');
minimapBaseCanvas.width = 296;
minimapBaseCanvas.height = 296;
const minimapBaseCtx = minimapBaseCanvas.getContext('2d');
let minimapReady = false;

if (minimapCard) {
  ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) => {
    minimapCard.addEventListener(ev, (e) => e.stopPropagation());
  });
}
if (mmToggleBtn && minimapCard) {
  mmToggleBtn.addEventListener('click', () => {
    const collapsed = minimapCard.classList.toggle('collapsed');
    mmToggleBtn.textContent = collapsed ? '+' : '−';
  });
}

function renderMinimapBase(layout) {
  if (!layout || !minimapBaseCtx) return;
  const ctx = minimapBaseCtx;
  const W = minimapBaseCanvas.width;
  const H = minimapBaseCanvas.height;
  const size = layout.worldSize || MAP_WORLD_SIZE;
  const toX = (x) => ((x / size) + 0.5) * W;
  const toY = (z) => ((z / size) + 0.5) * H;
  const pxPerM = W / size;

  // Fondo verde prado gouache + marco sutil de bosque exterior
  ctx.fillStyle = '#5e8f66';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#7bb07e';
  ctx.fillRect(W * 0.14, H * 0.12, W * 0.72, H * 0.76);

  // Áreas verdes / cancha abierta
  for (const cl of layout.openClearings || []) {
    ctx.fillStyle = '#8ec48a';
    ctx.fillRect(toX(cl.cx - cl.rx), toY(cl.cz - cl.rz), cl.rx * 2 * pxPerM, cl.rz * 2 * pxPerM);
    ctx.strokeStyle = 'rgba(250, 244, 230, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(toX(cl.cx - cl.rx) + 3, toY(cl.cz - cl.rz) + 3, cl.rx * 2 * pxPerM - 6, cl.rz * 2 * pxPerM - 6);
  }

  // Río / estero
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const w of layout.waterways || []) {
    if (w.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(toX(w.pts[0].x), toY(w.pts[0].z));
    for (let i = 1; i < w.pts.length; i++) ctx.lineTo(toX(w.pts[i].x), toY(w.pts[i].z));
    ctx.strokeStyle = '#4e96c7';
    ctx.lineWidth = Math.max(4, w.width * pxPerM);
    ctx.stroke();
  }

  // Calles y caminos
  for (const r of layout.roads || []) {
    if (r.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(toX(r.pts[0].x), toY(r.pts[0].z));
    for (let i = 1; i < r.pts.length; i++) ctx.lineTo(toX(r.pts[i].x), toY(r.pts[i].z));
    ctx.strokeStyle = '#b9aa92';
    ctx.lineWidth = Math.max(4.5, r.width * pxPerM + 2);
    ctx.stroke();
    ctx.strokeStyle = '#efe5d1';
    ctx.lineWidth = Math.max(3, r.width * pxPerM);
    ctx.stroke();
  }

  // Casas y edificios colocados
  for (const b of layout.buildings || []) {
    ctx.save();
    ctx.translate(toX(b.cx), toY(b.cz));
    ctx.rotate(-b.angle);
    const bw = Math.max(4, b.width * pxPerM);
    const bd = Math.max(4, b.depth * pxPerM);
    const isLandmark = b.kind === 'school' || b.kind === 'market' || Boolean(b.name);
    ctx.fillStyle = isLandmark ? '#b95439' : '#c97b59';
    ctx.strokeStyle = '#5a3a2a';
    ctx.lineWidth = 1.2;
    ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
    ctx.strokeRect(-bw * 0.5, -bd * 0.5, bw, bd);
    ctx.restore();
  }

  // Brújula discreta "N" arriba
  ctx.fillStyle = 'rgba(250, 244, 230, 0.88)';
  ctx.beginPath();
  ctx.arc(W - 18, 18, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3f3930';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', W - 18, 18.5);

  minimapReady = true;
}

function drawMinimapFrame(px, pz, yaw) {
  if (!minimapReady || !minimapCtx || minimapCard?.classList.contains('collapsed')) return;
  const W = minimapCanvas.width;
  const H = minimapCanvas.height;
  const layout = world.mapLayout;
  const size = layout?.worldSize || MAP_WORLD_SIZE;
  const mx = ((px / size) + 0.5) * W;
  const my = ((pz / size) + 0.5) * H;

  minimapCtx.clearRect(0, 0, W, H);
  minimapCtx.drawImage(minimapBaseCanvas, 0, 0);

  // Dirección en pantalla del minimapa (forward = (sin(yaw), cos(yaw)) en (X, Z))
  const heading = Math.atan2(Math.cos(yaw), Math.sin(yaw));

  // Cono de visión suave
  minimapCtx.save();
  minimapCtx.translate(mx, my);
  minimapCtx.rotate(heading);
  minimapCtx.beginPath();
  minimapCtx.moveTo(0, 0);
  minimapCtx.arc(0, 0, 26, -0.45, 0.45);
  minimapCtx.closePath();
  minimapCtx.fillStyle = 'rgba(47, 125, 91, 0.34)';
  minimapCtx.fill();

  // Flecha del jugador
  minimapCtx.beginPath();
  minimapCtx.moveTo(10, 0);
  minimapCtx.lineTo(-6, -6);
  minimapCtx.lineTo(-3, 0);
  minimapCtx.lineTo(-6, 6);
  minimapCtx.closePath();
  minimapCtx.fillStyle = '#1f6e4d';
  minimapCtx.strokeStyle = '#fffdf7';
  minimapCtx.lineWidth = 2.4;
  minimapCtx.stroke();
  minimapCtx.fill();
  minimapCtx.restore();

  // Mostrar hito cercano en el encabezado del minimapa
  if (mmNearEl && layout?.buildings) {
    let bestName = '';
    let bestD = 42;
    for (const b of layout.buildings) {
      if (!b.name) continue;
      const d = Math.hypot(b.cx - px, b.cz - pz);
      if (d < bestD) {
        bestD = d;
        bestName = b.name;
      }
    }
    mmNearEl.textContent = bestName || 'Villa San Pedro';
  }
}

// Poblar lugares sugeridos en el modal
const presetContainer = document.getElementById('preset-places');
for (const p of PRESET_PLACES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'place-opt';
  btn.innerHTML = `<strong>${p.name}</strong><span>${p.desc} (${p.lat.toFixed(4)}, ${p.lon.toFixed(4)})</span>`;
  btn.addEventListener('click', () => {
    placeModal.classList.remove('open');
    loadRealPlace(p.name, p.lat, p.lon, p.radius);
  });
  presetContainer.appendChild(btn);
}

document.getElementById('btn-place').addEventListener('click', () => placeModal.classList.toggle('open'));
document.getElementById('close-place').addEventListener('click', () => placeModal.classList.remove('open'));
document.getElementById('btn-scan-custom').addEventListener('click', () => {
  const lat = Number(inpLat.value);
  const lon = Number(inpLon.value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  placeModal.classList.remove('open');
  loadRealPlace(`Zona (${lat.toFixed(4)}, ${lon.toFixed(4)})`, lat, lon, 175);
});

// Panel clima + botones HUD + atajos
const weatherBar = document.getElementById('weather-bar');
const weatherToggle = document.getElementById('weather-toggle');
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
document.getElementById('weather-slider').addEventListener('input', (e) => setWeather(e.target.value));
document.getElementById('fog-slider').addEventListener('input', (e) => setFogDensity(e.target.value));
document.getElementById('wind-slider').addEventListener('input', (e) => setWindStrength(e.target.value));
document.querySelectorAll('.wp-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyClimatePreset(btn.dataset.preset));
});

const paperBtn = document.getElementById('btn-paper');
function togglePaperFilter() {
  paperBtn.classList.toggle('active', paperPost.toggle());
}
document.getElementById('btn-sun').addEventListener('click', () => setLightingPresetIndex(presetIndex + 1));
snowBtn.addEventListener('click', () => setSnowMode(!isSnowy));
paperBtn.addEventListener('click', togglePaperFilter);

window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  if (e.code === 'KeyL' && !e.repeat) setLightingPresetIndex(presetIndex + 1);
  else if (e.code === 'KeyN' && !e.repeat) setSnowMode(!isSnowy);
  else if (e.code === 'KeyT' && !e.repeat) applyClimatePreset(currentWeather >= 0.86 ? 'clear' : 'storm');
  else if (e.code === 'KeyP' && !e.repeat) togglePaperFilter();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  paperPost.resize();
});

setWeather(currentWeather);
setFogDensity(currentFog);
setWindStrength(currentWind);

// Cargar Villa San Pedro, Pucón inmediatamente al abrir
const villaSanPedro = PRESET_PLACES[0];
loadRealPlace(villaSanPedro.name, villaSanPedro.lat, villaSanPedro.lon, villaSanPedro.radius);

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
  drawMinimapFrame(controller.position.x, controller.position.z, controller.yaw);

  const flash = lightningSystem.update(dt, camera.position, currentWeather >= 0.85);
  skyDome.material.uniforms.uLightning.value = flash;
  world.setLightningFlash(flash);

  rainSystem.update(elapsed, camera.position, currentWeather, currentWind, isSnowy ? 1 : 0, flash);

  const targetWet = isSnowy ? 0.0 : Math.max(0, Math.min(1, (currentWeather - 0.56) / 0.34));
  const wetRate = targetWet > currentWetness ? 0.55 : 0.35;
  currentWetness += (targetWet - currentWetness) * Math.min(1, dt * wetRate);
  world.setRainWetness(currentWetness);

  lowMistSystem.update(elapsed, currentFog, currentWind, flash);

  skyDome.position.copy(camera.position);
  skyDome.material.uniforms.uTime.value = elapsed;

  const preset = LIGHTING_PRESETS[presetIndex];
  const texelWorld = (SHADOW_EXTENT * 2) / SHADOW_SIZE;
  const fx = Math.round(controller.position.x / texelWorld) * texelWorld;
  const fy = Math.round(controller.position.y / texelWorld) * texelWorld;
  const fz = Math.round(controller.position.z / texelWorld) * texelWorld;

  sunLight.target.position.set(fx, fy, fz);
  sunLight.position.set(
    fx + preset.sunDir.x * 70,
    fy + preset.sunDir.y * 70,
    fz + preset.sunDir.z * 70
  );
  sunLight.target.updateMatrixWorld();

  paperPost.render(scene, camera);
}

animate();
