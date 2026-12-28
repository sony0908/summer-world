import './sketch3d.css';
import * as THREE from 'three';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import { Guide3DManager } from './sketch3d/Guide3DManager.js';
import { Stroke3DManager } from './sketch3d/Stroke3DManager.js';

const DARK_MODE_KEY = 'sketch3d_dark_mode_v1';
const PRESETS_KEY = 'feather_web_brush_presets_v1';

// =========================================================================
// 1. LIENZO 3D FIEL A FEATHER 3D (BLOQUE 1 + BLOQUE 2)
// =========================================================================
const stageEl = document.getElementById('sketch-stage');
const overlay2D = document.getElementById('sketch-overlay-2d');
const toastEl = document.getElementById('sk-toast');
const versionEl = document.getElementById('sk-version');
const fpsPillEl = document.getElementById('sk-fps-pill');
const btnLiteEl = document.getElementById('btn-sk-lite');
const btnDarkEl = document.getElementById('btn-sk-dark');
const brushPopover = document.getElementById('brush-popover');
const presetsPopover = document.getElementById('presets-popover');
const presetsListEl = document.getElementById('presets-list');
const penTestPopover = document.getElementById('pen-test-popover');
const btnPenTest = document.getElementById('btn-sk-pen-test');
const remoteJoystickEl = document.getElementById('remote-joystick');
const rjPadEl = document.getElementById('rj-pad');
const rjKnobEl = document.getElementById('rj-knob');

const btnGuideClose = document.getElementById('btn-guide-close');
const guideCloseLabel = document.getElementById('guide-close-label');
const guideCreateBar = document.getElementById('guide-create-bar');
const loftSubbar = document.getElementById('loft-subbar');
const loftCountLbl = document.getElementById('loft-count-lbl');
const slLoftTension = document.getElementById('sl-loft-tension');
const primSubbar = document.getElementById('prim-subbar');
const slPrimSize = document.getElementById('sl-prim-size');
const modePillEl = document.getElementById('sketch-mode-pill');
const btnToolEraser = document.getElementById('btn-tool-eraser');

if (versionEl) {
  const tag = typeof __STUDIO_BUILD__ !== 'undefined' ? __STUDIO_BUILD__ : 'dev';
  versionEl.textContent = `Feather Web ${tag} · Ctrl+Shift+R`;
}

let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1900);
}

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
stageEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#eceae4');

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 200);
const pivot = new THREE.Vector3(0, 1.6, 0);
// Vista inicial completamente nivelada (Frontal 0°, sin inclinación hacia abajo)
camera.position.set(0, 1.6, 9.5);
camera.lookAt(pivot);

// Iluminación limpia para que el material "Sombreado (Shaded)" luzca con volumen 3D
const hemiLight = new THREE.HemisphereLight(0xfffaf2, 0xcabca8, 1.05);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xfff5e4, 1.1);
dirLight.position.set(6, 11, 8);
scene.add(dirLight);
const rimLight = new THREE.DirectionalLight(0xd9ecff, 0.45);
rimLight.position.set(-7, 5, -6);
scene.add(rimLight);

let floorGrid = null;
function rebuildFloorGrid(isDark) {
  if (floorGrid) {
    scene.remove(floorGrid);
    floorGrid.geometry?.dispose?.();
    floorGrid.material?.dispose?.();
  }
  floorGrid = new THREE.GridHelper(
    14,
    14,
    isDark ? 0x3b404b : 0xc2bfb7,
    isDark ? 0x2a2d35 : 0xdcd9d1
  );
  floorGrid.position.y = 0;
  floorGrid.material.transparent = true;
  floorGrid.material.opacity = isDark ? 0.52 : 0.45;
  scene.add(floorGrid);
}
rebuildFloorGrid(false);

// =========================================================================
// 2. MODO LIVIANO (SURFACE PRO 6 / INTEL UHD 620 — 0.58x)
// =========================================================================
const liteMode = new LiteModeManager({
  renderer,
  sunLight: dirLight,
  onResize: () => renderer.setSize(window.innerWidth, window.innerHeight),
});
if (liteMode.autoDetected) liteMode.setEnabled(true);
btnLiteEl?.classList.toggle('active', liteMode.enabled);
btnLiteEl?.addEventListener('click', () => {
  liteMode.setEnabled(!liteMode.enabled);
  btnLiteEl.classList.toggle('active', liteMode.enabled);
  showToast(liteMode.enabled ? 'Modo liviano ON (0.58×)' : 'Modo liviano OFF');
});

// =========================================================================
// 3. GUÍA 3D + TRAZOS + ESTADOS DE PASO 1 (DRAW / LOFT / PRIMITIVE) Y PASO 2
// =========================================================================
const guideManager = new Guide3DManager(scene);
const strokeManager = new Stroke3DManager(scene, overlay2D, guideManager);
strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);
strokeManager.onHoldClean((msg) => showToast(msg));

let guideCreateMode = 'draw'; // 'draw' | 'loft' | 'primitive' | 'select'
let loftSelectedIds = [];
let selectedPrimitive = 'cube';
let selectedView = 'front'; // 'front' | 'side' | 'top' | 'guide'

