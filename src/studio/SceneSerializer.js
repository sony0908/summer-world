import * as THREE from 'three';
import { STUDIO_ASSET_CATALOG } from './ScenePropManager.js';

const MEMORY_STORAGE_KEY = 'ghibli_studio_director_memory_v1';
const WISHLIST_STORAGE_KEY = 'ghibli_studio_asset_wishlist_v1';

const LIGHTING_NAMES = ['Tarde', 'Atardecer', 'Mediodía', 'Noche'];

export const STUDIO_GENRES = [
  { id: 'ciencia_datos', label: '🔬 Ciencia / Datos curiosos', defaultTransition: 'cut' },
  { id: 'historia_origen', label: '📜 Historia / Origen', defaultTransition: 'dissolve' },
  { id: 'terror_misterio', label: '🕯 Terror / Misterio', defaultTransition: 'fade_black' },
  { id: 'ciencia_ficcion', label: '🚀 Ciencia Ficción', defaultTransition: 'cut' },
  { id: 'infantil_ghibli', label: '🌿 Infantil / Ghibli', defaultTransition: 'dissolve' },
];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Serializa todo el estado actual del Estudio 3D a una receta JSON portable
 * (compatible con guardado local, Google Drive y generación por IA).
 */
export function serializeSceneState({
  title = 'Escena Ghibli',
  script = '',
  location,
  presetIndex,
  weather,
  fog,
  wind,
  isSnowy,
  paperEnabled,
  aspect = 'free',
  focalX = 0,
  camera,
  controls,
  propManager,
  director,
}) {
  return {
    version: 1,
    title,
    script,
    updatedAt: new Date().toISOString(),
    location,
    atmosphere: {
      lightingIndex: presetIndex,
      lightingName: LIGHTING_NAMES[presetIndex] || 'Tarde',
      weather: round2(weather),
      fog: round2(fog),
      wind: round2(wind),
      isSnowy: Boolean(isSnowy),
      paperFilter: Boolean(paperEnabled),
    },
    camera: {
      aspect,
      focalX: round2(Math.max(-1, Math.min(1, Number(focalX) || 0))),
      fov: Math.round(camera.fov),
      position: [round2(camera.position.x), round2(camera.position.y), round2(camera.position.z)],
      target: [round2(controls.target.x), round2(controls.target.y), round2(controls.target.z)],
      autoMotion: director.autoMotion,
      motionDir: director.motionDir,
      motionSpeed: round2(director.motionSpeed),
      handheldAmount: round2(director.handheldAmount),
      segmentDuration: round2(director.segmentDuration),
      keyframes: director.keyframes.map((k) => ({
        label: k.label,
        fov: Math.round(k.fov),
        pos: [round2(k.pos.x), round2(k.pos.y), round2(k.pos.z)],
        target: [round2(k.target.x), round2(k.target.y), round2(k.target.z)],
      })),
    },
    props: propManager.getSerializedProps(),
  };
}

const ASSET_ID_ALIASES = {
  house: 'coastal_house',
  cabin: 'coastal_house',
  cottage: 'coastal_house',
  cabana: 'coastal_house',
  house_chalet: 'coastal_house',
  chalet: 'coastal_house',
  casa: 'coastal_house',
  dormer: 'dormer_house',
  porch: 'porch_house',
  house_barn: 'porch_house',
  barn: 'porch_house',
  house_tower: 'tower_house',
  tower: 'tower_house',
  house_shed: 'shed',
  cobertizo: 'shed',
  townhouse: 'snowy_townhouse',
  watermill: 'snowy_watermill',
  molino: 'snowy_watermill',
  walkway: 'wooden_walkway',
  balcony: 'wooden_walkway',
  pasadizo: 'wooden_walkway',
  pino: 'pine',
  pine_tree: 'pine',
  arbol: 'tree',
  palm_tree: 'palm',
  palmera: 'palm',
  farol: 'lamp',
  lantern: 'lamp',
  street_lamp: 'lamp',
  streetlamp: 'lamp',
  banca: 'bench',
  wooden_bench: 'bench',
  bird: 'birds',
  pajaros: 'birds',
  character: 'char_summer',
  personaje: 'char_summer',
  boy: 'char_summer',
  traveler: 'char_summer',
  viajero: 'char_summer',
  protagonist: 'char_summer',
};

