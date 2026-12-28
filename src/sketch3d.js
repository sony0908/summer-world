import './sketch3d.css';
import * as THREE from 'three';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import { Guide3DManager } from './sketch3d/Guide3DManager.js';
import { Stroke3DManager } from './sketch3d/Stroke3DManager.js';

const DARK_MODE_KEY = 'sketch3d_dark_mode_v1';

// =========================================================================
// 1. LIENZO 3D FIEL A FEATHER 3D (PASO 1: GUÍA 3D -> PASO 2: DIBUJAR EN GUÍA)
// =========================================================================
const stageEl = document.getElementById('sketch-stage');
const overlay2D = document.getElementById('sketch-overlay-2d');
const toastEl = document.getElementById('sk-toast');
const versionEl = document.getElementById('sk-version');
const fpsPillEl = document.getElementById('sk-fps-pill');
const btnLiteEl = document.getElementById('btn-sk-lite');
const btnDarkEl = document.getElementById('btn-sk-dark');
const brushPopover = document.getElementById('brush-popover');
const penTestPopover = document.getElementById('pen-test-popover');
const btnPenTest = document.getElementById('btn-sk-pen-test');
const remoteJoystickEl = document.getElementById('remote-joystick');
const rjPadEl = document.getElementById('rj-pad');
const rjKnobEl = document.getElementById('rj-knob');

const btnGuideClose = document.getElementById('btn-guide-close');
const guideCloseLabel = document.getElementById('guide-close-label');
const guideHintPill = document.getElementById('guide-hint-pill');
const modePillEl = document.getElementById('sketch-mode-pill');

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
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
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
camera.position.set(0, 2.4, 9.5);
camera.lookAt(pivot);

const hemiLight = new THREE.HemisphereLight(0xfff9ee, 0xd8cbb8, 1.15);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xfff4df, 0.75);
dirLight.position.set(6, 10, 8);
scene.add(dirLight);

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
// 3. GUÍA 3D FIEL A FEATHER + TRAZOS + MODO OSCURO
// =========================================================================
const guideManager = new Guide3DManager(scene);
const strokeManager = new Stroke3DManager(scene, overlay2D, guideManager);
strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);
strokeManager.onHoldClean((msg) => showToast(msg));

function syncGuideUI() {
  const hasGuide = guideManager.hasGuide;
  btnGuideClose?.classList.toggle('hidden', !hasGuide);
  guideHintPill?.classList.toggle('hidden', hasGuide);
  modePillEl?.classList.toggle('hidden', !hasGuide);
  if (!hasGuide && activeTool === 'bend') {
    setActiveTool('ink');
  }
  if (guideCloseLabel) {
    guideCloseLabel.textContent = 'Guía 3D';
  }
}
strokeManager.onGuideStateChange(() => syncGuideUI());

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

// Herramienta activa: 'ink' | 'paint' | 'eraser' | 'select' | 'bend'
let activeTool = 'ink';
let selectedGroupId = null;

function setSelectedGroup(groupId) {
  selectedGroupId = groupId;
  remoteJoystickEl?.classList.toggle('hidden', selectedGroupId === null);
}

function setActiveTool(tool) {
  activeTool = tool;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === activeTool);
  });

  if (activeTool !== 'select') {
    setSelectedGroup(null);
  }
  if (activeTool === 'bend' && guideManager.hasGuide) {
    showToast('Arrastra arriba/abajo para doblar la Guía 3D');
  }
}

document.querySelectorAll('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => setActiveTool(btn.dataset.tool));
});

// =========================================================================
// 4. BOTÓN × DE GUÍA 3D (TOQUE = CERRAR · ←→ = OPACIDAD · ↑ = GUARDAR)
// =========================================================================
let gcDown = false;
let gcStartX = 0;
let gcStartY = 0;
let gcStartOpacity = 0.22;
let gcMode = 'tap'; // 'tap' | 'opacity' | 'save'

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
      showToast('Guía cerrada · Traza la siguiente Guía 3D');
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
// 5. BARRA IZQUIERDA DE PINCEL (COLOR + SLIDERS VERTICALES DIRECTOS)
// =========================================================================
const btnColorDot = document.getElementById('btn-sk-color');
const inpColor = document.getElementById('inp-sk-color');
const slWidth = document.getElementById('sl-sk-width');
const valWidth = document.getElementById('val-sk-width');
const slOpacity = document.getElementById('sl-sk-opacity');
const valOpacity = document.getElementById('val-sk-opacity');

function setBrushColor(hex) {
  strokeManager.color = hex;
  if (btnColorDot) btnColorDot.style.background = hex;
  if (inpColor) inpColor.value = hex;
  document.querySelectorAll('#sk-swatches .swatch').forEach((b) => {
    b.classList.toggle('active', b.dataset.color?.toLowerCase() === hex.toLowerCase());
  });
}

