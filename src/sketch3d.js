import './sketch3d.css';
import * as THREE from 'three';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import { Guide3DManager } from './sketch3d/Guide3DManager.js';
import { Stroke3DManager } from './sketch3d/Stroke3DManager.js';

// =========================================================================
// 1. LIENZO 3D VACÍO ESTILO FEATHER 3D (PROTAGONISTA CENTRAL, CERO ISLA)
// =========================================================================
const stageEl = document.getElementById('sketch-stage');
const overlay2D = document.getElementById('sketch-overlay-2d');
const toastEl = document.getElementById('sk-toast');
const versionEl = document.getElementById('sk-version');
const strokeCountEl = document.getElementById('sk-stroke-count');
const fpsPillEl = document.getElementById('sk-fps-pill');
const chkLiteEl = document.getElementById('chk-sk-lite');
const guideSubbar = document.getElementById('guide-subbar');
const penTestPopover = document.getElementById('pen-test-popover');
const btnPenTest = document.getElementById('btn-sk-pen-test');

if (versionEl) {
  const tag = typeof __STUDIO_BUILD__ !== 'undefined' ? __STUDIO_BUILD__ : 'dev';
  versionEl.textContent = `Sketch3D ${tag} · Ctrl+Shift+R`;
}

let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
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
// Fondo papel crema cálido de ilustración (sin cielo ni isla)
scene.background = new THREE.Color('#f5efe0');

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 200);
const pivot = new THREE.Vector3(0, 1.6, 0);
camera.position.set(0, 2.4, 9.5);
camera.lookAt(pivot);

// Iluminación suave neutra para volumen limpio
const hemiLight = new THREE.HemisphereLight(0xfff9ee, 0xd8cbb8, 1.15);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xfff4df, 0.75);
dirLight.position.set(6, 10, 8);
scene.add(dirLight);

// Referencia de piso mínima y sutil (cruz + cuadrícula tenue para no perder el horizonte)
const floorGrid = new THREE.GridHelper(12, 12, 0xc4b59c, 0xded3be);
floorGrid.position.y = 0;
floorGrid.material.transparent = true;
floorGrid.material.opacity = 0.45;
scene.add(floorGrid);

// =========================================================================
// 2. MODO LIVIANO (AUTO-DETECCIÓN SURFACE PRO 6 / INTEL UHD 620)
// =========================================================================
const liteMode = new LiteModeManager({
  renderer,
  sunLight: dirLight,
  onResize: () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
  },
});

if (liteMode.autoDetected) {
  liteMode.setEnabled(true);
}
if (chkLiteEl) {
  chkLiteEl.checked = liteMode.enabled;
  chkLiteEl.addEventListener('change', (e) => {
    liteMode.setEnabled(e.target.checked);
    showToast(e.target.checked ? 'Modo liviano ON (0.58× · 60fps Surface)' : 'Modo liviano OFF');
  });
}

// =========================================================================
// 3. GUÍA 3D + TRAZOS 3D CON OVERLAY 2D DE BAJA LATENCIA
// =========================================================================
const guideManager = new Guide3DManager(scene);
const strokeManager = new Stroke3DManager(scene, overlay2D, guideManager);
strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);

strokeManager.onChange((count) => {
  if (strokeCountEl) strokeCountEl.textContent = `${count} trazo${count === 1 ? '' : 's'}`;
});

// Herramienta activa: 'ink' | 'guide' | 'eraser'
let activeTool = 'ink';

function setActiveTool(tool) {
  activeTool = tool;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === activeTool);
  });
  guideSubbar?.classList.toggle('hidden', activeTool !== 'guide');
}

document.querySelectorAll('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => setActiveTool(btn.dataset.tool));
});

// Panel de gestión de Guías / Ejes 3D (seleccionar, ocultar o borrar cada guía)
const btnGuides = document.getElementById('btn-sk-guides');
const guidesPopover = document.getElementById('guides-popover');
const guidesListEl = document.getElementById('guides-list');
let guidesOpen = false;