function resolveAssetId(rawType) {
  if (!rawType) return null;
  const key = String(rawType).trim().toLowerCase();
  if (STUDIO_ASSET_CATALOG.some((a) => a.id === key)) return key;
  if (ASSET_ID_ALIASES[key]) return ASSET_ID_ALIASES[key];
  if (key.includes('char') || key.includes('personaj') || key.includes('boy') || key.includes('viajer')) return 'char_summer';
  if (key.includes('house') || key.includes('cabin') || key.includes('casa') || key.includes('caba')) return 'coastal_house';
  if (key.includes('tower') || key.includes('torre')) return 'tower_house';
  if (key.includes('shed') || key.includes('cobertizo')) return 'shed';
  if (key.includes('mill') || key.includes('molino')) return 'snowy_watermill';
  if (key.includes('pine') || key.includes('pino')) return 'pine';
  if (key.includes('palm')) return 'palm';
  if (key.includes('tree') || key.includes('arbol')) return 'tree';
  if (key.includes('lamp') || key.includes('farol')) return 'lamp';
  if (key.includes('bench') || key.includes('banca')) return 'bench';
  if (key.includes('bird') || key.includes('pajar')) return 'birds';
  return null;
}

/**
 * Aplica una receta JSON (ya sea guardada por el usuario o generada por la IA)
 * directamente al Estudio 3D.
 */
export async function applySceneRecipe(recipe, ctx) {
  if (!recipe || typeof recipe !== 'object') return;
  const {
    loadLocation,
    setLighting,
    setAtmosphere,
    setPaperFilter,
    setAspect,
    camera,
    controls,
    propManager,
    director,
    getActiveHeight,
  } = ctx;

  if (recipe.location) {
    const loc = (recipe.location === 'pucon' || recipe.location === 'villa_san_pedro') ? 'island' : recipe.location;
    if (['island', 'clean', 'diorama'].includes(loc)) {
      await loadLocation(loc);
    }
  }

  const atm = recipe.atmosphere || {};
  if (typeof atm.lightingIndex === 'number') {
    setLighting(atm.lightingIndex);
  }
  setAtmosphere({
    weather: typeof atm.weather === 'number' ? atm.weather : 0.35,
    fog: typeof atm.fog === 'number' ? atm.fog : 0.0,
    wind: typeof atm.wind === 'number' ? atm.wind : 0.15,
    isSnowy: Boolean(atm.isSnowy),
  });
  if (typeof atm.paperFilter === 'boolean' && setPaperFilter) {
    setPaperFilter(atm.paperFilter);
  }

  // Reemplazar props del set
  propManager.clearAll();
  const heightFn = getActiveHeight();
  const propsList = Array.isArray(recipe.props) ? recipe.props : [];
  for (const p of propsList) {
    if (!p || !p.type || p.type === 'glb') continue;
    const resolvedId = resolveAssetId(p.type);
    if (!resolvedId) continue;
    const px = Number(p.x) || 0;
    const pz = Number(p.z) || 0;
    const py = heightFn ? heightFn(px, pz) : 0;
    const entry = propManager.placeAsset(resolvedId, new THREE.Vector3(px, py, pz), heightFn);
    if (entry) {
      const rotDeg = typeof p.rotDeg === 'number' ? p.rotDeg : 0;
      const scale = typeof p.scale === 'number' ? p.scale : 1.0;
      propManager.setSelectedTransform({ rotDeg, scale, getHeight: heightFn });
      if (p.animClip && entry.setAnimation) {
        propManager.setSelectedAnimation(p.animClip);
      }
      if (p.walkPath?.start && p.walkPath?.end) {
        const [sx, sz] = p.walkPath.start;
        const [ex, ez] = p.walkPath.end;
        propManager.setSelectedPathStart(new THREE.Vector3(sx, heightFn ? heightFn(sx, sz) : 0, sz));
        propManager.setSelectedPathEnd(new THREE.Vector3(ex, heightFn ? heightFn(ex, ez) : 0, ez));
        if (p.walkPath.duration) propManager.setSelectedPathDuration(p.walkPath.duration);
      }
    }
  }
  propManager.selectItem(null);

  // Configurar cámara y keyframes
  const cam = recipe.camera || {};
  if (cam.aspect && setAspect) {
    setAspect(cam.aspect);
  }
  if (ctx.setFocalX) {
    const fx = cam.focalX ?? recipe.focalX ?? 0;
    ctx.setFocalX(Math.max(-1, Math.min(1, Number(fx) || 0)));
  }
  if (typeof cam.fov === 'number') {
    camera.fov = THREE.MathUtils.clamp(cam.fov, 24, 82);
    camera.updateProjectionMatrix();
  }
  if (Array.isArray(cam.position) && cam.position.length === 3) {
    const cx = Number(cam.position[0]) || 0;
    const cz = Number(cam.position[2]) || 0;
    const groundY = heightFn ? heightFn(cx, cz) : 0;
    const cy = Math.max(groundY + 1.4, Number(cam.position[1]) || groundY + 6);
    camera.position.set(cx, cy, cz);
  }
  if (Array.isArray(cam.target) && cam.target.length === 3) {
    const tx = Number(cam.target[0]) || 0;
    const tz = Number(cam.target[2]) || 0;
    const groundY = heightFn ? heightFn(tx, tz) : 0;
    const ty = Math.max(groundY + 0.5, Number(cam.target[1]) || groundY + 2.5);
    controls.target.set(tx, ty, tz);
  }
  controls.update();

  director.clearKeyframes();
  if (typeof cam.segmentDuration === 'number') {
    director.setSegmentDuration(cam.segmentDuration);
  }
  if (Array.isArray(cam.keyframes) && cam.keyframes.length >= 2) {
    for (const kf of cam.keyframes) {
      if (!Array.isArray(kf.pos) || !Array.isArray(kf.target)) continue;
      const kx = Number(kf.pos[0]) || 0;
      const kz = Number(kf.pos[2]) || 0;
      const gY = heightFn ? heightFn(kx, kz) : 0;
      camera.position.set(kx, Math.max(gY + 1.4, Number(kf.pos[1]) || gY + 6), kz);

      const tx = Number(kf.target[0]) || 0;
      const tz = Number(kf.target[2]) || 0;
      const tgY = heightFn ? heightFn(tx, tz) : 0;
      controls.target.set(tx, Math.max(tgY + 0.5, Number(kf.target[1]) || tgY + 2.5), tz);

      if (typeof kf.fov === 'number') {
        camera.fov = THREE.MathUtils.clamp(kf.fov, 24, 82);
        camera.updateProjectionMatrix();
      }
      controls.update();
      director.addKeyframe(kf.label || '');
    }
    director.jumpToKeyframe(0);
  }

  director.saveMotionOrigin();
  if (typeof cam.motionDir === 'number') director.setMotionDirection(cam.motionDir);
  if (typeof cam.motionSpeed === 'number') director.setMotionSpeed(cam.motionSpeed);
  if (typeof cam.handheldAmount === 'number') director.setHandheldAmount(cam.handheldAmount);
  if (cam.autoMotion) director.setAutoMotion(cam.autoMotion);
}

