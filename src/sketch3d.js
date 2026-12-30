import './sketch3d.css';
import * as THREE from 'three';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import { Guide3DManager } from './sketch3d/Guide3DManager.js';
import { Stroke3DManager } from './sketch3d/Stroke3DManager.js';
import { StageResourcesManager } from './sketch3d/StageResourcesManager.js';
import { FeatherBrushPanel } from './sketch3d/FeatherBrushPanel.js';
import { GoogleDriveSync } from './studio/GoogleDriveSync.js';
import { AiTasteMemory } from './sketch3d/AiTasteMemory.js';
import {
  extractScenePieces,
  setPieceAiLocked,
  applyPieceDetailsAtomic,
  applyBlockoutAtomic,
  generateLocalAiFallback,
  SOFT_PALETTE,
} from './sketch3d/AiSketchAssistant.js';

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

const featherSwitch = document.getElementById('feather-mode-switch');
const fsGestureBadge = document.getElementById('fs-gesture-badge');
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
const resourcesManager = new StageResourcesManager(scene);
const strokeManager = new Stroke3DManager(scene, overlay2D, guideManager);
strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);
strokeManager.onHoldClean((msg) => showToast(msg));

let guideCreateMode = 'draw'; // 'draw' | 'loft' | 'primitive' | 'select' | 'liquify'
let loftSelectedIds = [];
let selectedPrimitive = 'cube';
let selectedView = 'front'; // 'front' | 'side' | 'top' | 'guide'

let activeTool = 'draw'; // 'draw' | 'eraser' | 'select' | 'liquify' | 'bend'
let eraserMode = 'erase'; // 'erase' (parcial) | 'vacuum' (aspiradora completa)
let eyedropperActive = false;
let selectedGroupId = null;

const rjGroupsListEl = document.getElementById('rj-groups-list');
const stageGroupsListEl = document.getElementById('stage-groups-list');
const liquifySubbar = document.getElementById('liquify-subbar');
const slLiqRadius = document.getElementById('sl-liq-radius');

function activateGuideForGroup(groupId) {
  if (groupId == null) return false;
  const linked = guideManager.getGuideForGroup(groupId);
  if (!linked) {
    showToast('Este grupo no tiene una Guía 3D guardada');
    return false;
  }
  guideManager.restoreGuide(linked);
  strokeManager.setActiveGroup(groupId);
  syncGuideUI();
  renderGroupsList();
  showToast('Guía del grupo activada ⬡ · Ya puedes seguir dibujando o ajustar con su guía pegada');
  return true;
}