let activeTool = 'draw'; // 'draw' | 'eraser' | 'select' | 'bend'
let eraserMode = 'erase'; // 'erase' (parcial) | 'vacuum' (aspiradora completa)
let eyedropperActive = false;
let selectedGroupId = null;

const rjGroupsListEl = document.getElementById('rj-groups-list');

function renderGroupsList() {
  if (!rjGroupsListEl) return;
  const groups = strokeManager.getGroupsSummary();
  rjGroupsListEl.innerHTML = '';
  if (groups.length === 0) {
    rjGroupsListEl.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:4px 2px;">Sin grupos aún</div>';
    return;
  }
  groups.forEach((g, idx) => {
    const row = document.createElement('div');
    row.className = 'rj-group-item' + (g.groupId === selectedGroupId ? ' active' : '') + (!g.visible ? ' is-hidden' : '');
    row.innerHTML = `
      <span style="display:inline-flex;align-items:center;gap:6px;">
        <span class="preset-swatch" style="background:${g.color}"></span>
        <span>Grupo ${idx + 1} <small style="opacity:0.7">(${g.count})</small></span>
      </span>
      <button type="button" class="mini-btn" data-vis="${g.groupId}" title="Mostrar / Ocultar grupo">${g.visible ? '👁' : '🙈'}</button>
    `;
    row.addEventListener('click', (e) => {
      const visBtn = e.target.closest('[data-vis]');
      if (visBtn) {
        strokeManager.toggleGroupVisibility(g.groupId);
        renderGroupsList();
        return;
      }
      setSelectedGroup(g.groupId);
      showToast(`Grupo ${idx + 1} seleccionado`);
    });
    rjGroupsListEl.appendChild(row);
  });
}

strokeManager.onChange(() => {
  if (selectedGroupId !== null) renderGroupsList();
});

function setSelectedGroup(groupId) {
  selectedGroupId = groupId;
  strokeManager.setSelectedGroupHighlight(selectedGroupId);
  remoteJoystickEl?.classList.toggle('hidden', selectedGroupId === null);
  if (selectedGroupId !== null) renderGroupsList();
}

function autoSelectLatestGroupIfNeeded() {
  if (selectedGroupId !== null) return;
  if (strokeManager.strokes.length > 0) {
    const last = strokeManager.strokes[strokeManager.strokes.length - 1];
    setSelectedGroup(last.groupId);
    showToast('Último grupo seleccionado · Arrastra con el lápiz o usa el control abajo a la derecha');
  } else {
    showToast('Dibuja algún trazo primero para poder moverlo');
  }
}

function clearLoftSelection() {
  loftSelectedIds = [];
  strokeManager.setLoftHighlightIds(new Set());
  guideManager.clearPreview();
  if (loftCountLbl) loftCountLbl.textContent = 'Loft · Toca 2+ trazos (0)';
}

function updateLoftPreview() {
  const idSet = new Set(loftSelectedIds);
  strokeManager.setLoftHighlightIds(idSet);
  if (loftCountLbl) loftCountLbl.textContent = `Loft · Toca 2+ trazos (${loftSelectedIds.length})`;
  if (loftSelectedIds.length >= 2) {
    const curves = loftSelectedIds
      .map((id) => strokeManager.strokes.find((s) => s.id === id))
      .filter(Boolean)
      .map((s) => strokeManager.getStrokeWorldPoints(s));
    const tension = Number(slLoftTension?.value ?? 0.5);
    guideManager.buildLoftPreview(curves, tension, true);
  } else {
    guideManager.clearPreview();
  }
}

function updatePrimitivePreview() {
  const center = strokeManager.getDrawingCenter(pivot);
  const size = Number(slPrimSize?.value ?? 1.6);
  guideManager.buildPrimitiveGuide(selectedPrimitive, center, size, true);
}

function setGuideCreateMode(mode) {
  guideCreateMode = mode;
  document.querySelectorAll('[data-guide-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.guideMode === guideCreateMode);
  });
  loftSubbar?.classList.toggle('hidden', guideManager.hasGuide || guideCreateMode !== 'loft');
  primSubbar?.classList.toggle('hidden', guideManager.hasGuide || guideCreateMode !== 'primitive');

  if (guideCreateMode !== 'loft') clearLoftSelection();
  if (guideCreateMode !== 'primitive') guideManager.clearPreview();
  if (guideCreateMode !== 'select') setSelectedGroup(null);

  if (guideCreateMode === 'loft') {
    if (strokeManager.strokes.length < 2) {
      showToast('Dibuja al menos 2 curvas primero para unirlas con Loft');
    } else {
      showToast('Toca 2 o más trazos en orden y pulsa Listo');
    }
  } else if (guideCreateMode === 'primitive') {
    updatePrimitivePreview();
  } else if (guideCreateMode === 'select') {
    autoSelectLatestGroupIfNeeded();
  }
}

const btnViewGuide = document.getElementById('btn-view-guide');