// =========================================================================
// MEMORIA DEL DIRECTOR IA SEPARADA POR GÉNERO (v2)
// =========================================================================

function createEmptyGenreBucket() {
  return {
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

export function createEmptyMemory() {
  const byGenre = {};
  for (const g of STUDIO_GENRES) byGenre[g.id] = createEmptyGenreBucket();
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    byGenre,
  };
}

export function getGenreMemory(memory, genre = 'infantil_ghibli') {
  const gId = STUDIO_GENRES.some((g) => g.id === genre) ? genre : 'infantil_ghibli';
  if (!memory.byGenre) memory.byGenre = {};
  if (!memory.byGenre[gId]) memory.byGenre[gId] = createEmptyGenreBucket();
  return memory.byGenre[gId];
}

export function loadDirectorMemory() {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return createEmptyMemory();
    const parsed = JSON.parse(raw);
    const base = createEmptyMemory();
    if (parsed.version === 2 && parsed.byGenre) {
      for (const key of Object.keys(parsed.byGenre)) {
        base.byGenre[key] = { ...createEmptyGenreBucket(), ...parsed.byGenre[key] };
      }
      base.updatedAt = parsed.updatedAt || base.updatedAt;
      return base;
    }
    // Migración automática desde memoria v1 → perfil infantil_ghibli
    if (parsed.preferences || parsed.corrections) {
      base.byGenre.infantil_ghibli = {
        preferences: parsed.preferences || [],
        corrections: parsed.corrections || [],
        stats: { ...createEmptyGenreBucket().stats, ...(parsed.stats || {}) },
      };
    }
    return base;
  } catch {
    return createEmptyMemory();
  }
}

export function saveDirectorMemory(memory) {
  memory.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(memory));
  } catch (err) {
    console.warn('No se pudo guardar memoria del director en localStorage:', err);
  }
  return memory;
}

/**
 * Compara la escena propuesta por la IA con la versión editada manualmente
 * por el usuario y extrae lecciones concretas.
 */