function renderGroupsList() {
  const groups = strokeManager.getGroupsSummary();
  const buildInto = (container, fullControls) => {
    if (!container) return;
    container.innerHTML = '';
    if (groups.length === 0) {
      container.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:4px 2px;">Sin grupos aún</div>';
      return;
    }
    groups.forEach((g, idx) => {
      const label = g.name || `Grupo ${idx + 1}`;
      const linkedGuide = guideManager.getGuideForGroup(g.groupId);
      const isGuideActive = Boolean(linkedGuide && guideManager.activeGuide === linkedGuide);
      const row = document.createElement('div');
      row.className = 'rj-group-item' + (g.groupId === selectedGroupId ? ' active' : '') + (!g.visible ? ' is-hidden' : '');
      row.innerHTML = `
        <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;">
          <span class="preset-swatch" style="background:${g.color}"></span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${label} <small style="opacity:0.7">(${g.count})</small></span>
        </span>
        <span style="display:inline-flex;gap:3px;flex-shrink:0;">
          ${linkedGuide ? `<button type="button" class="mini-btn${isGuideActive ? ' accent' : ''}" data-useguide="${g.groupId}" title="Activar la Guía 3D pegada a este grupo">⬡</button>` : ''}
          ${fullControls ? `<button type="button" class="mini-btn" data-ren="${g.groupId}" title="Renombrar">✎</button>` : ''}
          ${fullControls ? `<button type="button" class="mini-btn" data-lock="${g.groupId}" title="Bloquear / Desbloquear">${g.locked ? '🔒' : '🔓'}</button>` : ''}
          <button type="button" class="mini-btn" data-vis="${g.groupId}" title="Mostrar / Ocultar">${g.visible ? '👁' : '🙈'}</button>
        </span>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-useguide]')) {
          setSelectedGroup(g.groupId);
          activateGuideForGroup(g.groupId);
          return;
        }
        if (e.target.closest('[data-vis]')) {
          strokeManager.toggleGroupVisibility(g.groupId);
          renderGroupsList();
          return;
        }
        if (e.target.closest('[data-lock]')) {
          const locked = strokeManager.toggleGroupLock(g.groupId);
          renderGroupsList();
          showToast(locked ? `${label} bloqueado 🔒` : `${label} desbloqueado 🔓`);
          return;
        }
        if (e.target.closest('[data-ren]')) {
          const nextName = window.prompt('Nombre del grupo:', label);
          if (nextName && nextName.trim()) {
            strokeManager.renameGroup(g.groupId, nextName);
            renderGroupsList();
          }
          return;
        }
        setSelectedGroup(g.groupId);
        showToast(`${label} seleccionado`);
      });
      container.appendChild(row);
    });
  };
  buildInto(rjGroupsListEl, false);
  buildInto(stageGroupsListEl, true);
}

strokeManager.onChange(() => {
  renderGroupsList();
  renderLayersList();
});

// ==================== PANEL DE CAPAS REALES (ESTILO PROCREATE) ====================
const layersPanelEl = document.getElementById('layers-panel');
const layersListEl = document.getElementById('layers-list');
const btnLayersToggle = document.getElementById('btn-layers-toggle');

function renderLayersList() {
  if (!layersListEl) return;
  layersListEl.innerHTML = '';
  const activeLayer = strokeManager.getActiveLayer();
  // Mostrar de arriba (adelante) hacia abajo (atrás)
  const topFirst = [...strokeManager.layers].reverse();

  topFirst.forEach((layer) => {
    const isActive = activeLayer && layer.id === activeLayer.id;
    const count = strokeManager.strokes.filter((s) => s.layerId === layer.id).length;

    const row = document.createElement('div');
    row.className = 'rj-group-item' + (isActive ? ' active' : '') + (!layer.visible ? ' is-hidden' : '');

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'layer-name-btn';
    nameBtn.textContent = `${layer.name} (${count})`;
    nameBtn.title = 'Toca para activar · Doble toque o en activa para renombrar';
    nameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isActive) {
        const nextName = window.prompt('Nuevo nombre de la capa:', layer.name);
        if (nextName && nextName.trim()) {
          strokeManager.renameLayer(layer.id, nextName);
        }
      } else {
        strokeManager.setActiveLayer(layer.id);
        showToast(`Capa activa: ${layer.name}`);
      }
    });

    const btnEye = document.createElement('button');
    btnEye.type = 'button';
    btnEye.className = 'mini-btn';
    btnEye.textContent = layer.visible ? '👁' : '🚫';
    btnEye.title = layer.visible ? 'Ocultar capa' : 'Mostrar capa';
    btnEye.addEventListener('click', (e) => {
      e.stopPropagation();
      const vis = strokeManager.toggleLayerVisibility(layer.id);
      showToast(vis ? `${layer.name} visible` : `${layer.name} oculta`);
    });

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'mini-btn';
    btnUp.textContent = '▲';
    btnUp.title = 'Subir capa (más adelante)';
    btnUp.addEventListener('click', (e) => {
      e.stopPropagation();
      strokeManager.moveLayerOrder(layer.id, 1);
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'mini-btn';
    btnDown.textContent = '▼';
    btnDown.title = 'Bajar capa (más atrás)';
    btnDown.addEventListener('click', (e) => {
      e.stopPropagation();
      strokeManager.moveLayerOrder(layer.id, -1);
    });

    row.appendChild(nameBtn);
    row.appendChild(btnEye);
    row.appendChild(btnUp);
    row.appendChild(btnDown);

    if (strokeManager.layers.length > 1) {
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'mini-btn danger';
      btnDel.textContent = '🗑';
      btnDel.title = 'Eliminar capa';
      btnDel.addEventListener('click', (e) => {
        e.stopPropagation();
        strokeManager.deleteLayer(layer.id);
      });
      row.appendChild(btnDel);
    }

    row.addEventListener('click', () => {
      strokeManager.setActiveLayer(layer.id);
    });
    layersListEl.appendChild(row);
  });
}

strokeManager.onLayersChange(() => renderLayersList());

btnLayersToggle?.addEventListener('click', () => {
  const willOpen = layersPanelEl?.classList.contains('hidden');
  layersPanelEl?.classList.toggle('hidden', !willOpen);
  btnLayersToggle.classList.toggle('active', Boolean(willOpen));
  if (willOpen) {
    document.getElementById('stage-panel')?.classList.add('hidden');
    document.getElementById('btn-stage-toggle')?.classList.remove('active');
    remoteJoystickEl?.classList.add('hidden');
    renderLayersList();
  }
});
document.getElementById('btn-layers-close')?.addEventListener('click', () => {
  layersPanelEl?.classList.add('hidden');
  btnLayersToggle?.classList.remove('active');
});
document.getElementById('btn-layer-add-above')?.addEventListener('click', () => {
  const l = strokeManager.addLayerAboveActive();
  showToast(`${l.name} creada adelante`);
});
document.getElementById('btn-layer-add-below')?.addEventListener('click', () => {
  const l = strokeManager.addLayerBelowActive();
  showToast(`${l.name} creada atrás`);
});
renderLayersList();

const rjTitleEl = document.getElementById('rj-title');
const rjGroupOnlyEl = document.getElementById('rj-group-only');
const rjPrimOnlyEl = document.getElementById('rj-prim-only');
const btnToolMoveGuide = document.getElementById('btn-tool-move-guide');

function getEditablePrimitiveGuide() {
  if (!guideManager.hasGuide && guideCreateMode === 'primitive' && guideManager.previewGuide?.kind === 'primitive') {
    return guideManager.previewGuide;
  }
  // Permitir mover, rotar o escalar CUALQUIER Guía 3D una vez puesta (extruida, loft, primitiva o recurso)
  if (guideManager.hasGuide && activeTool === 'move-guide' && guideManager.activeGuide) {
    return guideManager.activeGuide;
  }
  return null;
}

function syncRemoteJoystickVisibility() {
  const activeEditableGuide = getEditablePrimitiveGuide();
  if (activeEditableGuide) {
    if (rjTitleEl) {
      rjTitleEl.textContent = activeEditableGuide.kind === 'primitive' && !guideManager.hasGuide
        ? 'Mover Primitiva 3D'
        : 'Mover Guía 3D';
    }
    rjGroupOnlyEl?.classList.add('hidden');
    rjPrimOnlyEl?.classList.remove('hidden');
    remoteJoystickEl?.classList.remove('hidden');
    return;
  }
  if (selectedGroupId !== null) {
    if (rjTitleEl) rjTitleEl.textContent = 'Grupos y Mover 3D';
    rjGroupOnlyEl?.classList.remove('hidden');
    rjPrimOnlyEl?.classList.add('hidden');
    remoteJoystickEl?.classList.remove('hidden');
    return;
  }
  remoteJoystickEl?.classList.add('hidden');
}

function setSelectedGroup(groupId) {
  selectedGroupId = groupId;
  strokeManager.setSelectedGroupHighlight(selectedGroupId);
  syncRemoteJoystickVisibility();
  renderGroupsList();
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
  syncRemoteJoystickVisibility();
}

function isLiquifyMode() {
  return (!guideManager.hasGuide && guideCreateMode === 'liquify') || (guideManager.hasGuide && activeTool === 'liquify');
}

function setGuideCreateMode(mode) {
  guideCreateMode = mode;
  document.querySelectorAll('[data-guide-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.guideMode === guideCreateMode);
  });
  loftSubbar?.classList.toggle('hidden', guideManager.hasGuide || guideCreateMode !== 'loft');
  primSubbar?.classList.toggle('hidden', guideManager.hasGuide || guideCreateMode !== 'primitive');
  liquifySubbar?.classList.toggle('hidden', !isLiquifyMode());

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
    showToast('Primitiva lista · Muévela/rótala con el Joystick o arrastrando, y pulsa Listo');
  } else if (guideCreateMode === 'select') {
    autoSelectLatestGroupIfNeeded();
  } else if (guideCreateMode === 'liquify') {
    showToast('Liquify ON 🌊 · Arrastra para moldear tus trazos 3D');
  }
  syncRemoteJoystickVisibility();
}

const btnViewGuide = document.getElementById('btn-view-guide');

function syncGuideUI() {
  const hasGuide = guideManager.hasGuide;
  if (featherSwitch) {
    featherSwitch.classList.toggle('is-draw', hasGuide);
    featherSwitch.setAttribute('aria-checked', hasGuide ? 'true' : 'false');
  }
  btnViewGuide?.classList.toggle('hidden', !hasGuide);
  // Mostrar botón de mover guía para CUALQUIER guía 3D activa (extruida, loft, primitiva, etc.)
  btnToolMoveGuide?.classList.toggle('hidden', !hasGuide);
  guideCreateBar?.classList.toggle('hidden', hasGuide);
  modePillEl?.classList.toggle('hidden', !hasGuide);
  loftSubbar?.classList.toggle('hidden', hasGuide || guideCreateMode !== 'loft');
  primSubbar?.classList.toggle('hidden', hasGuide || guideCreateMode !== 'primitive');
  liquifySubbar?.classList.toggle('hidden', !isLiquifyMode());

  if (!hasGuide && selectedView === 'guide') {
    setSelectedView('front', { animate: false, silent: true });
  }
  if (!hasGuide && (activeTool === 'bend' || activeTool === 'move-guide')) {
    setActiveTool('draw');
  }
  if (fsGestureBadge) {
    fsGestureBadge.classList.add('hidden');
  }
  syncRemoteJoystickVisibility();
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
  liquifySubbar?.classList.toggle('hidden', !isLiquifyMode());

  if (activeTool === 'select') {
    autoSelectLatestGroupIfNeeded();
  } else {
    setSelectedGroup(null);
  }
  if (activeTool === 'move-guide') {
    showToast('Mover Guía 3D activo · Arrastra con el lápiz o usa el Joystick para mover, rotar o escalar');
  }
  syncRemoteJoystickVisibility();
  if (activeTool === 'liquify') {
    showToast('Liquify ON 🌊 · Arrastra para moldear tus trazos 3D');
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
// 5. SWITCH DESLIZANTE ESTILO FEATHER 3D (GUÍA 3D ↔ DIBUJAR · ←→ OPACIDAD · ↑ GUARDAR)
// =========================================================================
let gcDown = false;
let gcStartX = 0;
let gcStartY = 0;
let gcStartOpacity = 0.22;
let gcMode = 'tap';
let gcTargetMode = null; // 'guide' | 'draw'

function switchToGuideMode() {
  if (!guideManager.hasGuide) {
    if (guideCreateMode !== 'draw') {
      setGuideCreateMode('draw');
    }
    showToast('Modo Guía 3D · Traza una línea o elige Primitiva');
    return;
  }
  const closed = guideManager.closeGuide();
  if (closed) {
    strokeManager.recordGuideClose(closed);
    setGuideCreateMode('draw');
    showToast('Modo Guía 3D · Crea tu siguiente Guía');
  }
  syncGuideUI();
}

function switchToDrawMode() {
  if (guideManager.hasGuide) {
    setActiveTool('draw');
    return;
  }
  // Si hay una vista previa de Primitiva o Loft lista, confirmarla directamente
  if (guideManager.previewGuide) {
    if (guideCreateMode === 'loft') {
      strokeManager.setLoftHighlightIds(new Set());
      loftSelectedIds = [];
    }
    const g = guideManager.confirmPreviewAsActive();
    if (g) {
      strokeManager.recordGuideCreate(g);
      guideCreateMode = 'draw';
      syncGuideUI();
      showToast('Guía 3D fijada · Dibuja sobre ella ✒');
      return;
    }
  }
  showToast('Primero traza una línea o elige Primitiva para crear tu Guía 3D');
}

featherSwitch?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const optBtn = e.target.closest('[data-switch-mode]');
  gcTargetMode = optBtn?.dataset.switchMode || (guideManager.hasGuide ? 'guide' : 'draw');
  gcDown = true;
  gcStartX = e.clientX;
  gcStartY = e.clientY;
  gcStartOpacity = guideManager.guideOpacity;
  gcMode = 'tap';
  try { featherSwitch.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

featherSwitch?.addEventListener('pointermove', (e) => {
  if (!gcDown || !guideManager.hasGuide) return;
  const dx = e.clientX - gcStartX;
  const dy = e.clientY - gcStartY;

  if (gcMode === 'tap') {
    if (dy < -24 && Math.abs(dy) > Math.abs(dx)) {
      gcMode = 'save';
      if (fsGestureBadge) {
        fsGestureBadge.textContent = 'Soltar para guardar ↑';
        fsGestureBadge.classList.remove('hidden');
      }
    } else if (Math.abs(dx) > 18) {
      gcMode = 'opacity';
    }
  }

  if (gcMode === 'opacity') {
    const nextOp = THREE.MathUtils.clamp(gcStartOpacity + dx / 220, 0, 0.68);
    guideManager.setOpacity(nextOp);
    if (fsGestureBadge) {
      fsGestureBadge.textContent = `Opacidad ${Math.round((nextOp / 0.68) * 100)}%`;
      fsGestureBadge.classList.remove('hidden');
    }
  }
});

const endFeatherSwitchGesture = () => {
  if (!gcDown) return;
  gcDown = false;
  if (fsGestureBadge) fsGestureBadge.classList.add('hidden');

  if (gcMode === 'tap') {
    if (gcTargetMode === 'guide') {
      switchToGuideMode();
    } else {
      switchToDrawMode();
    }
  } else if (gcMode === 'save') {
    const saved = guideManager.saveCurrentGuide();
    if (saved) showToast(`Guía guardada (${guideManager.savedGuides.length}) ✓`);
  }
  syncGuideUI();
};

featherSwitch?.addEventListener('pointerup', endFeatherSwitchGesture);
featherSwitch?.addEventListener('pointercancel', endFeatherSwitchGesture);

// =========================================================================
// 6. BARRA IZQUIERDA ESTILO FEATHER: TIPO, COLOR (TAP/DRAG), TAMAÑO, OPACIDAD Y PRESIÓN
// =========================================================================
const inpColor = document.getElementById('inp-sk-color');
const slStab = document.getElementById('sl-sk-stab');
const valStab = document.getElementById('val-sk-stab');

let featherBrushPanel = null;

function setBrushColor(hex, { syncPanel = true } = {}) {
  // Cambiar el color afecta solo a los próximos trazos (nunca recolorea trazos ya dibujados)
  strokeManager.color = hex;
  if (inpColor) inpColor.value = hex;
  document.querySelectorAll('#sk-swatches .swatch').forEach((b) => {
    b.classList.toggle('active', b.dataset.color?.toLowerCase() === hex.toLowerCase());
  });
  if (syncPanel && featherBrushPanel) {
    featherBrushPanel.setColor(hex, { emit: false });
  }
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
  featherBrushPanel?.setBrushTypeIcon(brush);
}

function setMaterialMode(mat) {
  strokeManager.materialMode = mat;
  document.querySelectorAll('#mat-mode-row [data-mat]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mat === mat);
  });
}

featherBrushPanel = new FeatherBrushPanel({
  stageEl,
  initialColor: strokeManager.color,
  initialSizeMm: Math.round(strokeManager.baseWidth * 1000),
  initialOpacityPct: Math.round(strokeManager.opacity * 100),
  onBrushTypeTap: () => {
    presetsPopover?.classList.add('hidden');
    brushPopover?.classList.toggle('hidden');
  },
  onColorChange: (hex) => {
    setBrushColor(hex, { syncPanel: false });
  },
  onSizeChangeMm: (mm) => {
    strokeManager.baseWidth = mm / 1000;
  },
  onOpacityChangePct: (pct) => {
    strokeManager.opacity = pct / 100;
  },
  onPressureChange: (enabled) => {
    strokeManager.pressureEnabled = enabled;
    showToast(enabled ? 'Presión del lápiz ON 🪶' : 'Presión OFF (grosor constante)');
  },
  onEyedropperTap: () => {
    eyedropperActive = true;
    brushPopover?.classList.add('hidden');
    showToast('Cuentagotas activo 💧 · Toca un trazo para copiar su color');
  },
  getPxPerWorldUnit: () => {
    const dist = Math.max(0.5, camera.position.distanceTo(pivot));
    const worldH = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    return window.innerHeight / Math.max(0.1, worldH);
  },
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

// Selector de forma de brocha/punta (Punta | Redonda | Plana | Bisel)
const BRUSH_TIP_KEY = 'feather_brush_tip_v1';
const BRUSH_TIP_LABELS = {
  pointed: 'Punta fina ✒',
  round: 'Brocha redonda ●',
  flat: 'Brocha plana ▬',
  chisel: 'Brocha biselada ▰',
};

function setBrushTip(tip, { save = true, silent = false } = {}) {
  const valid = BRUSH_TIP_LABELS[tip] ? tip : 'pointed';
  strokeManager.brushTip = valid;
  document.querySelectorAll('#brush-tip-row [data-tip]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tip === valid);
  });
  if (save) {
    try { localStorage.setItem(BRUSH_TIP_KEY, valid); } catch { /* ignore */ }
  }
  if (!silent) showToast(BRUSH_TIP_LABELS[valid]);
}

(() => {
  let savedTip = 'pointed';
  try {
    const raw = localStorage.getItem(BRUSH_TIP_KEY);
    if (raw && BRUSH_TIP_LABELS[raw]) savedTip = raw;
  } catch { /* ignore */ }
  setBrushTip(savedTip, { save: false, silent: true });
})();

document.querySelectorAll('#brush-tip-row [data-tip]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setBrushTip(btn.dataset.tip);
    if (guideManager.hasGuide) setActiveTool('draw');
  });
});

document.querySelectorAll('#mat-mode-row [data-mat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setMaterialMode(btn.dataset.mat);
    showToast(btn.dataset.mat === 'shaded' ? 'Material Sombreado ☀' : 'Material Plano ◻');
  });
});

slStab?.addEventListener('input', (e) => {
  const v = Number(e.target.value) || 0;
  strokeManager.stabilizer = v;
  if (valStab) valStab.textContent = `${Math.round(v * 100)}%`;
});

// Control "Intensidad acuarela" (0..100, suave por defecto = 10, persistido en localStorage)
const WC_INTENSITY_KEY = 'feather_wc_intensity_v1';
const slWcIntensity = document.getElementById('sl-wc-intensity');
const valWcIntensity = document.getElementById('val-wc-intensity');

function applyWatercolorIntensityUI(rawVal, { save = true, updateSelected = true } = {}) {
  const v = Math.max(0, Math.min(100, Math.round(Number(rawVal))));
  const safeVal = Number.isFinite(v) ? v : 10;
  strokeManager.watercolorIntensity = safeVal;
  if (slWcIntensity) slWcIntensity.value = String(safeVal);
  if (valWcIntensity) valWcIntensity.textContent = String(safeVal);
  if (save) {
    try { localStorage.setItem(WC_INTENSITY_KEY, String(safeVal)); } catch { /* ignore */ }
  }
  // Solo modifica trazos ya dibujados si el usuario tiene un grupo seleccionado
  if (updateSelected && selectedGroupId !== null) {
    strokeManager.setGroupWatercolorIntensity(selectedGroupId, safeVal);
  }
}

(() => {
  let initial = 10; // Suave por defecto siempre
  try {
    const saved = localStorage.getItem(WC_INTENSITY_KEY);
    if (saved !== null) {
      const parsed = Number(saved);
      if (Number.isFinite(parsed)) initial = Math.max(0, Math.min(100, Math.round(parsed)));
    }
  } catch { /* ignore */ }
  applyWatercolorIntensityUI(initial, { save: false, updateSelected: false });
})();

slWcIntensity?.addEventListener('input', (e) => {
  applyWatercolorIntensityUI(e.target.value, { save: true, updateSelected: true });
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
      featherBrushPanel?.setSizeMm(Math.round(p.width * 1000), { emit: false });
      featherBrushPanel?.setOpacityPct(Math.round(p.opacity * 100), { emit: false });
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
function applyJoystickTransform(opts) {
  const primGuide = getEditablePrimitiveGuide();
  if (primGuide) {
    guideManager.transformGuide(primGuide, opts);
    return true;
  }
  if (selectedGroupId != null) {
    strokeManager.transformGroup(selectedGroupId, opts);
    return true;
  }
  return false;
}

document.getElementById('btn-rj-close')?.addEventListener('click', () => {
  if (getEditablePrimitiveGuide()) {
    if (guideManager.hasGuide && activeTool === 'move-guide') {
      setActiveTool('draw');
    } else {
      remoteJoystickEl?.classList.add('hidden');
    }
    return;
  }
  setSelectedGroup(null);
});
document.getElementById('btn-rj-reset-guide')?.addEventListener('click', () => {
  const activeEditableGuide = getEditablePrimitiveGuide();
  if (!activeEditableGuide) return;
  const center = strokeManager.getDrawingCenter(pivot);
  guideManager.resetGuideTransform(activeEditableGuide, center);
  showToast('Guía 3D centrada y enderezada ↺');
});
document.getElementById('btn-rj-use-guide')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  activateGuideForGroup(selectedGroupId);
});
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
document.getElementById('btn-rj-recolor')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  if (strokeManager.recolorGroup(selectedGroupId, strokeManager.color)) {
    strokeManager.setSelectedGroupHighlight(selectedGroupId);
    showToast(`Grupo recoloreado a ${strokeManager.color}`);
  }
});
document.getElementById('btn-rj-mat-shaded')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  if (strokeManager.setGroupMaterial(selectedGroupId, 'shaded')) {
    strokeManager.setSelectedGroupHighlight(selectedGroupId);
    showToast('Grupo en material Sombreado ☀');
  }
});
document.getElementById('btn-rj-mat-unlit')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  if (strokeManager.setGroupMaterial(selectedGroupId, 'unlit')) {
    strokeManager.setSelectedGroupHighlight(selectedGroupId);
    showToast('Grupo en material Plano ◻');
  }
});
// Control de 3 modos del Joystick: 'move' (2D en pantalla), 'rotate' (girar/inclinar), 'scale' (tamaño)
let rjMode = 'move';
let rjScaleAxis = 'uniform'; // 'uniform' (Parejo) | 'horizontal' (Ancho) | 'vertical' (Alto)
const rjPadHintEl = document.getElementById('rj-pad-hint');
const rjSubMoveEl = document.getElementById('rj-sub-move');
const rjSubRotateEl = document.getElementById('rj-sub-rotate');
const rjSubScaleEl = document.getElementById('rj-sub-scale');

function getRjHint() {
  if (rjMode === 'rotate') return 'Arrastra para girar';
  if (rjMode === 'scale') {
    if (rjScaleAxis === 'horizontal') return '← Encoger · Estirar →';
    if (rjScaleAxis === 'vertical') return '↑ Estirar alto · ↓ Encoger';
    return '↑ Agrandar · ↓ Achicar';
  }
  return 'Mover en 2D';
}

function setRjMode(mode) {
  rjMode = mode === 'rotate' || mode === 'scale' ? mode : 'move';
  document.querySelectorAll('#rj-mode-tabs [data-rj-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.rjMode === rjMode);
  });
  if (rjPadEl) rjPadEl.dataset.mode = rjMode;
  if (rjPadHintEl) rjPadHintEl.textContent = getRjHint();
  rjSubMoveEl?.classList.toggle('hidden', rjMode !== 'move');
  rjSubRotateEl?.classList.toggle('hidden', rjMode !== 'rotate');
  rjSubScaleEl?.classList.toggle('hidden', rjMode !== 'scale');
}

function setRjScaleAxis(axis) {
  rjScaleAxis = axis === 'horizontal' || axis === 'vertical' ? axis : 'uniform';
  document.querySelectorAll('#rj-scale-axis-row [data-rj-scale-axis]').forEach((b) => {
    b.classList.toggle('active', b.dataset.rjScaleAxis === rjScaleAxis);
  });
  if (rjPadHintEl) rjPadHintEl.textContent = getRjHint();
}

document.querySelectorAll('#rj-mode-tabs [data-rj-mode]').forEach((btn) => {
  btn.addEventListener('click', () => setRjMode(btn.dataset.rjMode));
});
document.querySelectorAll('#rj-scale-axis-row [data-rj-scale-axis]').forEach((btn) => {
  btn.addEventListener('click', () => setRjScaleAxis(btn.dataset.rjScaleAxis));
});

// Alejar / Acercar siempre según hacia donde mira la cámara (sin adivinar Z)
const _rjCamDir = new THREE.Vector3();
const _rjCamRightAxis = new THREE.Vector3();
function moveAlongCameraDepth(step) {
  camera.getWorldDirection(_rjCamDir);
  applyJoystickTransform({
    dx: _rjCamDir.x * step,
    dy: _rjCamDir.y * step,
    dz: _rjCamDir.z * step,
  });
}

// Aplica escala según dirección elegida: Parejo, solo Horizontal (Ancho según vista) o solo Vertical (Alto)
function applyScaleByAxis(factor) {
  if (rjScaleAxis === 'vertical') {
    applyJoystickTransform({ scaleY: factor });
    return;
  }
  if (rjScaleAxis === 'horizontal') {
    // Elegir el eje horizontal dominante según hacia dónde mira la cámara (X de frente, Z de lado)
    _rjCamRightAxis.setFromMatrixColumn(camera.matrixWorld, 0);
    if (Math.abs(_rjCamRightAxis.x) >= Math.abs(_rjCamRightAxis.z)) {
      applyJoystickTransform({ scaleX: factor });
    } else {
      applyJoystickTransform({ scaleZ: factor });
    }
    return;
  }
  applyJoystickTransform({ scaleFactor: factor });
}

document.getElementById('btn-rj-far')?.addEventListener('click', () => moveAlongCameraDepth(0.35));
document.getElementById('btn-rj-near')?.addEventListener('click', () => moveAlongCameraDepth(-0.35));
document.getElementById('btn-rj-rot90')?.addEventListener('click', () => applyJoystickTransform({ rotY: Math.PI / 2 }));
document.getElementById('btn-rj-tilt90')?.addEventListener('click', () => applyJoystickTransform({ rotX: Math.PI / 2 }));
document.getElementById('btn-rj-sm')?.addEventListener('click', () => applyScaleByAxis(0.90));
document.getElementById('btn-rj-lg')?.addEventListener('click', () => applyScaleByAxis(1.11));

let rjDragging = false;
let rjLastX = 0;
let rjLastY = 0;
const _rjRight = new THREE.Vector3();
const _rjUp = new THREE.Vector3();
const _rjMove = new THREE.Vector3();

rjPadEl?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  rjDragging = true;
  rjLastX = e.clientX;
  rjLastY = e.clientY;
  try { rjPadEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

rjPadEl?.addEventListener('pointermove', (e) => {
  if (!rjDragging || (!getEditablePrimitiveGuide() && selectedGroupId == null)) return;
  const dx = e.clientX - rjLastX;
  const dy = e.clientY - rjLastY;
  rjLastX = e.clientX;
  rjLastY = e.clientY;

  if (rjMode === 'move') {
    // Mover en 2D paralelo a la pantalla actual (no cambia profundidad por accidente)
    _rjRight.setFromMatrixColumn(camera.matrixWorld, 0);
    _rjUp.setFromMatrixColumn(camera.matrixWorld, 1);
    _rjMove.copy(_rjRight).multiplyScalar(dx * 0.015).addScaledVector(_rjUp, -dy * 0.015);
    applyJoystickTransform({ dx: _rjMove.x, dy: _rjMove.y, dz: _rjMove.z });
  } else if (rjMode === 'rotate') {
    // Girar como bolita: izquierda/derecha gira de lado, arriba/abajo inclina
    applyJoystickTransform({ rotY: dx * 0.018, rotX: dy * 0.018 });
  } else if (rjMode === 'scale') {
    // Escalar según dirección activa: Parejo, solo Horizontal (←→) o solo Vertical (↑↓)
    const rawDelta = rjScaleAxis === 'horizontal'
      ? dx * 0.009
      : rjScaleAxis === 'vertical'
        ? -dy * 0.009
        : (-dy + dx * 0.5) * 0.008;
    const factor = THREE.MathUtils.clamp(1 + rawDelta, 0.85, 1.15);
    applyScaleByAxis(factor);
  }

  if (rjKnobEl) {
    const rect = rjPadEl.getBoundingClientRect();
    const kx = THREE.MathUtils.clamp(((e.clientX - rect.left) / rect.width) * 100, 16, 84);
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
// 7B. PANEL STAGE (GRUPOS · RECURSOS · ENTORNO · EXPORTAR · CLIPBOARD)
// =========================================================================
const stagePanelEl = document.getElementById('stage-panel');
const btnStageToggle = document.getElementById('btn-stage-toggle');
const stageResourcesListEl = document.getElementById('stage-resources-list');
const stageSavedGuidesListEl = document.getElementById('stage-saved-guides-list');
const refClipboardEl = document.getElementById('ref-clipboard');
const refClipboardImg = document.getElementById('ref-clipboard-img');

function renderStageResources() {
  if (stageResourcesListEl) {
    stageResourcesListEl.innerHTML = '';
    if (resourcesManager.resources.length === 0) {
      stageResourcesListEl.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:3px 2px;">Sin imágenes o modelos 3D</div>';
    } else {
      for (const r of resourcesManager.resources) {
        const isDrawTarget = guideManager.activeGuide?.resourceId === r.id;
        const row = document.createElement('div');
        row.className = 'rj-group-item' + (isDrawTarget ? ' active' : '') + (!r.visible ? ' is-hidden' : '');
        row.innerHTML = `
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${r.kind === 'image' ? '🖼' : '🧊'} ${r.name}</span>
          <span style="display:inline-flex;gap:3px;flex-shrink:0;">
            <button type="button" class="mini-btn" data-draw="${r.id}" title="Dibujar encima de este recurso">✏</button>
            ${r.kind === 'image' ? `<button type="button" class="mini-btn" data-clip="${r.id}" title="Abrir en Clipboard flotante">📋</button>` : ''}
            <button type="button" class="mini-btn" data-rvis="${r.id}" title="Mostrar / Ocultar">${r.visible ? '👁' : '🙈'}</button>
            <button type="button" class="mini-btn danger" data-rdel="${r.id}" title="Eliminar">×</button>
          </span>
        `;
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-draw]')) {
            const g = guideManager.activateResourceAsGuide(r);
            if (g) {
              syncGuideUI();
              renderStageResources();
              showToast(`Dibujando sobre ${r.name} ✏`);
            }
            return;
          }
          if (e.target.closest('[data-clip]')) {
            if (refClipboardImg && r.previewUrl) {
              refClipboardImg.src = r.previewUrl;
              refClipboardEl?.classList.remove('hidden');
            }
            return;
          }
          if (e.target.closest('[data-rvis]')) {
            resourcesManager.toggleVisibility(r.id);
            renderStageResources();
            return;
          }
          if (e.target.closest('[data-rdel]')) {
            if (guideManager.activeGuide?.resourceId === r.id) {
              guideManager.closeGuide();
              syncGuideUI();
            }
            resourcesManager.removeResource(r.id);
            renderStageResources();
          }
        });
        stageResourcesListEl.appendChild(row);
      }
    }
  }

  if (stageSavedGuidesListEl) {
    stageSavedGuidesListEl.innerHTML = '';
    if (guideManager.savedGuides.length === 0) {
      stageSavedGuidesListEl.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:3px 2px;">Desliza × hacia arriba para guardar</div>';
    } else {
      guideManager.savedGuides.forEach((sg, idx) => {
        const row = document.createElement('div');
        row.className = 'rj-group-item';
        row.innerHTML = `<span>Guía guardada ${idx + 1} (${sg.kind})</span><span style="opacity:0.7;">Usar</span>`;
        row.addEventListener('click', () => {
          guideManager.restoreGuide(sg);
          syncGuideUI();
          showToast(`Guía guardada ${idx + 1} activada`);
        });
        stageSavedGuidesListEl.appendChild(row);
      });
    }
  }
}

function toggleStagePanel(force) {
  const show = typeof force === 'boolean' ? force : stagePanelEl?.classList.contains('hidden');
  stagePanelEl?.classList.toggle('hidden', !show);
  btnStageToggle?.classList.toggle('active', Boolean(show));
  if (show) {
    remoteJoystickEl?.classList.add('hidden');
    renderGroupsList();
    renderStageResources();
  }
}
btnStageToggle?.addEventListener('click', () => toggleStagePanel());
document.getElementById('btn-stage-close')?.addEventListener('click', () => toggleStagePanel(false));
document.getElementById('btn-clip-close')?.addEventListener('click', () => refClipboardEl?.classList.add('hidden'));
document.getElementById('btn-st-new-group')?.addEventListener('click', () => {
  strokeManager.startNewGroup();
  showToast('Nuevo grupo activo · tus próximos trazos irán separados');
});

document.querySelectorAll('#stage-tabs [data-stage-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.stageTab;
    document.querySelectorAll('#stage-tabs [data-stage-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('stage-tab-groups')?.classList.toggle('hidden', tab !== 'groups');
    document.getElementById('stage-tab-resources')?.classList.toggle('hidden', tab !== 'resources');
    document.getElementById('stage-tab-env')?.classList.toggle('hidden', tab !== 'env');
    if (tab === 'groups') renderGroupsList();
    if (tab === 'resources') renderStageResources();
  });
});

// Importar imagen de referencia (Draw on Image + Clipboard)
document.getElementById('inp-ref-image')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const center = strokeManager.getDrawingCenter(pivot);
    const item = await resourcesManager.loadReferenceImage(file, center, camera);
    guideManager.activateResourceAsGuide(item);
    syncGuideUI();
    renderStageResources();
    showToast(`Imagen cargada · Dibuja directo encima 🖼`);
  } catch {
    showToast('No se pudo cargar la imagen');
  }
});

// Importar modelo 3D (.glb / .gltf / .obj) para calcar encima
document.getElementById('inp-ref-model')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const center = strokeManager.getDrawingCenter(pivot);
    const item = await resourcesManager.loadReferenceModel(file, center);
    guideManager.activateResourceAsGuide(item);
    syncGuideUI();
    renderStageResources();
    showToast(`Modelo 3D cargado · Dibuja encima 🧊`);
  } catch {
    showToast('No se pudo cargar el modelo 3D (.glb/.obj)');
  }
});

// Pestaña Entorno: dirección/intensidad de luz + fondo + piso
const slEnvAz = document.getElementById('sl-env-az');
const slEnvEl = document.getElementById('sl-env-el');
const slEnvInt = document.getElementById('sl-env-int');
const inpEnvBg = document.getElementById('inp-env-bg');
const chkEnvGrid = document.getElementById('chk-env-grid');

function updateEnvironmentLight() {
  const az = THREE.MathUtils.degToRad(Number(slEnvAz?.value ?? 40));
  const el = THREE.MathUtils.degToRad(Number(slEnvEl?.value ?? 55));
  const r = 14;
  dirLight.position.set(
    Math.cos(el) * Math.sin(az) * r,
    Math.sin(el) * r,
    Math.cos(el) * Math.cos(az) * r
  );
  dirLight.intensity = Number(slEnvInt?.value ?? 1.1);
}
slEnvAz?.addEventListener('input', updateEnvironmentLight);
slEnvEl?.addEventListener('input', updateEnvironmentLight);
slEnvInt?.addEventListener('input', updateEnvironmentLight);
inpEnvBg?.addEventListener('input', (e) => {
  scene.background.set(e.target.value);
});
chkEnvGrid?.addEventListener('change', (e) => {
  if (floorGrid) floorGrid.visible = Boolean(e.target.checked);
});

// Exportar .GLB, .OBJ, PNG limpio y Guardar/Abrir proyecto .feather.json
document.getElementById('btn-exp-glb')?.addEventListener('click', async () => {
  if (strokeManager.strokes.length === 0) {
    showToast('Dibuja algo primero para exportar .GLB');
    return;
  }
  const prevSel = selectedGroupId;
  setSelectedGroup(null);
  try {
    await resourcesManager.exportGLB(strokeManager.group, 'feather-web-modelo.glb');
    showToast('Exportado .GLB ✓ (listo para Studio o Blender)');
  } catch {
    showToast('Error al exportar .GLB');
  }
  if (prevSel !== null) setSelectedGroup(prevSel);
});

document.getElementById('btn-exp-obj')?.addEventListener('click', () => {
  if (strokeManager.strokes.length === 0) {
    showToast('Dibuja algo primero para exportar .OBJ');
    return;
  }
  const prevSel = selectedGroupId;
  setSelectedGroup(null);
  resourcesManager.exportOBJ(strokeManager.group, 'feather-web-modelo.obj');
  showToast('Exportado .OBJ ✓');
  if (prevSel !== null) setSelectedGroup(prevSel);
});

document.getElementById('btn-exp-png')?.addEventListener('click', () => {
  const prevSel = selectedGroupId;
  setSelectedGroup(null);
  resourcesManager.exportPNG(renderer, scene, camera, [guideManager.group, floorGrid], 'feather-web-render.png');
  showToast('Imagen PNG guardada 📷');
  if (prevSel !== null) setSelectedGroup(prevSel);
});

document.getElementById('btn-exp-json')?.addEventListener('click', () => {
  resourcesManager.exportProjectJSON(strokeManager.serializeProject(), 'proyecto.feather.json');
  showToast('Proyecto guardado (.feather.json) 💾');
});

document.getElementById('inp-load-json')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (strokeManager.loadProject(data)) {
      renderGroupsList();
      showToast('Proyecto cargado ✓');
    } else {
      showToast('Archivo de proyecto no válido');
    }
  } catch {
    showToast('No se pudo leer el archivo .json');
  }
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
  if (viewName === 'bottom') return 'Vista desde Abajo';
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
  } else if (viewName === 'bottom') {
    // Centrada desde abajo (pequeño offset en Z para evitar gimbal lock en lookAt)
    toPos.y -= curDist;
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
let isLiquifyDragging = false;
let liqLastX = 0;
let liqLastY = 0;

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

    // Modo Liquify (moldear trazos 3D como elástico, con o sin Guía abierta)
    if (isLiquifyMode()) {
      isLiquifyDragging = true;
      liqLastX = pt.x;
      liqLastY = pt.y;
      strokeManager.beginLiquify();
      return;
    }

    // Modo Mover Primitiva Guía (vista previa en Paso 1 o herramienta ⬡✥ en Paso 2)
    if (getEditablePrimitiveGuide()) {
      isMoveDragging = true;
      moveLastX = pt.x;
      moveLastY = pt.y;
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
        const picked = strokeManager.pickStrokeAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera, { respectIsolation: false });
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

    // Condición 2: si la capa activa está oculta o bloqueada, avisar en español y NO dibujar invisible
    const layerCheck = strokeManager.canDrawOnActiveLayer();
    if (!layerCheck.ok) {
      showToast(layerCheck.reason);
      return;
    }

    isErasingDrag = false;
    strokeManager.beginStroke(pt, strokeManager.brushType, {
      viewW: window.innerWidth,
      viewH: window.innerHeight,
      camera,
    });
  },
  onStrokePoint: (pt) => {
    if (eyedropperActive) return;
    if (isLiquifyMode()) {
      if (isLiquifyDragging) {
        const dx = pt.x - liqLastX;
        const dy = pt.y - liqLastY;
        liqLastX = pt.x;
        liqLastY = pt.y;
        const rad = Number(slLiqRadius?.value ?? 58);
        strokeManager.applyLiquifyDrag(pt.x, pt.y, dx, dy, window.innerWidth, window.innerHeight, camera, pivot, rad);
      }
      return;
    }
    const editablePrim = getEditablePrimitiveGuide();
    if (editablePrim) {
      if (isMoveDragging) {
        const dx = pt.x - moveLastX;
        const dy = pt.y - moveLastY;
        moveLastX = pt.x;
        moveLastY = pt.y;
        const dist = camera.position.distanceTo(pivot);
        const scale = dist * 0.0014;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * scale);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(-dy * scale);
        guideManager.transformGuide(editablePrim, {
          dx: right.x + up.x,
          dy: right.y + up.y,
          dz: right.z + up.z,
        });
      }
      return;
    }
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
    strokeManager.appendPoint(pt, {
      viewW: window.innerWidth,
      viewH: window.innerHeight,
      camera,
    });
  },
  onStrokeEnd: () => {
    if (eyedropperActive) return;
    if (isLiquifyDragging) {
      isLiquifyDragging = false;
      strokeManager.endLiquify();
      return;
    }
    if (isMoveDragging) {
      isMoveDragging = false;
      return;
    }
    if (isSelectMoveMode() || isLiquifyMode()) return;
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
// 9B. TURNTABLE 360° (VIDEO ROTANDO ESTILO REEL) + ✨ AFINAR CON IA (GEMINI)
// =========================================================================
const btnTtToggle = document.getElementById('btn-tt-toggle');
const btnTtRecord = document.getElementById('btn-tt-record');
let turntableActive = false;
let turntableRecording = false;
let turntableRecStartMs = 0;
let turntableRecStartTheta = 0;
let turntableRecorder = null;
let turntableChunks = [];
let turntableHiddenPrev = [];
const TURNTABLE_DURATION_MS = 6000;

function stopTurntable() {
  turntableActive = false;
  if (btnTtToggle) btnTtToggle.textContent = '▶ Girar 360°';
  if (turntableRecording && turntableRecorder && turntableRecorder.state !== 'inactive') {
    turntableRecorder.stop();
  }
  turntableRecording = false;
  if (btnTtRecord) btnTtRecord.textContent = '🎬 Grabar 360°';
}

btnTtToggle?.addEventListener('click', () => {
  if (turntableActive) {
    stopTurntable();
    showToast('Turntable detenido');
    return;
  }
  camAnim = null;
  pivot.copy(strokeManager.getDrawingCenter(new THREE.Vector3(0, 1.6, 0)));
  turntableActive = true;
  if (btnTtToggle) btnTtToggle.textContent = '⏹ Detener giro';
  showToast('Girando 360° ▶');
});

btnTtRecord?.addEventListener('click', () => {
  if (turntableRecording) {
    stopTurntable();
    return;
  }
  if (strokeManager.strokes.length === 0) {
    showToast('Dibuja algo primero para grabar el video 360°');
    return;
  }
  if (typeof renderer.domElement.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
    showToast('Este navegador no soporta grabación directa de canvas');
    return;
  }

  camAnim = null;
  setSelectedGroup(null);
  toggleStagePanel(false);
  pivot.copy(strokeManager.getDrawingCenter(new THREE.Vector3(0, 1.6, 0)));

  // Ocultar Guía 3D y piso durante la grabación limpia
  const toHide = [guideManager.group, floorGrid];
  turntableHiddenPrev = toHide.map((o) => (o ? o.visible : false));
  toHide.forEach((o) => { if (o) o.visible = false; });

  _orbitOffset.copy(camera.position).sub(pivot);
  _orbitSpherical.setFromVector3(_orbitOffset);
  turntableRecStartTheta = _orbitSpherical.theta;
  turntableRecStartMs = performance.now();

  const stream = renderer.domElement.captureStream(30);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  turntableChunks = [];
  turntableRecorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_500_000 });
  turntableRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) turntableChunks.push(ev.data);
  };
  turntableRecorder.onstop = () => {
    toHide.forEach((o, i) => { if (o) o.visible = turntableHiddenPrev[i]; });
    const blob = new Blob(turntableChunks, { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'feather-web-360.webm';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 600);
    showToast('Video 360° guardado 🎬');
  };

  turntableRecorder.start();
  turntableActive = true;
  turntableRecording = true;
  if (btnTtRecord) btnTtRecord.textContent = '⏺ Grabando 360°...';
  showToast('Grabando vuelta 360° limpia (6s)... 🎬');
});

// =========================================================================
// 9B. ASISTENTE IA BIDIRECCIONAL (IA PARTE / YO PARTO + BLOQUEOS + MEMORIA)
// =========================================================================
const aiMemory = new AiTasteMemory();
const aiRefinePopover = document.getElementById('ai-refine-popover');
const btnAiToggle = document.getElementById('btn-ai-refine-toggle');
const inpAiHint = document.getElementById('inp-ai-hint');
const aiStatusEl = document.getElementById('ai-refine-status');
const aiMemorySentEl = document.getElementById('ai-memory-sent');
const aiPiecesListEl = document.getElementById('ai-pieces-list');
const aiMemoryListEl = document.getElementById('ai-memory-list');
const aiMemoryCountEl = document.getElementById('ai-memory-count');
const aiPaneBlockout = document.getElementById('ai-pane-blockout');
const aiPaneDetail = document.getElementById('ai-pane-detail');
const btnAiBlockout = document.getElementById('btn-ai-blockout');
const btnAiRun = document.getElementById('btn-ai-run');

let aiMode = 'detail'; // 'blockout' (A: IA parte) | 'detail' (B: Yo parto)
let aiDetailLevel = 'poco'; // 'poco' | 'medio' | 'mucho' (Poco por defecto)
let aiLocalVariantCounter = 0;

function captureCanvasJpegBase64() {
  try {
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/jpeg', 0.68);
  } catch {
    return '';
  }
}

function renderAiMemoryUI() {
  const snap = aiMemory.getSnapshot();
  const totalCount = snap.approved.length + snap.avoidNotes.length;
  if (aiMemoryCountEl) aiMemoryCountEl.textContent = String(totalCount);

  if (aiMemorySentEl) {
    if (snap.lastSentSummary.length > 0) {
      aiMemorySentEl.innerHTML = `<strong>Memoria usada en la última llamada:</strong><br/>${snap.lastSentSummary.map((s) => `• ${s}`).join('<br/>')}`;
      aiMemorySentEl.classList.remove('hidden');
    } else {
      aiMemorySentEl.classList.add('hidden');
    }
  }

  if (!aiMemoryListEl) return;
  aiMemoryListEl.innerHTML = '';
  if (totalCount === 0) {
    aiMemoryListEl.innerHTML = '<div style="font-size:11px;opacity:0.65;padding:3px 2px;">Aún vacía. Marca 👍 en una pieza que te guste para enseñarme tu estilo.</div>';
    return;
  }

  for (const item of snap.approved) {
    const row = document.createElement('div');
    row.className = 'rj-group-item';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    lbl.textContent = `👍 ${item.pieceLabel}: ${item.detailStyle} (${item.detailLevel})`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini-btn danger';
    del.textContent = '×';
    del.title = 'Borrar ejemplo';
    del.addEventListener('click', () => {
      aiMemory.deleteApproved(item.id);
      renderAiMemoryUI();
    });
    row.appendChild(lbl);
    row.appendChild(del);
    aiMemoryListEl.appendChild(row);
  }

  for (const note of snap.avoidNotes) {
    const row = document.createElement('div');
    row.className = 'rj-group-item';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#fca5a5;';
    lbl.textContent = `🚫 ${note.note}`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini-btn danger';
    del.textContent = '×';
    del.title = 'Borrar nota';
    del.addEventListener('click', () => {
      aiMemory.deleteAvoidNote(note.id);
      renderAiMemoryUI();
    });
    row.appendChild(lbl);
    row.appendChild(del);
    aiMemoryListEl.appendChild(row);
  }
}

function renderAiPiecesUI() {
  if (!aiPiecesListEl) return;
  const pieces = extractScenePieces(strokeManager);
  aiPiecesListEl.innerHTML = '';

  if (pieces.length === 0) {
    aiPiecesListEl.innerHTML = '<div style="font-size:11px;opacity:0.65;padding:4px 2px;">Dibuja primero tus piezas base (pared, techo, ventanas) o usa "A) IA parte".</div>';
    return;
  }

  for (const p of pieces) {
    const row = document.createElement('div');
    row.className = 'rj-group-item' + (p.locked ? ' active' : '');
    row.dataset.pieceId = String(p.pieceId);

    const lbl = document.createElement('span');
    lbl.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;';
    const detailTag = p.hasDetail ? (p.locked ? ' · 🔒' : ` · ${p.detailLabel || 'IA'}`) : '';
    lbl.textContent = `${p.name}${detailTag}`;
    lbl.title = p.detailStyle ? `Estilo actual: ${p.detailStyle}` : 'Sin detalle IA todavía';

    // Botón 👍 "Esto me gusta": bloquea la pieza contra regeneración total y guarda ejemplo en Memoria
    const btnLike = document.createElement('button');
    btnLike.type = 'button';
    btnLike.className = 'mini-btn' + (p.locked ? ' accent' : '');
    btnLike.textContent = p.locked ? '🔒' : '👍';
    btnLike.title = p.locked ? 'Bloqueada ("Esto me gusta") · Toca para desbloquear' : 'Esto me gusta (bloquear y guardar en mi memoria)';
    btnLike.dataset.action = 'lock';
    btnLike.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextLocked = !p.locked;
      setPieceAiLocked(strokeManager, p.pieceId, nextLocked);
      if (nextLocked) {
        const meta = p.detailGroupId != null ? strokeManager.groupMeta.get(p.detailGroupId) : null;
        aiMemory.recordApproval({
          pieceType: p.pieceType,
          pieceLabel: p.name,
          detailStyle: meta?.detailStyle || p.detailStyle || `detalle suave en ${p.name}`,
          palette: meta?.palette || [p.color],
          detailLevel: meta?.detailLevel || aiDetailLevel,
        });
        showToast(`👍 "${p.name}" bloqueada y guardada en tu memoria`);
      } else {
        showToast(`"${p.name}" desbloqueada`);
      }
      renderAiPiecesUI();
      renderAiMemoryUI();
    });

    // Botón ↻ "Regenerar esta parte": reemplaza SOLO el detalle de esta pieza (1 llamada)
    const btnRegen = document.createElement('button');
    btnRegen.type = 'button';
    btnRegen.className = 'mini-btn';
    btnRegen.textContent = '↻';
    btnRegen.title = 'Regenerar solo el detalle de esta pieza';
    btnRegen.dataset.action = 'regen-part';
    btnRegen.disabled = p.locked;
    btnRegen.addEventListener('click', (e) => {
      e.stopPropagation();
      runAiAssistant({ mode: 'detail_part', targetPieceId: p.pieceId, pieceForReject: p });
    });

    row.appendChild(lbl);
    row.appendChild(btnLike);
    row.appendChild(btnRegen);
    aiPiecesListEl.appendChild(row);
  }
}

function setAiModeUI(nextMode) {
  aiMode = nextMode === 'blockout' ? 'blockout' : 'detail';
  document.querySelectorAll('#ai-mode-row [data-ai-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.aiMode === aiMode);
  });
  aiPaneBlockout?.classList.toggle('hidden', aiMode !== 'blockout');
  aiPaneDetail?.classList.toggle('hidden', aiMode !== 'detail');
  if (aiMode === 'detail') renderAiPiecesUI();
}

function setAiLevelUI(level) {
  aiDetailLevel = ['poco', 'medio', 'mucho'].includes(level) ? level : 'poco';
  document.querySelectorAll('#ai-level-row [data-ai-level]').forEach((b) => {
    b.classList.toggle('active', b.dataset.aiLevel === aiDetailLevel);
  });
}

document.querySelectorAll('#ai-mode-row [data-ai-mode]').forEach((btn) => {
  btn.addEventListener('click', () => setAiModeUI(btn.dataset.aiMode));
});
document.querySelectorAll('#ai-level-row [data-ai-level]').forEach((btn) => {
  btn.addEventListener('click', () => setAiLevelUI(btn.dataset.aiLevel));
});

function toggleAiPopover(force) {
  const show = typeof force === 'boolean' ? force : aiRefinePopover?.classList.contains('hidden');
  aiRefinePopover?.classList.toggle('hidden', !show);
  btnAiToggle?.classList.toggle('active', Boolean(show));
  if (show) {
    stagePanelEl?.classList.add('hidden');
    btnStageToggle?.classList.remove('active');
    layersPanelEl?.classList.add('hidden');
    btnLayersToggle?.classList.remove('active');
    remoteJoystickEl?.classList.add('hidden');
    renderAiPiecesUI();
    renderAiMemoryUI();
  }
}
btnAiToggle?.addEventListener('click', () => toggleAiPopover());
document.getElementById('btn-ai-close')?.addEventListener('click', () => toggleAiPopover(false));
document.getElementById('btn-ai-memory-clear')?.addEventListener('click', () => {
  aiMemory.clearAll();
  renderAiMemoryUI();
  showToast('Memoria de gusto borrada');
});

document.getElementById('btn-ai-local')?.addEventListener('click', () => {
  const count = strokeManager.refineLocalCorners(0.24);
  if (aiStatusEl) {
    aiStatusEl.textContent = count > 0
      ? `⚡ ${count} trazos soldados localmente (puedes deshacer con ↶).`
      : 'Dibuja al menos 2 trazos primero.';
    aiStatusEl.classList.remove('hidden');
  }
  if (count > 0) showToast(`Esquinas soldadas (${count} trazos) ✓`);
});

async function runAiAssistant({ mode, targetPieceId = null, pieceForReject = null }) {
  const pieces = extractScenePieces(strokeManager);
  if (mode !== 'blockout') {
    const unlocked = targetPieceId != null
      ? pieces.filter((p) => p.pieceId === targetPieceId && !p.locked)
      : pieces.filter((p) => !p.locked);
    if (pieces.length === 0) {
      showToast('Dibuja primero tus piezas base o usa "A) IA parte"');
      return;
    }
    if (unlocked.length === 0) {
      showToast('Todas las piezas están bloqueadas con 👍. Desbloquea alguna para regenerar.');
      return;
    }
  }

  // Si está regenerando una parte que ya tenía detalle, registrar rechazo (al 2º guarda 1 nota "esto no")
  let rejectNotice = '';
  if (mode === 'detail_part' && pieceForReject?.hasDetail) {
    const rej = aiMemory.recordRejection({
      pieceType: pieceForReject.pieceType,
      pieceLabel: pieceForReject.name,
      rejectedStyle: pieceForReject.detailStyle,
    });
    if (rej.createdNote) {
      rejectNotice = ` · Guardé nota "${rej.createdNote.note}"`;
    }
  }

  const pieceTypes = mode === 'detail_part' && pieceForReject
    ? [pieceForReject.pieceType]
    : pieces.map((p) => p.pieceType);
  const memPayload = aiMemory.selectRelevantMemory(pieceTypes, 3);
  const screenshotBase64 = captureCanvasJpegBase64();

  // Preparar lista estructurada limpia (sin vectores internos) para enviar a Gemini
  const cleanPieces = pieces.map(({ _planeVecs, ...rest }) => rest);

  if (btnAiRun) btnAiRun.disabled = true;
  if (btnAiBlockout) btnAiBlockout.disabled = true;
  if (aiStatusEl) {
    aiStatusEl.textContent = mode === 'blockout'
      ? '✨ Creando estructura base (5–10 piezas)...'
      : (mode === 'detail_part'
        ? `✨ Regenerando solo "${pieceForReject?.name || 'esta parte'}"...`
        : '✨ Detallando tus piezas desbloqueadas...');
    aiStatusEl.classList.remove('hidden');
  }

  try {
    let data = null;
    let usedLocal = false;

    try {
      const res = await fetch('/api/ai-sketch-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          idea: inpAiHint?.value || '',
          detailLevel: aiDetailLevel,
          pieces: cleanPieces,
          targetPieceId,
          palette: SOFT_PALETTE,
          memory: { approved: memPayload.approved, avoidNotes: memPayload.avoidNotes },
          screenshotBase64,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.fallback) throw new Error(json.error || 'Sin Gemini');
      data = json;
    } catch {
      // Respaldo local estructurado cuando no está activo el backend de Vercel
      usedLocal = true;
      aiLocalVariantCounter++;
      data = generateLocalAiFallback({
        mode,
        idea: inpAiHint?.value || '',
        detailLevel: aiDetailLevel,
        pieces,
        targetPieceId,
        memory: memPayload,
        variantSeed: aiLocalVariantCounter,
      });
    }

    if (mode === 'blockout') {
      const resBlock = applyBlockoutAtomic(strokeManager, data.pieces);
      if (aiStatusEl) {
        aiStatusEl.innerHTML = `<strong>${data.summary || 'Estructura base lista'}</strong><br/><small>(${resBlock.pieceCount} piezas creadas · 1 Deshacer revierte todo)</small>`;
      }
      showToast(`Estructura base creada (${resBlock.pieceCount} piezas) 🧱`);
    } else {
      const resDet = applyPieceDetailsAtomic(strokeManager, data.pieceDetails, pieces, {
        targetPieceId,
        detailLevel: aiDetailLevel,
      });
      const warnHtml = resDet.warnings.length > 0
        ? `<br/><small style="color:#fbbf24;">⚠ ${resDet.warnings.join(' ')}</small>`
        : '';
      const modeTag = usedLocal ? ' · modo local' : '';
      if (aiStatusEl) {
        aiStatusEl.innerHTML = `<strong>${data.summary || 'Detalles listos'}</strong>${warnHtml}<br/><small>(${resDet.appliedCount} pieza(s) detalladas · 1 Deshacer vuelve atrás${modeTag}${rejectNotice})</small>`;
      }
      showToast(mode === 'detail_part'
        ? `Parte "${pieceForReject?.name}" regenerada ✨`
        : `Detalles IA listos (${resDet.appliedCount} piezas) ✨`);
    }

    renderAiPiecesUI();
    renderAiMemoryUI();
    renderGroupsList();
    renderLayersList();
  } finally {
    if (btnAiRun) btnAiRun.disabled = false;
    if (btnAiBlockout) btnAiBlockout.disabled = false;
  }
}

btnAiBlockout?.addEventListener('click', () => runAiAssistant({ mode: 'blockout' }));
btnAiRun?.addEventListener('click', () => runAiAssistant({ mode: 'detail_all' }));

// Mantener lista de piezas sincronizada cuando el usuario dibuja, borra o deshace
strokeManager.onChange(() => {
  renderGroupsList();
  renderLayersList();
  if (!aiRefinePopover?.classList.contains('hidden')) {
    renderAiPiecesUI();
  }
});

// =========================================================================
// 9C. ANIMACIONES LIGERAS (BISAGRA / VIENTO) + GOOGLE DRIVE (PARA ESTUDIO)
// =========================================================================
let animPlaying = false;
let animElapsed = 0;
const btnAnimPlay = document.getElementById('btn-anim-play');

function setAnimPlaying(playing) {
  animPlaying = Boolean(playing);
  if (!animPlaying) strokeManager.resetAnimationPose();
  if (btnAnimPlay) {
    btnAnimPlay.textContent = animPlaying ? '⏹ Detener Bisagra / Viento' : '▶ Previsualizar Bisagra / Viento';
    btnAnimPlay.classList.toggle('accent', animPlaying);
  }
}

document.getElementById('btn-rj-anim-hinge')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  strokeManager.setGroupAnimation(selectedGroupId, { type: 'hinge', angleDeg: 18, speed: 1.8 });
  setAnimPlaying(true);
  showToast('Animación Bisagra activada en grupo 🚪');
});
document.getElementById('btn-rj-anim-wind')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  strokeManager.setGroupAnimation(selectedGroupId, { type: 'wind', angleDeg: 12, speed: 1.4 });
  setAnimPlaying(true);
  showToast('Animación Viento activada en grupo 🍃');
});
document.getElementById('btn-rj-anim-none')?.addEventListener('click', () => {
  if (selectedGroupId == null) return;
  strokeManager.setGroupAnimation(selectedGroupId, { type: 'none' });
  showToast('Animación quitada del grupo ⏹');
});
btnAnimPlay?.addEventListener('click', () => setAnimPlaying(!animPlaying));

// Google Drive directo a GhibliStudio/assets-3d/ (aparece automático en studio.html)
const driveSync = new GoogleDriveSync();
const btnDriveConnect = document.getElementById('btn-drive-connect');
const btnDriveSave = document.getElementById('btn-drive-save');
const inpDriveName = document.getElementById('inp-drive-name');
const driveDrawingsListEl = document.getElementById('drive-drawings-list');

async function refreshDriveDrawings() {
  if (!driveDrawingsListEl || !driveSync.isConnected()) return;
  driveDrawingsListEl.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:3px 2px;">Cargando Drive...</div>';
  try {
    const files = await driveSync.listFiles('assets');
    const projects = files.filter((f) => /\.feather\.json$/i.test(f.name));
    driveDrawingsListEl.innerHTML = '';
    if (projects.length === 0) {
      driveDrawingsListEl.innerHTML = '<div style="font-size:11px;color:#9ea2ad;padding:3px 2px;">Sin dibujos guardados aún en Drive</div>';
      return;
    }
    for (const f of projects) {
      const row = document.createElement('div');
      row.className = 'rj-group-item';
      const cleanName = f.name.replace(/\.feather\.json$/i, '');
      row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">☁ ${cleanName}</span><span style="opacity:0.75;">Abrir</span>`;
      row.addEventListener('click', async () => {
        showToast(`Abriendo ${cleanName} desde Drive...`);
        try {
          const blob = await driveSync.downloadBlob(f.id);
          const data = JSON.parse(await blob.text());
          if (strokeManager.loadProject(data)) {
            if (inpDriveName) inpDriveName.value = cleanName;
            renderGroupsList();
            showToast(`${cleanName} cargado desde Drive ✓`);
          }
        } catch {
          showToast('Error al descargar proyecto desde Drive');
        }
      });
      driveDrawingsListEl.appendChild(row);
    }
  } catch {
    driveDrawingsListEl.innerHTML = '<div style="font-size:11px;color:#f3a3a3;padding:3px 2px;">No se pudo listar Drive</div>';
  }
}

driveSync.onStatusChange((connected) => {
  if (btnDriveConnect) {
    btnDriveConnect.textContent = connected ? '☁ Drive ON ✓' : '☁ Conectar Drive';
    btnDriveConnect.classList.toggle('accent', connected);
  }
  if (connected) refreshDriveDrawings();
});

btnDriveConnect?.addEventListener('click', async () => {
  if (driveSync.isConnected()) {
    await refreshDriveDrawings();
    showToast('Drive conectado ✓');
    return;
  }
  try {
    await driveSync.connect();
    showToast('Conectado a Google Drive ☁');
  } catch (err) {
    showToast(err?.message || 'No se pudo conectar Google Drive');
  }
});

btnDriveSave?.addEventListener('click', async () => {
  if (strokeManager.strokes.length === 0) {
    showToast('Dibuja algo primero para guardar en Drive');
    return;
  }
  try {
    if (!driveSync.isConnected()) {
      await driveSync.connect();
    }
    const rawName = (inpDriveName?.value || 'mi_modelo_feather').trim().replace(/[^a-zA-Z0-9_\-]/g, '_');
    const baseName = rawName || 'mi_modelo_feather';

    if (btnDriveSave) {
      btnDriveSave.disabled = true;
      btnDriveSave.textContent = '⏳ Subiendo...';
    }
    const prevSel = selectedGroupId;
    const wasAnim = animPlaying;
    setAnimPlaying(false);
    setSelectedGroup(null);

    // 1) Subir .glb listo para colocar en studio.html (GhibliStudio/assets-3d/)
    const glbBlob = await resourcesManager.buildGLBBlob(strokeManager.group);
    await driveSync.uploadBlob('assets', `${baseName}.glb`, glbBlob, 'model/gltf-binary', { overwrite: true });

    // 2) Subir proyecto editable .feather.json para poder reabrirlo y seguir editando
    const projectJson = strokeManager.serializeProject();
    await driveSync.uploadJson('assets', `${baseName}.feather.json`, projectJson, { overwrite: true });

    if (prevSel !== null) setSelectedGroup(prevSel);
    if (wasAnim) setAnimPlaying(true);
    await refreshDriveDrawings();
    showToast(`Guardado en Drive: ${baseName}.glb (listo en Studio) ☁✓`);
  } catch (err) {
    showToast(err?.message || 'Error al guardar en Drive');
  } finally {
    if (btnDriveSave) {
      btnDriveSave.disabled = false;
      btnDriveSave.textContent = '☁ Guardar en Drive';
    }
  }
});

// =========================================================================
// 10. BUCLE DE RENDER + ANIMACIÓN SUAVE + TURNTABLE 360° + BISAGRA/VIENTO + FPS
// =========================================================================
let fpsFrames = 0;
let fpsStart = performance.now();
let lastTickMs = performance.now();

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastTickMs) / 1000);
  lastTickMs = now;

  if (animPlaying || turntableRecording) {
    animElapsed += dt;
    strokeManager.updateAnimations(animElapsed);
  }

  if (camAnim) {
    const t = Math.min(1, (now - camAnim.startMs) / camAnim.durMs);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, ease);
    pivot.lerpVectors(camAnim.fromPivot, camAnim.toPivot, ease);
    camera.lookAt(pivot);
    if (t >= 1) camAnim = null;
  } else if (turntableActive) {
    _orbitOffset.copy(camera.position).sub(pivot);
    _orbitSpherical.setFromVector3(_orbitOffset);
    if (turntableRecording) {
      const frac = Math.min(1, (now - turntableRecStartMs) / TURNTABLE_DURATION_MS);
      _orbitSpherical.theta = turntableRecStartTheta + frac * Math.PI * 2;
      _orbitOffset.setFromSpherical(_orbitSpherical);
      camera.position.copy(pivot).add(_orbitOffset);
      camera.lookAt(pivot);
      if (frac >= 1) stopTurntable();
    } else {
      _orbitSpherical.theta += dt * ((Math.PI * 2) / (TURNTABLE_DURATION_MS / 1000));
      _orbitOffset.setFromSpherical(_orbitSpherical);
      camera.position.copy(pivot).add(_orbitOffset);
      camera.lookAt(pivot);
    }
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