function syncGuideUI() {
  const hasGuide = guideManager.hasGuide;
  btnGuideClose?.classList.toggle('hidden', !hasGuide);
  btnViewGuide?.classList.toggle('hidden', !hasGuide);
  guideCreateBar?.classList.toggle('hidden', hasGuide);
  modePillEl?.classList.toggle('hidden', !hasGuide);
  loftSubbar?.classList.toggle('hidden', hasGuide || guideCreateMode !== 'loft');
  primSubbar?.classList.toggle('hidden', hasGuide || guideCreateMode !== 'primitive');

  if (!hasGuide && selectedView === 'guide') {
    setSelectedView('front', { animate: false, silent: true });
  }
  if (!hasGuide && activeTool === 'bend') {
    setActiveTool('draw');
  }
  if (guideCloseLabel) {
    guideCloseLabel.textContent = 'Guía 3D';
  }
}
strokeManager.onGuideStateChange(() => syncGuideUI());

document.querySelectorAll('[data-guide-mode]').forEach((btn) => {
  btn.addEventListener('click', () => setGuideCreateMode(btn.dataset.guideMode));
});

slLoftTension?.addEventListener('input', () => {
  if (guideCreateMode === 'loft') updateLoftPreview();
});
document.getElementById('btn-loft-done')?.addEventListener('click', () => {
  if (loftSelectedIds.length < 2 || !guideManager.previewGuide) {
    showToast('Selecciona al menos 2 curvas para crear el Loft');
    return;
  }
  strokeManager.setLoftHighlightIds(new Set());
  loftSelectedIds = [];
  const g = guideManager.confirmPreviewAsActive();
  if (g) {
    strokeManager.recordGuideCreate(g);
    guideCreateMode = 'draw';
    showToast('Guía Loft lista · Dibuja encima');
  }
  syncGuideUI();
});
document.getElementById('btn-loft-cancel')?.addEventListener('click', () => {
  clearLoftSelection();
  setGuideCreateMode('draw');
});

document.querySelectorAll('.prim-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedPrimitive = btn.dataset.prim || 'sphere';
    document.querySelectorAll('.prim-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updatePrimitivePreview();
  });
});
slPrimSize?.addEventListener('input', () => {
  if (guideCreateMode === 'primitive') updatePrimitivePreview();
});
document.getElementById('btn-prim-done')?.addEventListener('click', () => {
  if (!guideManager.previewGuide) updatePrimitivePreview();
  const g = guideManager.confirmPreviewAsActive();
  if (g) {
    strokeManager.recordGuideCreate(g);
    guideCreateMode = 'draw';
    showToast('Guía Primitiva lista · Dibuja sobre ella');
  }
  syncGuideUI();
});
document.getElementById('btn-prim-cancel')?.addEventListener('click', () => {
  guideManager.clearPreview();
  setGuideCreateMode('draw');
});

// =========================================================================
// 4. MODO OSCURO + HERRAMIENTAS DE PASO 2 (DIBUJAR / ERASE-VACUUM / SELECT / BEND)
// =========================================================================
let isDarkMode = false;
function setDarkMode(dark, { silent = false } = {}) {
  isDarkMode = Boolean(dark);
  document.body.classList.toggle('dark-canvas', isDarkMode);
  scene.background.set(isDarkMode ? '#191b1f' : '#eceae4');
  rebuildFloorGrid(isDarkMode);
  guideManager.setDarkMode(isDarkMode);
  strokeManager.darkMode = isDarkMode;
  btnDarkEl?.classList.toggle('active', isDarkMode);
  if (btnDarkEl) btnDarkEl.textContent = isDarkMode ? '☀' : '🌙';
  if (isDarkMode && strokeManager.color.toLowerCase() === '#2b241d') setBrushColor('#e8e2d5');
  else if (!isDarkMode && strokeManager.color.toLowerCase() === '#e8e2d5') setBrushColor('#2b241d');
  try { localStorage.setItem(DARK_MODE_KEY, isDarkMode ? '1' : '0'); } catch { /* ignore */ }
  if (!silent) showToast(isDarkMode ? 'Modo oscuro 🌙' : 'Modo claro ☀');
}
btnDarkEl?.addEventListener('click', () => setDarkMode(!isDarkMode));

function setActiveTool(tool) {
  // En Feather: volver a tocar el Borrador alterna entre Erase (parcial) y Vacuum (aspiradora)
  if (tool === 'eraser' && activeTool === 'eraser') {
    eraserMode = eraserMode === 'erase' ? 'vacuum' : 'erase';
    if (btnToolEraser) btnToolEraser.textContent = eraserMode === 'vacuum' ? '🌀' : '🧹';
    showToast(eraserMode === 'vacuum' ? 'Vacuum ON 🌀 (borra trazos enteros)' : 'Borrador parcial 🧹');
    return;
  }

  activeTool = tool;
  eyedropperActive = false;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === activeTool);
  });

  if (activeTool === 'select') {
    autoSelectLatestGroupIfNeeded();
  } else {
    setSelectedGroup(null);
  }
  if (activeTool === 'bend' && guideManager.hasGuide) {
    if (guideManager.activeGuide?.kind !== 'extrude') {
      showToast('Doblar solo aplica a Guías 3D extruidas');
    } else {
      showToast('Arrastra arriba/abajo para doblar la Guía 3D');
    }
  }
}