function renderGuidesList(guides, activeId) {
  if (btnGuides) btnGuides.textContent = `📐 Guías (${guides.length})`;
  if (!guidesListEl) return;
  guidesListEl.innerHTML = '';

  if (guides.length === 0) {
    guidesListEl.innerHTML = '<div class="guide-empty">Sin guías activas. Usa 📐 Guía 3D para crear una.</div>';
    return;
  }

  guides.forEach((g) => {
    const row = document.createElement('div');
    row.className = `guide-row${g.id === activeId ? ' active' : ''}`;

    const label = document.createElement('span');
    label.textContent = g.id === activeId ? `● ${g.name}` : g.name;
    label.style.flex = '1';
    row.appendChild(label);

    const acts = document.createElement('div');
    acts.className = 'guide-row-actions';

    const visBtn = document.createElement('button');
    visBtn.type = 'button';
    visBtn.className = `mini-btn${g.visible ? ' active' : ''}`;
    visBtn.textContent = g.visible ? '👁' : '🚫';
    visBtn.title = g.visible ? 'Ocultar esta guía' : 'Mostrar esta guía';
    visBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      guideManager.toggleGuideVisible(g.id);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn danger-txt';
    delBtn.textContent = '×';
    delBtn.title = 'Borrar esta guía';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      guideManager.removeGuide(g.id);
      showToast(`${g.name} eliminada`);
    });

    acts.appendChild(visBtn);
    acts.appendChild(delBtn);
    row.appendChild(acts);

    row.addEventListener('click', () => {
      guideManager.selectGuide(g.id);
      showToast(`Activa: ${g.name}`);
    });
    guidesListEl.appendChild(row);
  });
}

guideManager.onChange(renderGuidesList);
renderGuidesList(guideManager.guides, guideManager.activeGuideId);

btnGuides?.addEventListener('click', () => {
  guidesOpen = !guidesOpen;
  guidesPopover?.classList.toggle('hidden', !guidesOpen);
  btnGuides.classList.toggle('active', guidesOpen);
  if (guidesOpen && penTestOpen) {
    penTestOpen = false;
    penTestPopover?.classList.add('hidden');
    btnPenTest?.classList.remove('active');
    penTestPanel.setActive(false);
  }
});

document.getElementById('btn-guides-clear-all')?.addEventListener('click', () => {
  if (guideManager.guides.length === 0) return;
  guideManager.clearAllGuides();
  showToast('Todas las guías eliminadas');
});

// Opciones de Guía 3D (primitivas + rotar/escalar)
document.querySelectorAll('[data-guide-prim]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const kind = btn.dataset.guidePrim;
    guideManager.addPrimitiveGuide(kind, pivot);
    document.getElementById('btn-sk-guide-vis')?.classList.add('active');
    showToast(`Agregada: ${btn.textContent}`);
    setActiveTool('ink');
  });
});

document.getElementById('btn-guide-rot')?.addEventListener('click', () => {
  guideManager.rotateActiveGuideY(15);
});
document.getElementById('btn-guide-smaller')?.addEventListener('click', () => {
  guideManager.scaleActiveGuide(0.85);
});
document.getElementById('btn-guide-bigger')?.addEventListener('click', () => {
  guideManager.scaleActiveGuide(1.18);
});

document.getElementById('btn-sk-guide-vis')?.addEventListener('click', (e) => {
  const vis = guideManager.toggleVisible();
  e.currentTarget.classList.toggle('active', vis);
  showToast(vis ? 'Guía 3D visible' : 'Guía 3D oculta (vista limpia)');
});

document.getElementById('btn-sk-mirror')?.addEventListener('click', (e) => {
  strokeManager.mirrorX = !strokeManager.mirrorX;
  e.currentTarget.classList.toggle('active', strokeManager.mirrorX);
  showToast(strokeManager.mirrorX ? 'Espejo X activado 🪞' : 'Espejo X desactivado');
});

document.getElementById('btn-sk-undo')?.addEventListener('click', () => {
  if (strokeManager.undo()) showToast('Deshacer');
});
document.getElementById('btn-sk-redo')?.addEventListener('click', () => {
  if (strokeManager.redo()) showToast('Rehacer');
});