export function computeDirectorDiff(aiSnap, userSnap, userNote = '') {
  const changes = [];
  if (!aiSnap || !userSnap) return changes;

  if (aiSnap.location !== userSnap.location) {
    changes.push(`Cambió locación de "${aiSnap.location}" a "${userSnap.location}"`);
  }

  const aAtm = aiSnap.atmosphere || {};
  const uAtm = userSnap.atmosphere || {};
  if (aAtm.lightingIndex !== uAtm.lightingIndex) {
    changes.push(`Prefirió iluminación "${uAtm.lightingName}" en vez de "${aAtm.lightingName}"`);
  }
  if (Math.abs((aAtm.weather || 0) - (uAtm.weather || 0)) > 0.12) {
    changes.push(`Ajustó nubosidad/lluvia de ${Math.round((aAtm.weather || 0) * 100)}% a ${Math.round((uAtm.weather || 0) * 100)}%`);
  }
  if (Math.abs((aAtm.fog || 0) - (uAtm.fog || 0)) > 0.12) {
    changes.push(`Ajustó neblina de ${Math.round((aAtm.fog || 0) * 100)}% a ${Math.round((uAtm.fog || 0) * 100)}%`);
  }
  if (Boolean(aAtm.isSnowy) !== Boolean(uAtm.isSnowy)) {
    changes.push(uAtm.isSnowy ? 'Activó modo nieve' : 'Desactivó modo nieve');
  }
  if (Boolean(aAtm.paperFilter) !== Boolean(uAtm.paperFilter)) {
    changes.push(uAtm.paperFilter ? 'Activó filtro de papel Ghibli' : 'Desactivó filtro de papel');
  }

  const aCam = aiSnap.camera || {};
  const uCam = userSnap.camera || {};
  if (aCam.autoMotion !== uCam.autoMotion) {
    changes.push(`Cambió movimiento de cámara de "${aCam.autoMotion}" a "${uCam.autoMotion}"`);
  }
  if (aCam.motionDir !== uCam.motionDir && uCam.autoMotion !== 'none') {
    changes.push(`Invirtió dirección de cámara hacia ${uCam.motionDir > 0 ? 'derecha/acercar/subir' : 'izquierda/alejar/bajar'}`);
  }
  if (Math.abs((aCam.motionSpeed || 1) - (uCam.motionSpeed || 1)) >= 0.2) {
    changes.push(`Ajustó velocidad de cámara de ${aCam.motionSpeed}× a ${uCam.motionSpeed}×`);
  }
  if (Math.abs((aCam.fov || 50) - (uCam.fov || 50)) >= 4) {
    changes.push(`Ajustó lente FOV de ${aCam.fov}° a ${uCam.fov}°`);
  }
  if (Math.abs((aCam.handheldAmount || 0) - (uCam.handheldAmount || 0)) >= 0.1) {
    changes.push(`Ajustó cámara en mano a ${Math.round((uCam.handheldAmount || 0) * 100)}%`);
  }

  const aCount = (aiSnap.props || []).length;
  const uCount = (userSnap.props || []).length;
  if (uCount > aCount) {
    changes.push(`Agregó ${uCount - aCount} objeto(s) adicionales al set`);
  } else if (uCount < aCount) {
    changes.push(`Quitó ${aCount - uCount} objeto(s) para dejar el encuadre más limpio`);
  }

  if (userNote && userNote.trim()) {
    changes.push(`Nota del director: "${userNote.trim()}"`);
  }
  return changes;
}

export function recordDirectorCorrection(memory, aiSnap, userSnap, userNote = '', genre = 'infantil_ghibli') {
  const changes = computeDirectorDiff(aiSnap, userSnap, userNote);
  if (changes.length === 0) {
    return { memory, changes: [] };
  }

  const bucket = getGenreMemory(memory, genre);
  const uCam = userSnap.camera || {};
  if (typeof uCam.motionSpeed === 'number') {
    bucket.stats.preferredSpeedSum += uCam.motionSpeed;
    bucket.stats.preferredSpeedCount += 1;
  }
  if (typeof uCam.fov === 'number') {
    bucket.stats.preferredFovSum += uCam.fov;
    bucket.stats.preferredFovCount += 1;
  }
  if (typeof uCam.handheldAmount === 'number') {
    bucket.stats.preferredHandheldSum += uCam.handheldAmount;
    bucket.stats.preferredHandheldCount += 1;
  }

  if (userNote && userNote.trim()) {
    const clean = userNote.trim();
    if (!bucket.preferences.includes(clean)) {
      bucket.preferences.push(clean);
      if (bucket.preferences.length > 16) bucket.preferences.shift();
    }
  }

  bucket.corrections.push({
    date: new Date().toISOString().slice(0, 10),
    scriptExcerpt: (userSnap.script || '').slice(0, 140),
    changes,
    finalCamera: {
      fov: uCam.fov,
      autoMotion: uCam.autoMotion,
      motionDir: uCam.motionDir,
      motionSpeed: uCam.motionSpeed,
      handheldAmount: uCam.handheldAmount,
    },
    finalAtmosphere: userSnap.atmosphere,
  });
  if (bucket.corrections.length > 12) bucket.corrections.shift();

  saveDirectorMemory(memory);
  return { memory, changes };
}