document.querySelectorAll('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => setActiveTool(btn.dataset.tool));
});

// =========================================================================
// 5. BOTÓN × DE GUÍA 3D (TOQUE = CERRAR · ←→ = OPACIDAD · ↑ = GUARDAR)
// =========================================================================
let gcDown = false;
let gcStartX = 0;
let gcStartY = 0;
let gcStartOpacity = 0.22;
let gcMode = 'tap';

btnGuideClose?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  gcDown = true;
  gcStartX = e.clientX;
  gcStartY = e.clientY;
  gcStartOpacity = guideManager.guideOpacity;
  gcMode = 'tap';
  try { btnGuideClose.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

btnGuideClose?.addEventListener('pointermove', (e) => {
  if (!gcDown || !guideManager.hasGuide) return;
  const dx = e.clientX - gcStartX;
  const dy = e.clientY - gcStartY;

  if (gcMode === 'tap') {
    if (dy < -24 && Math.abs(dy) > Math.abs(dx)) {
      gcMode = 'save';
      if (guideCloseLabel) guideCloseLabel.textContent = 'Soltar para guardar ↑';
    } else if (Math.abs(dx) > 12) {
      gcMode = 'opacity';
    }
  }

  if (gcMode === 'opacity') {
    const nextOp = THREE.MathUtils.clamp(gcStartOpacity + dx / 220, 0, 0.68);
    guideManager.setOpacity(nextOp);
    if (guideCloseLabel) guideCloseLabel.textContent = `Opacidad ${Math.round((nextOp / 0.68) * 100)}%`;
  }
});

const endGuideCloseGesture = () => {
  if (!gcDown) return;
  gcDown = false;
  if (gcMode === 'tap') {
    const closed = guideManager.closeGuide();
    if (closed) {
      strokeManager.recordGuideClose(closed);
      setGuideCreateMode('draw');
      showToast('Guía cerrada · Crea la siguiente Guía 3D');
    }
  } else if (gcMode === 'save') {
    const saved = guideManager.saveCurrentGuide();
    if (saved) showToast(`Guía guardada (${guideManager.savedGuides.length})`);
    if (guideCloseLabel) guideCloseLabel.textContent = 'Guía 3D';
  } else if (gcMode === 'opacity') {
    if (guideCloseLabel) guideCloseLabel.textContent = 'Guía 3D';
  }
  syncGuideUI();
};

btnGuideClose?.addEventListener('pointerup', endGuideCloseGesture);
btnGuideClose?.addEventListener('pointercancel', endGuideCloseGesture);

// =========================================================================
// 6. BARRA IZQUIERDA: COLOR, PINCELES, MATERIAL, ESTABILIZADOR, CUENTAGOTAS Y PRESETS
// =========================================================================
const btnColorDot = document.getElementById('btn-sk-color');
const inpColor = document.getElementById('inp-sk-color');
const slWidth = document.getElementById('sl-sk-width');
const valWidth = document.getElementById('val-sk-width');
const slOpacity = document.getElementById('sl-sk-opacity');
const valOpacity = document.getElementById('val-sk-opacity');
const slStab = document.getElementById('sl-sk-stab');
const valStab = document.getElementById('val-sk-stab');

function setBrushColor(hex) {
  strokeManager.color = hex;
  if (btnColorDot) btnColorDot.style.background = hex;
  if (inpColor) inpColor.value = hex;
  document.querySelectorAll('#sk-swatches .swatch').forEach((b) => {
    b.classList.toggle('active', b.dataset.color?.toLowerCase() === hex.toLowerCase());
  });
}

function setBrushType(brush) {
  strokeManager.brushType = brush;
  document.querySelectorAll('#brush-type-row [data-brush]').forEach((b) => {
    b.classList.toggle('active', b.dataset.brush === brush);
  });
  const drawBtn = document.querySelector('[data-tool="draw"]');
  if (drawBtn) {
    drawBtn.textContent = brush === 'flat' ? '🎨' : brush === 'tube' ? '◉' : '✒';
  }
}

function setMaterialMode(mat) {
  strokeManager.materialMode = mat;
  document.querySelectorAll('#mat-mode-row [data-mat]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mat === mat);
  });
}

btnColorDot?.addEventListener('click', () => {
  presetsPopover?.classList.add('hidden');
  brushPopover?.classList.toggle('hidden');
});

document.getElementById('btn-presets-toggle')?.addEventListener('click', () => {
  brushPopover?.classList.add('hidden');
  presetsPopover?.classList.toggle('hidden');
});

document.getElementById('btn-eyedropper')?.addEventListener('click', () => {
  eyedropperActive = true;
  brushPopover?.classList.add('hidden');
  showToast('Cuentagotas activo 💧 · Toca un trazo para copiar su color');
});

document.querySelectorAll('#sk-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    setBrushColor(btn.dataset.color);
  });
});
inpColor?.addEventListener('input', (e) => setBrushColor(e.target.value));

document.querySelectorAll('#brush-type-row [data-brush]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setBrushType(btn.dataset.brush);
    if (guideManager.hasGuide) setActiveTool('draw');
  });
});