document.getElementById('btn-sk-clear')?.addEventListener('click', () => {
  if (strokeManager.strokes.length === 0) return;
  strokeManager.clearAll();
  showToast('Lienzo limpio');
});

document.getElementById('btn-sk-reset-cam')?.addEventListener('click', () => {
  pivot.set(0, 1.6, 0);
  camera.position.set(0, 2.4, 9.5);
  camera.lookAt(pivot);
});

// Paleta y grosor
document.querySelectorAll('#sk-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    strokeManager.color = btn.dataset.color;
    document.querySelectorAll('#sk-swatches .swatch').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.getElementById('sl-sk-width')?.addEventListener('input', (e) => {
  strokeManager.baseWidth = Number(e.target.value) || 0.055;
});

// =========================================================================
// 4. PANEL DE PRUEBA SURFACE PEN (COLAPSABLE)
// =========================================================================
const penTestPanel = new PenTestPanel(document.getElementById('pen-test-mount'));
let penTestOpen = false;
btnPenTest?.addEventListener('click', () => {
  penTestOpen = !penTestOpen;
  penTestPopover?.classList.toggle('hidden', !penTestOpen);
  btnPenTest.classList.toggle('active', penTestOpen);
  penTestPanel.setActive(penTestOpen);
});

// =========================================================================
// 5. ENTRADA SURFACE PEN + GESTOS TÁCTILES SOBRE EL LIENZO 3D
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

const penInput = new SurfacePenInput(renderer.domElement, {
  onTelemetry: (t) => {
    if (penTestOpen) penTestPanel.updateTelemetry(t);
  },
  onOrbitDelta: (dx, dy) => applyOrbit(dx, dy),
  onPinchPan: (scaleDelta, dx, dy) => applyPinchPan(scaleDelta, dx, dy),
  onStrokeStart: (pt) => {
    if (pt.isEraser || activeTool === 'eraser') {
      isErasingDrag = true;
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }
    isErasingDrag = false;
    strokeManager.beginStroke(pt, activeTool === 'guide' ? 'guide' : 'ink');
  },
  onStrokePoint: (pt) => {
    if (isErasingDrag || pt.isEraser || activeTool === 'eraser') {
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }
    strokeManager.appendPoint(pt);
  },
  onStrokeEnd: () => {
    if (isErasingDrag) {
      isErasingDrag = false;
      return;
    }
    const res = strokeManager.endStroke(window.innerWidth, window.innerHeight, camera, pivot);
    if (res?.kind === 'guide') {
      showToast('Guía 3D extruida ✨ Ahora dibuja encima con Tinta');
      setActiveTool('ink');
    }
  },
  onUndo: () => {
    if (strokeManager.undo()) showToast('Deshacer (2 dedos)');
  },
  onRedo: () => {
    if (strokeManager.redo()) showToast('Rehacer (3 dedos)');
  },
});
penInput.attach();

// Rueda del ratón y clic derecho (fallback cómodo en PC de escritorio sin pantalla táctil)
let rmbOrbit = false;
let rmbX = 0;
let rmbY = 0;
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY > 0 ? 0.9 : 1.1;
  applyPinchPan(factor, 0, 0);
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

// Atajos de teclado (Ctrl+Z / Ctrl+Y)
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
});

// =========================================================================
// 6. BUCLE DE RENDER + CONTADOR FPS EN VIVO
// =========================================================================
let fpsFrames = 0;
let fpsStart = performance.now();
let minFps = Infinity;

function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);

  fpsFrames++;
  const now = performance.now();
  const dt = (now - fpsStart) / 1000;
  if (dt >= 0.5) {
    const fps = Math.round(fpsFrames / dt);
    if (fps > 0 && fps < minFps) minFps = fps;
    if (fpsPillEl) {
      const minTxt = Number.isFinite(minFps) ? ` (mín ${minFps})` : '';
      fpsPillEl.textContent = `${fps} fps${minTxt}`;
    }
    fpsFrames = 0;
    fpsStart = now;
  }
  if (penTestOpen) penTestPanel.tickFps();
}

animate();