export function buildMemoryPromptContext(memory, genre = 'infantil_ghibli') {
  if (!memory) return '';
  const bucket = getGenreMemory(memory, genre);
  const lines = [];
  const s = bucket.stats || {};
  if (s.preferredSpeedCount > 0) {
    lines.push(`- Velocidad de cámara promedio preferida para este género: ${(s.preferredSpeedSum / s.preferredSpeedCount).toFixed(2)}x`);
  }
  if (s.preferredFovCount > 0) {
    lines.push(`- Lente FOV promedio preferido: ${Math.round(s.preferredFovSum / s.preferredFovCount)}°`);
  }
  if (s.preferredHandheldCount > 0) {
    lines.push(`- Cámara en mano promedio preferida: ${Math.round((s.preferredHandheldSum / s.preferredHandheldCount) * 100)}%`);
  }
  if (bucket.preferences?.length) {
    lines.push('- Reglas explícitas del director para este género:');
    for (const p of bucket.preferences) lines.push(`  * ${p}`);
  }
  if (bucket.corrections?.length) {
    lines.push('- Últimas correcciones manuales que hizo el director en este género:');
    for (const c of bucket.corrections.slice(-5)) {
      lines.push(`  * [${c.date}] ${c.changes.join('; ')}`);
    }
  }
  return lines.join('\n');
}

// =========================================================================
// REGISTRO PERSISTENTE DE ACTIVOS 3D COMPLEJOS (WISHLIST)
// =========================================================================