document.querySelectorAll('#mat-mode-row [data-mat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setMaterialMode(btn.dataset.mat);
    showToast(btn.dataset.mat === 'shaded' ? 'Material Sombreado ☀' : 'Material Plano ◻');
  });
});

slWidth?.addEventListener('input', (e) => {
  const v = Number(e.target.value) || 0.032;
  strokeManager.baseWidth = v;
  if (valWidth) valWidth.textContent = String(Math.round(v * 1000));
});

slOpacity?.addEventListener('input', (e) => {
  const v = Number(e.target.value) || 1;
  strokeManager.opacity = v;
  if (valOpacity) valOpacity.textContent = `${Math.round(v * 100)}%`;
});

slStab?.addEventListener('input', (e) => {
  const v = Number(e.target.value) || 0;
  strokeManager.stabilizer = v;
  if (valStab) valStab.textContent = `${Math.round(v * 100)}%`;
});

// Presets de pincel guardables (fiel a Feather 3D)
const DEFAULT_PRESETS = [
  { name: 'Tinta grafito', brush: 'ink', mat: 'unlit', color: '#2b241d', width: 0.028, opacity: 1.0 },
  { name: 'Acuarela tejado', brush: 'flat', mat: 'shaded', color: '#5d8ea8', width: 0.055, opacity: 0.85 },
  { name: 'Tubo 3D madera', brush: 'tube', mat: 'shaded', color: '#c9965b', width: 0.045, opacity: 1.0 },
];

let brushPresets = [...DEFAULT_PRESETS];
try {
  const saved = JSON.parse(localStorage.getItem(PRESETS_KEY) || 'null');
  if (Array.isArray(saved) && saved.length > 0) brushPresets = saved;
} catch { /* ignore */ }

function savePresetsStorage() {
  try { localStorage.setItem(PRESETS_KEY, JSON.stringify(brushPresets)); } catch { /* ignore */ }
}

function renderPresets() {
  if (!presetsListEl) return;
  presetsListEl.innerHTML = '';
  brushPresets.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = 'preset-item';
    const icon = p.brush === 'flat' ? '🎨' : p.brush === 'tube' ? '◉' : '✒';
    row.innerHTML = `
      <span style="display:inline-flex;align-items:center;gap:6px;">
        <span class="preset-swatch" style="background:${p.color}"></span>
        <span>${icon} ${p.name}</span>
      </span>
      <button type="button" class="mini-btn" data-del="${idx}" title="Borrar preset">×</button>
    `;
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) {
        brushPresets.splice(idx, 1);
        savePresetsStorage();
        renderPresets();
        return;
      }
      setBrushColor(p.color);
      setBrushType(p.brush);
      setMaterialMode(p.mat || 'shaded');
      strokeManager.baseWidth = p.width;
      strokeManager.opacity = p.opacity;
      if (slWidth) slWidth.value = String(p.width);
      if (valWidth) valWidth.textContent = String(Math.round(p.width * 1000));
      if (slOpacity) slOpacity.value = String(p.opacity);
      if (valOpacity) valOpacity.textContent = `${Math.round(p.opacity * 100)}%`;
      presetsPopover?.classList.add('hidden');
      showToast(`Preset: ${p.name}`);
    });
    presetsListEl.appendChild(row);
  });
}
renderPresets();

document.getElementById('btn-preset-add')?.addEventListener('click', () => {
  const label = strokeManager.brushType === 'flat' ? 'Acuarela' : strokeManager.brushType === 'tube' ? 'Tubo 3D' : 'Tinta';
  brushPresets.unshift({
    name: `${label} ${Math.round(strokeManager.baseWidth * 1000)}`,
    brush: strokeManager.brushType,
    mat: strokeManager.materialMode,
    color: strokeManager.color,
    width: strokeManager.baseWidth,
    opacity: strokeManager.opacity,
  });
  savePresetsStorage();
  renderPresets();
  showToast('Preset guardado ✓');
});

document.getElementById('btn-sk-mirror')?.addEventListener('click', (e) => {
  strokeManager.mirrorX = !strokeManager.mirrorX;
  e.currentTarget.classList.toggle('active', strokeManager.mirrorX);
  showToast(strokeManager.mirrorX ? 'Espejo ON 🪞' : 'Espejo OFF');
});

document.getElementById('btn-sk-undo')?.addEventListener('click', () => {
  if (strokeManager.undo()) showToast('Deshacer');
});
document.getElementById('btn-sk-redo')?.addEventListener('click', () => {
  if (strokeManager.redo()) showToast('Rehacer');
});

document.getElementById('btn-sk-clear')?.addEventListener('click', () => {
  setSelectedGroup(null);
  clearLoftSelection();
  strokeManager.clearAll();
  guideManager.clearAll();
  setGuideCreateMode('draw');
  syncGuideUI();
  showToast('Lienzo en blanco');
});

document.getElementById('btn-sk-reset-cam')?.addEventListener('click', () => {
  goToSelectedView(selectedView);
});