btnColorDot?.addEventListener('click', () => {
  brushPopover?.classList.toggle('hidden');
});

document.querySelectorAll('#sk-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    setBrushColor(btn.dataset.color);
    brushPopover?.classList.add('hidden');
  });
});
inpColor?.addEventListener('input', (e) => setBrushColor(e.target.value));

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
  strokeManager.clearAll();
  guideManager.clearAll();
  syncGuideUI();
  showToast('Lienzo en blanco');
});

document.getElementById('btn-sk-reset-cam')?.addEventListener('click', () => {
  pivot.set(0, 1.6, 0);
  camera.position.set(0, 2.4, 9.5);
  camera.lookAt(pivot);
});

// =========================================================================
// 6. CONTROL REMOTO JOYSTICK EN EL BORDE (MOVER / ROTAR / ESCALAR GRUPO)
// =========================================================================
document.getElementById('btn-rj-close')?.addEventListener('click', () => setSelectedGroup(null));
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

// =========================================================================
// 7. PANEL DE PRUEBA SURFACE PEN (COLAPSABLE)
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
// 8. NAVEGACIÓN LIBRE (ORBITAR NUNCA CAMBIA NI MUEVE LA GUÍA 3D ACTIVA)
// =========================================================================
const _orbitOffset = new THREE.Vector3();
const _orbitSpherical = new THREE.Spherical();
const _panRight = new THREE.Vector3();
const _panUp = new THREE.Vector3();

function applyOrbit(dx, dy) {
  _orbitOffset.copy(camera.position).sub(pivot);
  _orbitSpherical.setFromVector3(_orbitOffset);
  _orbitSpherical.theta -= dx * 0.006;
  _orbitSpherical.phi = THREE.MathUtils.clamp(_orbitSpherical.phi - dy * 0.006, 0.08, Math.PI - 0.08);
  _orbitOffset.setFromSpherical(_orbitSpherical);
  camera.position.copy(pivot).add(_orbitOffset);
  camera.lookAt(pivot);
}

function applyPinchPan(scaleDelta, dx, dy) {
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

const penInput = new SurfacePenInput(renderer.domElement, {
  onTelemetry: (t) => {
    if (penTestOpen) penTestPanel.updateTelemetry(t);
  },
  onOrbitDelta: (dx, dy) => applyOrbit(dx, dy),
  onPinchPan: (scaleDelta, dx, dy) => applyPinchPan(scaleDelta, dx, dy),
  onStrokeStart: (pt) => {
    brushPopover?.classList.add('hidden');

    // Goma (extremo goma del Surface Pen o herramienta Borrador)
    if (pt.isEraser || activeTool === 'eraser') {
      isErasingDrag = true;
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }

    // Modo Doblar Guía 3D
    if (activeTool === 'bend' && guideManager.hasGuide) {
      bendDragY = pt.y;
      return;
    }

    // Modo Seleccionar grupo -> abre Joystick remoto en el borde
    if (activeTool === 'select') {
      const picked = strokeManager.pickStrokeAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      if (picked) {
        setSelectedGroup(picked.groupId);
        showToast('Grupo seleccionado (usa el control abajo a la derecha)');
      } else {
        setSelectedGroup(null);
      }
      return;
    }

    isErasingDrag = false;

    // CICLO REAL DE FEATHER 3D:
    // Paso 1: si NO hay Guía 3D abierta, tu trazo crea la Guía 3D
    if (!guideManager.hasGuide) {
      strokeManager.beginStroke(pt, 'guide');
      return;
    }

    // Paso 2: si SÍ hay Guía 3D abierta, dibujas o pintas sobre ella
    strokeManager.beginStroke(pt, activeTool === 'paint' ? 'paint' : 'ink');
  },
  onStrokePoint: (pt) => {
    if (activeTool === 'bend' && guideManager.hasGuide) {
      const dyNorm = (bendDragY - pt.y) / Math.max(120, window.innerHeight * 0.4);
      bendDragY = pt.y;
      guideManager.applyBendFromDrag(dyNorm);
      return;
    }
    if (activeTool === 'select') return;
    if (isErasingDrag || pt.isEraser || activeTool === 'eraser') {
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }
    strokeManager.appendPoint(pt);
  },
  onStrokeEnd: () => {
    if (activeTool === 'bend' || activeTool === 'select') return;
    if (isErasingDrag) {
      isErasingDrag = false;
      return;
    }
    const res = strokeManager.endStroke(window.innerWidth, window.innerHeight, camera, pivot);
    if (res?.kind === 'guide') {
      showToast('Guía 3D lista · Orbita y dibuja encima (toca × para cerrarla)');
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
// 9. BUCLE DE RENDER + FPS EN VIVO
// =========================================================================
let fpsFrames = 0;
let fpsStart = performance.now();

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();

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