export function loadAssetWishlist() {
  try {
    const raw = localStorage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAssetWishlist(list) {
  try {
    localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn('No se pudo guardar wishlist en localStorage:', err);
  }
  return list;
}

export function addWishlistAssets(existingList, missingAssets, { genre = '', projectTitle = '' } = {}) {
  const list = Array.isArray(existingList) ? [...existingList] : [];
  if (!Array.isArray(missingAssets) || missingAssets.length === 0) return list;

  for (const item of missingAssets) {
    if (!item || !item.name) continue;
    const norm = item.name.trim().toLowerCase();
    const exists = list.some((x) => x.name.trim().toLowerCase() === norm && x.status !== 'done');
    if (exists) continue;
    list.unshift({
      id: `wish_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: item.name.trim(),
      complexity: item.complexity || 'complex',
      suggestion: item.suggestion || '',
      shotIndex: item.shotIndex || null,
      genre,
      projectTitle,
      status: 'pending',
      createdAt: new Date().toISOString().slice(0, 10),
    });
  }
  if (list.length > 50) list.length = 50;
  return saveAssetWishlist(list);
}

/**
 * Fallback local para el Paso 1 (Idea -> Guion Narrativo editable en bloques).
 */
export function generateLocalScriptFromIdea(idea, genre = 'ciencia_datos', durationSec = 45) {
  const numShots = durationSec <= 30 ? 5 : durationSec >= 60 ? 9 : 7;
  const perShot = Math.round((durationSec / numShots) * 10) / 10;
  const cleanIdea = (idea || 'Una historia sorprendente').trim();
  const blocks = [
    `[Toma 1 · ${perShot}s] ¿Alguna vez te preguntaste el verdadero origen de ${cleanIdea}?`,
    `[Toma 2 · ${perShot}s] Aunque parece algo cotidiano, detrás se esconde una historia inesperada.`,
    `[Toma 3 · ${perShot}s] Todo comenzó en un escenario silencioso donde nadie imaginaba lo que pasaría.`,
    `[Toma 4 · ${perShot}s] Un pequeño detalle cambió por completo la forma en que lo vemos hoy.`,
    `[Toma 5 · ${perShot}s] Al observarlo de cerca, cada pieza encaja como un mecanismo perfecto.`,
  ];
  if (numShots >= 7) {
    blocks.push(`[Toma 6 · ${perShot}s] Con el paso del tiempo, este fenómeno transformó todo a su alrededor.`);
    blocks.push(`[Toma 7 · ${perShot}s] Y ahora, cada vez que mires este paisaje, recordarás por qué ocurrió.`);
  }
  if (numShots >= 9) {
    blocks.push(`[Toma 8 · ${perShot}s] Lo más fascinante es que todavía hoy sigue ocurriendo frente a nosotros.`);
    blocks.push(`[Toma 9 · ${perShot}s] ¿Qué otra historia te gustaría descubrir en el próximo episodio?`);
  }
  return {
    title: cleanIdea.slice(0, 60),
    genre,
    durationSec,
    scriptText: blocks.join('\n\n'),
  };
}

/**
 * Fallback local para el Paso 2 (Guion Narrativo -> Storyboard Multi-Toma 9:16).
 */
export function generateLocalStoryboardFromScript(scriptText, genre = 'ciencia_datos', memory = null) {
  const lines = (scriptText || '')
    .split(/\n+/)
    .map((l) => l.replace(/^\[Toma\s*\d+[^\]]*\]\s*/i, '').trim())
    .filter(Boolean);
  const blocks = lines.length > 0 ? lines : [scriptText || 'Escena introductoria'];
  const genreInfo = STUDIO_GENRES.find((g) => g.id === genre) || STUDIO_GENRES[0];
  const baseRecipe = generateLocalRecipeFromScript(scriptText, memory);

  const camTemplates = [
    { pos: [14, 11, 18], target: [0, 3, -3], motion: 'aerial', dir: 1, fov: 50 },
    { pos: [9, 5.5, 13], target: [0, 2.8, -3], motion: 'dolly', dir: -1, fov: 44 },
    { pos: [-10, 6.2, 12], target: [1, 3.0, -3], motion: 'push', dir: 1, fov: 40 },
    { pos: [6, 3.2, 10], target: [0, 3.8, -3], motion: 'crane', dir: 1, fov: 46 },
    { pos: [-12, 8.5, 15], target: [0, 2.5, -3], motion: 'orbit', dir: 1, fov: 48 },
    { pos: [11, 5.0, 14], target: [0, 3.0, -3], motion: 'pan', dir: -1, fov: 42 },
  ];

  const defaultLoc = genre === 'ciencia_datos' ? 'diorama' : baseRecipe.location;
  const shots = blocks.slice(0, 10).map((narration, i) => {
    const tpl = camTemplates[i % camTemplates.length];
    return {
      id: `shot_${i + 1}`,
      index: i + 1,
      narration,
      durationSec: 5.0,
      transition: i === 0 ? 'fade_black' : genreInfo.defaultTransition,
      location: defaultLoc,
      atmosphere: { ...baseRecipe.atmosphere },
      camera: {
        aspect: '9:16',
        fov: tpl.fov,
        position: tpl.pos,
        target: tpl.target,
        autoMotion: tpl.motion,
        motionDir: tpl.dir,
        motionSpeed: baseRecipe.camera.motionSpeed,
        handheldAmount: genre === 'terror_misterio' ? 0.25 : baseRecipe.camera.handheldAmount,
        segmentDuration: 4.5,
        keyframes: [],
      },
      props: baseRecipe.props,
    };
  });

  return {
    version: 2,
    title: blocks[0].slice(0, 56),
    genre,
    aspect: '9:16',
    script: scriptText,
    source: 'local',
    shots,
    missingAssets: (baseRecipe.missingAssets || []).map((m) => ({
      ...m,
      complexity: 'complex',
      shotIndex: 1,
    })),
  };
}

// =========================================================================
// GENERADOR LOCAL INTELIGENTE (FALLBACK SIN API KEY / PRUEBA INSTANTÁNEA)
// =========================================================================

const MISSING_CANDIDATES = [
  { regex: /\b(puente|bridge)\b/i, name: 'Puente de madera arqueado', suggestion: 'Combinar tablas curvas + barandas laterales con celPropMaterial' },
  { regex: /\b(barco|bote|velero|canoa|muelle)\b/i, name: 'Bote / Muelle de madera', suggestion: 'Casco low-poly estilizado + pilotes de madera en la orilla' },
  { regex: /\b(tren|estaci[oó]n|v[ií]as)\b/i, name: 'Estación o tren estilo Ghibli', suggestion: 'Vagón modular pintado en gouache + rieles sobre terraplén' },
  { regex: /\b(molino|windmill)\b/i, name: 'Molino de viento', suggestion: 'Torre de piedra + aspas animadas rotando con el viento' },
  { regex: /\b(personaje|ni[ñn]a|ni[ñn]o|protagonista|anciano|gato|perro|zorro)\b/i, name: 'Personaje / Criatura animada', suggestion: 'Importar .glb desde Drive o generar modelo externo y estilizarlo a Ghibli' },
  { regex: /\b(auto|camioneta|bicicleta|moto|carreta)\b/i, name: 'Vehículo de época', suggestion: 'Importar .glb desde Google Drive y aplicar cel-shader + trazos' },
  { regex: /\b(fogata|hoguera|fuego|campamento|carpa)\b/i, name: 'Fogata / Campamento', suggestion: 'Troncos cruzados + luz cálida parpadeante + carpa de lona' },
  { regex: /\b(mercado|puesto|feria|plaza|fuente)\b/i, name: 'Puesto de mercado / Fuente', suggestion: 'Toldo de tela rayada + cajas de madera o fuente circular de piedra' },
];

export function generateLocalRecipeFromScript(scriptText, memory = null) {
  const txt = (scriptText || '').toLowerCase();

  // 1. Locación
  let location = 'island';
  if (/(isla|mar|playa|costa|colina|oceano|oc[eé]ano|acantilado)/.test(txt)) location = 'island';
  else if (/(set|vac[ií]o|estudio|prado)/.test(txt)) location = 'clean';
  else if (/(diorama|explica|ciencia|dato|historia)/.test(txt)) location = 'diorama';

  // 2. Iluminación (0=Tarde, 1=Atardecer/Ocaso, 2=Mediodía, 3=Noche)
  let lightingIndex = 0; // Tarde
  if (/(noche|luna|estrellas|nocturn|medianoche|oscuro)/.test(txt)) lightingIndex = 3;
  else if (/(atardecer|ocaso|crep[uú]sculo|dorado|puesta de sol)/.test(txt)) lightingIndex = 1;
  else if (/(mediod[ií]a|soleado|verano intenso|sol alto)/.test(txt)) lightingIndex = 2;

  // 3. Clima
  const isSnowy = /(nieve|nevado|invierno|ventisca|helad)/.test(txt);
  const isStorm = /(tormenta|rayo|rel[aá]mpago|tempestad|lluvia fuerte)/.test(txt);
  const isRain = isStorm || /(lluvia|lloviendo|chubasco|h[uú]medo|posas|charcos)/.test(txt);
  const isFoggy = /(niebla|neblina|bruma|misterios)/.test(txt);
  const isWindy = isStorm || /(viento|vendaval|ventisca|r[aá]faga)/.test(txt);

  const weather = isStorm ? 0.95 : isRain ? 0.82 : isSnowy ? 0.72 : isFoggy ? 0.55 : 0.32;
  const fog = isFoggy ? 0.80 : isStorm ? 0.35 : isSnowy ? 0.32 : 0.0;
  const wind = isWindy ? 0.85 : 0.20;
  const paperFilter = /(acuarela|papel|libro|cuento|pintura|nost[aá]lgic|ghibli)/.test(txt);

  // 4. Movimiento de cámara (respetando promedios aprendidos en memoria)
  let autoMotion = 'dolly';
  if (/(a[eé]reo|drone|desde arriba|panor[aá]mica alta)/.test(txt)) autoMotion = 'aerial';
  else if (/([oó]rbita|girando|alrededor|360)/.test(txt)) autoMotion = 'orbit';
  else if (/(acerc|zoom|dolly in|alej|retroced)/.test(txt)) autoMotion = 'push';
  else if (/(gr[uú]a|sube|subiendo|baja|bajando|eleva)/.test(txt)) autoMotion = 'crane';
  else if (/(paneo|panor[aá]mica|tr[ií]pode|barre)/.test(txt)) autoMotion = 'pan';
  else if (/(fija|est[aá]tica|quiet)/.test(txt)) autoMotion = 'none';

  let motionDir = 1;
  if (/(izquierda|aleja|retroced|baja|descend)/.test(txt)) motionDir = -1;

  const stats = memory?.stats || {};
  let motionSpeed = stats.preferredSpeedCount > 0
    ? round2(stats.preferredSpeedSum / stats.preferredSpeedCount)
    : 0.8;
  if (/(muy lento|pausad|calma|contemplativ|suave)/.test(txt)) motionSpeed = 0.45;
  else if (/(r[aá]pid|din[aá]mic|acci[oó]n|persecuci[oó]n)/.test(txt)) motionSpeed = 1.8;

  const fov = stats.preferredFovCount > 0
    ? Math.round(stats.preferredFovSum / stats.preferredFovCount)
    : 48;

  const handheldAmount = stats.preferredHandheldCount > 0
    ? round2(stats.preferredHandheldSum / stats.preferredHandheldCount)
    : (/(c[aá]mara en mano|handheld|documental|tensi[oó]n)/.test(txt) ? 0.35 : 0.0);

  // 5. Props según guion (alrededor del centro del set)
  const props = [];
  const baseX = location === 'island' ? 6 : 0;
  const baseZ = location === 'island' ? 4 : 0;

  if (/(caba[ñn]a|casita|casa|hogar|aldea|pueblo)/.test(txt)) {
    props.push({ type: isSnowy ? 'snowy_townhouse' : 'coastal_house', x: baseX, z: baseZ - 4, rotDeg: 20, scale: 1.0 });
  }
  if (/(torre|mirador|castillo|faro)/.test(txt)) {
    props.push({ type: 'tower_house', x: baseX + 9, z: baseZ - 9, rotDeg: -25, scale: 1.0 });
  }
  if (/(granero|establo|granja|campo|porche)/.test(txt)) {
    props.push({ type: 'porch_house', x: baseX - 10, z: baseZ - 7, rotDeg: 35, scale: 1.0 });
  }
  if (/(cobertizo|taller|bodega|le[ñn]a)/.test(txt)) {
    props.push({ type: 'shed', x: baseX - 7, z: baseZ + 2, rotDeg: 65, scale: 1.0 });
  }
  if (/(molino)/.test(txt)) {
    props.push({ type: 'snowy_watermill', x: baseX + 10, z: baseZ - 4, rotDeg: -15, scale: 1.0 });
  }
  if (/(pasadizo|balc[oó]n|pasarela|sendero de madera)/.test(txt)) {
    props.push({ type: 'wooden_walkway', x: baseX + 5.5, z: baseZ + 2.5, rotDeg: 15, scale: 1.0 });
  }
  if (/(pino|pinos|bosque|monta[ñn]a|sur)/.test(txt) || props.length === 0) {
    props.push({ type: 'pine', x: baseX - 9, z: baseZ - 12, rotDeg: 10, scale: 1.1 });
    props.push({ type: 'pine', x: baseX + 11, z: baseZ - 11, rotDeg: 120, scale: 0.95 });
  }
  if (/(palmera|playa|tropical|costa)/.test(txt)) {
    props.push({ type: 'palm', x: baseX + 8, z: baseZ + 6, rotDeg: 40, scale: 1.05 });
  }
  if (/([aá]rbol|[aá]rboles|parque|jard[ií]n|verano)/.test(txt)) {
    props.push({ type: 'tree', x: baseX - 11, z: baseZ + 5, rotDeg: 0, scale: 1.0 });
  }
  if (/(farol|l[aá]mpara|luz|noche|camino)/.test(txt) || lightingIndex === 3) {
    props.push({ type: 'lamp', x: baseX + 4, z: baseZ + 4, rotDeg: 0, scale: 1.0 });
  }
  if (/(banca|banco|descans|sentar|mirar)/.test(txt)) {
    props.push({ type: 'bench', x: baseX + 2, z: baseZ + 5, rotDeg: 180, scale: 1.0 });
  }
  if (/(p[aá]jaro|aves|gaviota|cielo|volando)/.test(txt)) {
    props.push({ type: 'birds', x: baseX, z: baseZ - 6, rotDeg: 0, scale: 1.0 });
  }

  // 6. Recursos 3D faltantes detectados en el guion
  const missingAssets = [];
  for (const cand of MISSING_CANDIDATES) {
    if (cand.regex.test(txt)) {
      missingAssets.push({ name: cand.name, suggestion: cand.suggestion });
    }
  }

  return {
    version: 1,
    title: 'Escena generada desde guion',
    script: scriptText,
    source: 'local',
    location,
    atmosphere: {
      lightingIndex,
      lightingName: LIGHTING_NAMES[lightingIndex],
      weather,
      fog,
      wind,
      isSnowy,
      paperFilter,
    },
    camera: {
      aspect: '16:9',
      fov,
      position: [baseX + 12, 9.5, baseZ + 17],
      target: [baseX, 3.2, baseZ - 3],
      autoMotion,
      motionDir,
      motionSpeed,
      handheldAmount,
      segmentDuration: 4.5,
      keyframes: [],
    },
    props,
    missingAssets,
  };
}