// =========================================================================
// 7. CONTROL REMOTO JOYSTICK EN EL BORDE (MOVER / ROTAR / ESCALAR GRUPO)
// =========================================================================
document.getElementById('btn-rj-close')?.addEventListener('click', () => setSelectedGroup(null));
document.getElementById('btn-rj-new-group')?.addEventListener('click', () => {
  strokeManager.startNewGroup();
  showToast('Nuevo grupo activo · tus próximos trazos irán separados');
});
document.getElementById('btn-rj-dup')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  const newId = strokeManager.duplicateGroup(selectedGroupId);
  if (newId != null) {
    setSelectedGroup(newId);
    showToast('Grupo duplicado ✓');
  }
});
document.getElementById('btn-rj-del')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  if (strokeManager.deleteGroup(selectedGroupId)) {
    const remaining = strokeManager.getGroupsSummary();
    setSelectedGroup(remaining.length > 0 ? remaining[remaining.length - 1].groupId : null);
    showToast('Grupo borrado (Ctrl+Z / 2 dedos para deshacer)');
  }
});
document.getElementById('btn-rj-zf')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { dz: -0.25 });
});
document.getElementById('btn-rj-zb')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { dz: 0.25 });
});
document.getElementById('btn-rj-rotl')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { rotY: -Math.PI / 18 });
});
document.getElementById('btn-rj-rotr')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { rotY: Math.PI / 18 });
});
document.getElementById('btn-rj-sm')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { scaleFactor: 0.92 });
});
document.getElementById('btn-rj-lg')?.addEventListener('click', () => {
  if (selectedGroupId != null) strokeManager.transformGroup(selectedGroupId, { scaleFactor: 1.09 });
});

let rjDragging = false;
let rjLastX = 0;
let rjLastY = 0;
rjPadEl?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  rjDragging = true;
  rjLastX = e.clientX;
  rjLastY = e.clientY;
  try { rjPadEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});
rjPadEl?.addEventListener('pointermove', (e) => {
  if (!rjDragging || selectedGroupId == null) return;
  const dx = e.clientX - rjLastX;
  const dy = e.clientY - rjLastY;
  rjLastX = e.clientX;
  rjLastY = e.clientY;
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
  const move = right.multiplyScalar(dx * 0.015).add(up.multiplyScalar(-dy * 0.015));
  strokeManager.transformGroup(selectedGroupId, { dx: move.x, dy: move.y, dz: move.z });

  if (rjKnobEl) {
    const rect = rjPadEl.getBoundingClientRect();
    const kx = THREE.MathUtils.clamp(((e.clientX - rect.left) / rect.width) * 100, 15, 85);
    const ky = THREE.MathUtils.clamp(((e.clientY - rect.top) / rect.height) * 100, 18, 82);
    rjKnobEl.style.left = `${kx}%`;
    rjKnobEl.style.top = `${ky}%`;
  }
});
const endRjDrag = () => {
  rjDragging = false;
  if (rjKnobEl) {
    rjKnobEl.style.left = '50%';
    rjKnobEl.style.top = '50%';
  }
};
rjPadEl?.addEventListener('pointerup', endRjDrag);
rjPadEl?.addEventListener('pointercancel', endRjDrag);

// Bloquear menú contextual al mantener presionado (Windows Ink / táctil) en joystick y controles
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

// =========================================================================
// 8. PANEL DE PRUEBA SURFACE PEN
// =========================================================================
const penTestPanel = new PenTestPanel(document.getElementById('pen-test-mount'));
let penTestOpen = false;
btnPenTest?.addEventListener('click', () => {
  penTestOpen = !penTestOpen;
  penTestPopover?.classList.toggle('hidden', !penTestOpen);
  btnPenTest.classList.toggle('active', penTestOpen);
  penTestPanel.setActive(penTestOpen);
});

try {
  if (localStorage.getItem(DARK_MODE_KEY) === '1') setDarkMode(true, { silent: true });
} catch { /* ignore */ }

syncGuideUI();

// =========================================================================
// 9. VISTAS ORTOGONALES (FRONTAL / LATERAL / ARRIBA / GUÍA) + DOBLE TOQUE
// =========================================================================
const _orbitOffset = new THREE.Vector3();
const _orbitSpherical = new THREE.Spherical();
const _panRight = new THREE.Vector3();
const _panUp = new THREE.Vector3();

let camAnim = null; // { startMs, durMs, fromPos, toPos, fromPivot, toPivot }

function getViewLabel(viewName) {
  if (viewName === 'side') return 'Vista Lateral';
  if (viewName === 'top') return 'Vista Arriba';
  if (viewName === 'guide') return 'Vista perpendicular a la Guía 3D';
  return 'Vista Frontal';
}

function goToSelectedView(viewName = selectedView, { silent = false } = {}) {
  if (viewName === 'guide') {
    const gv = guideManager.getPerpendicularView(camera);
    if (gv) {
      camAnim = {
        startMs: performance.now(),
        durMs: 240,
        fromPos: camera.position.clone(),
        toPos: gv.camPos,
        fromPivot: pivot.clone(),
        toPivot: gv.pivot,
      };
      if (!silent) showToast(`${getViewLabel('guide')} ✓`);
      return true;
    }
    // Si no hay guía abierta, volver a Frontal
    viewName = 'front';
  }

  // Calcular centro del dibujo/guía y mantener distancia cómoda
  const targetPivot = guideManager.activeGuide?.surfaceMesh
    ? new THREE.Box3().setFromObject(guideManager.activeGuide.surfaceMesh).getCenter(new THREE.Vector3())
    : strokeManager.getDrawingCenter(new THREE.Vector3(0, 1.6, 0));

  const curDist = THREE.MathUtils.clamp(camera.position.distanceTo(pivot), 4.5, 20.0);
  const toPos = targetPivot.clone();

  if (viewName === 'side') {
    // Lateral perfecta (0° inclinación)
    toPos.x += curDist;
  } else if (viewName === 'top') {
    // Desde arriba perfecta (pequeño offset en Z para evitar gimbal lock en lookAt)
    toPos.y += curDist;
    toPos.z += 0.015;
  } else {
    // Frontal perfecta (0° inclinación)
    toPos.z += curDist;
  }

  camAnim = {
    startMs: performance.now(),
    durMs: 240,
    fromPos: camera.position.clone(),
    toPos,
    fromPivot: pivot.clone(),
    toPivot: targetPivot,
  };
  if (!silent) showToast(`${getViewLabel(viewName)} ✓`);
  return true;
}

function setSelectedView(viewName, { animate = true, silent = false } = {}) {
  selectedView = viewName;
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === selectedView);
  });
  if (animate) {
    goToSelectedView(selectedView, { silent });
  }
}

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setSelectedView(btn.dataset.view || 'front', { animate: true });
  });
});

function applyOrbit(dx, dy) {
  camAnim = null;
  _orbitOffset.copy(camera.position).sub(pivot);
  _orbitSpherical.setFromVector3(_orbitOffset);
  _orbitSpherical.theta -= dx * 0.006;
  _orbitSpherical.phi = THREE.MathUtils.clamp(_orbitSpherical.phi - dy * 0.006, 0.08, Math.PI - 0.08);
  _orbitOffset.setFromSpherical(_orbitSpherical);
  camera.position.copy(pivot).add(_orbitOffset);
  camera.lookAt(pivot);
}

function applyPinchPan(scaleDelta, dx, dy) {
  camAnim = null;
  _orbitOffset.copy(camera.position).sub(pivot);
  const dist = _orbitOffset.length();
  const nextDist = THREE.MathUtils.clamp(dist / Math.max(0.5, Math.min(2, scaleDelta)), 1.6, 45);
  _orbitOffset.setLength(nextDist);
  camera.position.copy(pivot).add(_orbitOffset);

  const panScale = nextDist * 0.0016;
  _panRight.setFromMatrixColumn(camera.matrix, 0).multiplyScalar(-dx * panScale);
  _panUp.setFromMatrixColumn(camera.matrix, 1).multiplyScalar(dy * panScale);
  camera.position.add(_panRight).add(_panUp);
  pivot.add(_panRight).add(_panUp);
  camera.lookAt(pivot);
}

let isErasingDrag = false;
let bendDragY = 0;
let isMoveDragging = false;
let moveLastX = 0;
let moveLastY = 0;

function isSelectMoveMode() {
  return (!guideManager.hasGuide && guideCreateMode === 'select') || (guideManager.hasGuide && activeTool === 'select');
}

function runEraserAt(x, y) {
  if (eraserMode === 'vacuum') {
    strokeManager.vacuumAtScreen(x, y, window.innerWidth, window.innerHeight, camera);
  } else {
    strokeManager.erasePartialAtScreen(x, y, window.innerWidth, window.innerHeight, camera);
  }
}

const penInput = new SurfacePenInput(renderer.domElement, {
  onTelemetry: (t) => {
    if (penTestOpen) penTestPanel.updateTelemetry(t);
  },
  onOrbitDelta: (dx, dy) => applyOrbit(dx, dy),
  onPinchPan: (scaleDelta, dx, dy) => applyPinchPan(scaleDelta, dx, dy),
  onDoubleTap: () => goToSelectedView(selectedView),
  onStrokeStart: (pt) => {
    brushPopover?.classList.add('hidden');
    presetsPopover?.classList.add('hidden');

    // Cuentagotas activo
    if (eyedropperActive) {
      const sampled = strokeManager.sampleColorAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      eyedropperActive = false;
      if (sampled) {
        setBrushColor(sampled);
        showToast(`Color copiado: ${sampled}`);
      } else {
        showToast('Toca directamente sobre un trazo para copiar su color');
      }
      return;
    }

    // Extremo goma del Surface Pen o herramienta Borrador / Vacuum
    if (pt.isEraser || (guideManager.hasGuide && activeTool === 'eraser')) {
      isErasingDrag = true;
      runEraserAt(pt.x, pt.y);
      return;
    }

    // Modo Mover / Seleccionar grupo (funciona con o sin Guía 3D abierta)
    if (isSelectMoveMode()) {
      const picked = strokeManager.pickStrokeAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      if (picked) {
        setSelectedGroup(picked.groupId);
      }
      if (selectedGroupId !== null) {
        isMoveDragging = true;
        moveLastX = pt.x;
        moveLastY = pt.y;
      } else {
        showToast('Toca un trazo para seleccionarlo');
      }
      return;
    }

    // PASO 1 (sin Guía 3D abierta): Draw / Loft / Primitiva
    if (!guideManager.hasGuide) {
      if (guideCreateMode === 'loft') {
        const picked = strokeManager.pickStrokeAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
        if (picked) {
          const idx = loftSelectedIds.indexOf(picked.id);
          if (idx >= 0) loftSelectedIds.splice(idx, 1);
          else loftSelectedIds.push(picked.id);
          updateLoftPreview();
        }
        return;
      }
      if (guideCreateMode === 'primitive') {
        return;
      }
      isErasingDrag = false;
      strokeManager.beginStroke(pt, 'guide');
      return;
    }

    // PASO 2 (con Guía 3D abierta)
    if (activeTool === 'bend') {
      bendDragY = pt.y;
      return;
    }

    isErasingDrag = false;
    strokeManager.beginStroke(pt, strokeManager.brushType);
  },
  onStrokePoint: (pt) => {
    if (eyedropperActive) return;
    if (isSelectMoveMode()) {
      if (isMoveDragging && selectedGroupId !== null) {
        const dx = pt.x - moveLastX;
        const dy = pt.y - moveLastY;
        moveLastX = pt.x;
        moveLastY = pt.y;
        const dist = camera.position.distanceTo(pivot);
        const scale = dist * 0.0014;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * scale);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(-dy * scale);
        strokeManager.transformGroup(selectedGroupId, {
          dx: right.x + up.x,
          dy: right.y + up.y,
          dz: right.z + up.z,
        });
      }
      return;
    }
    if (!guideManager.hasGuide && guideCreateMode !== 'draw') return;
    if (guideManager.hasGuide && activeTool === 'bend') {
      const dyNorm = (bendDragY - pt.y) / Math.max(120, window.innerHeight * 0.4);
      bendDragY = pt.y;
      guideManager.applyBendFromDrag(dyNorm);
      return;
    }
    if (isErasingDrag || pt.isEraser || (guideManager.hasGuide && activeTool === 'eraser')) {
      runEraserAt(pt.x, pt.y);
      return;
    }
    strokeManager.appendPoint(pt);
  },
  onStrokeEnd: () => {
    if (eyedropperActive) return;
    if (isMoveDragging) {
      isMoveDragging = false;
      return;
    }
    if (isSelectMoveMode()) return;
    if (!guideManager.hasGuide && guideCreateMode !== 'draw') return;
    if (guideManager.hasGuide && activeTool === 'bend') return;
    if (isErasingDrag) {
      isErasingDrag = false;
      return;
    }
    const res = strokeManager.endStroke(window.innerWidth, window.innerHeight, camera, pivot);
    if (res?.kind === 'guide') {
      showToast('Guía 3D lista · Doble toque con el dedo para verla de frente');
    }
  },
  onUndo: () => {
    if (strokeManager.undo()) showToast('Deshacer');
  },
  onRedo: () => {
    if (strokeManager.redo()) showToast('Rehacer');
  },
});
penInput.attach();

// Fallback PC ratón (rueda = zoom, clic derecho = rotar)
let rmbOrbit = false;
let rmbX = 0;
let rmbY = 0;
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  applyPinchPan(e.deltaY > 0 ? 0.9 : 1.1, 0, 0);
}, { passive: false });
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button === 2) {
    rmbOrbit = true;
    rmbX = e.clientX;
    rmbY = e.clientY;
  }
});
window.addEventListener('pointermove', (e) => {
  if (!rmbOrbit) return;
  applyOrbit(e.clientX - rmbX, e.clientY - rmbY);
  rmbX = e.clientX;
  rmbY = e.clientY;
});
window.addEventListener('pointerup', (e) => {
  if (e.button === 2) rmbOrbit = false;
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) strokeManager.redo();
    else strokeManager.undo();
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') {
    goToSelectedView(selectedView);
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);
  guideManager.setResolution(window.innerWidth, window.innerHeight);
});

// =========================================================================
// 10. BUCLE DE RENDER + ANIMACIÓN SUAVE DE ENCUADRE + FPS EN VIVO
// =========================================================================
let fpsFrames = 0;
let fpsStart = performance.now();

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();

  if (camAnim) {
    const t = Math.min(1, (now - camAnim.startMs) / camAnim.durMs);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, ease);
    pivot.lerpVectors(camAnim.fromPivot, camAnim.toPivot, ease);
    camera.lookAt(pivot);
    if (t >= 1) camAnim = null;
  }

  renderer.render(scene, camera);

  fpsFrames++;
  const fpsDt = (now - fpsStart) / 1000;
  if (fpsDt >= 0.5) {
    const fps = Math.round(fpsFrames / fpsDt);
    if (fpsPillEl) fpsPillEl.textContent = `${fps}`;
    fpsFrames = 0;
    fpsStart = now;
  }
  if (penTestOpen) penTestPanel.tickFps();
}

animate();
