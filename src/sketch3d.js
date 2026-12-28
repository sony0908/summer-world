import './sketch3d.css';
import * as THREE from 'three';
import { SurfacePenInput } from './sketch3d/SurfacePenInput.js';
import { LiteModeManager } from './sketch3d/LiteModeManager.js';
import { PenTestPanel } from './sketch3d/PenTestPanel.js';
import { Guide3DManager } from './sketch3d/Guide3DManager.js';
import { Stroke3DManager } from './sketch3d/Stroke3DManager.js';
import { SelectionJoystick3D } from './sketch3d/SelectionJoystick3D.js';

const DARK_MODE_KEY = 'sketch3d_dark_mode_v1';

// =========================================================================
// 1. LIENZO 3D VACÍO ESTILO FEATHER 3D (CLARO / OSCURO)
// =========================================================================
const stageEl = document.getElementById('sketch-stage');
const overlay2D = document.getElementById('sketch-overlay-2d');
const toastEl = document.getElementById('sk-toast');
const versionEl = document.getElementById('sk-version');
const strokeCountEl = document.getElementById('sk-stroke-count');
const guideCountEl = document.getElementById('sk-guide-count');
const fpsPillEl = document.getElementById('sk-fps-pill');
const btnLiteEl = document.getElementById('btn-sk-lite');
const btnDarkEl = document.getElementById('btn-sk-dark');
const guideSubbar = document.getElementById('guide-subbar');
const brushPopover = document.getElementById('brush-popover');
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

// Rejilla de piso sutil (cambia color con Modo Oscuro)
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
    isDark ? 0x3b404b : 0xbcb9b0,
    isDark ? 0x2a2d35 : 0xd9d6ce
  );
  floorGrid.position.y = 0;
  floorGrid.material.transparent = true;
  floorGrid.material.opacity = isDark ? 0.55 : 0.48;
  scene.add(floorGrid);
}
rebuildFloorGrid(false);

// =========================================================================
// 2. MODO LIVIANO (AUTO-DETECCIÓN SURFACE PRO 6 / INTEL UHD 620)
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
  showToast(liteMode.enabled ? 'Modo liviano ON (0.58× · 60fps)' : 'Modo liviano OFF');
});

// =========================================================================
// 3. GUÍA 3D + TRAZOS 3D (LÁPIZ + COLOR/ACUARELA) + MODO OSCURO
// =========================================================================
const guideManager = new Guide3DManager(scene);
const strokeManager = new Stroke3DManager(scene, overlay2D, guideManager);
strokeManager.resizeOverlay(window.innerWidth, window.innerHeight);

strokeManager.onChange((count) => {
  if (strokeCountEl) strokeCountEl.textContent = String(count);
});

// Modo Oscuro / Claro persistido en localStorage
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

  // Cambiar color por defecto automáticamente si estaba en el extremo opuesto
  if (isDarkMode && strokeManager.color.toLowerCase() === '#2b241d') {
    setBrushColor('#e8e2d5');
  } else if (!isDarkMode && strokeManager.color.toLowerCase() === '#e8e2d5') {
    setBrushColor('#2b241d');
  }

  try { localStorage.setItem(DARK_MODE_KEY, isDarkMode ? '1' : '0'); } catch { /* ignore */ }
  if (!silent) showToast(isDarkMode ? 'Modo oscuro activado 🌙' : 'Modo claro (papel) ☀');
}

btnDarkEl?.addEventListener('click', () => setDarkMode(!isDarkMode));

// Herramienta activa: 'ink' | 'paint' | 'guide' | 'eraser'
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

// Modo de limpieza de perfil de guía (Recto / Suave / Libre)
document.querySelectorAll('[data-profile-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.profileMode;
    guideManager.setProfileMode(mode);
    document.querySelectorAll('[data-profile-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    showToast(`Perfil de guía: ${btn.textContent}`);
  });
});

// Color, grosor y opacidad (barra izquierda estilo Feather)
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

function toggleBrushPopover() {
  brushPopover?.classList.toggle('hidden');
}

btnColorDot?.addEventListener('click', toggleBrushPopover);
document.getElementById('btn-w-toggle')?.addEventListener('click', toggleBrushPopover);
document.getElementById('btn-op-toggle')?.addEventListener('click', toggleBrushPopover);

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

// =========================================================================
// 4. PANEL DE GUÍAS / EJES 3D (SELECCIONAR, OCULTAR, BORRAR)
// =========================================================================
const btnGuides = document.getElementById('btn-sk-guides');
const guidesPopover = document.getElementById('guides-popover');
const guidesListEl = document.getElementById('guides-list');
let guidesOpen = false;

function renderGuidesList(guides, activeId) {
  if (guideCountEl) guideCountEl.textContent = String(guides.length);
  if (!guidesListEl) return;
  guidesListEl.innerHTML = '';

  if (guides.length === 0) {
    guidesListEl.innerHTML = '<div class="guide-empty">Sin guías activas. Usa 📐 Guía para crear una.</div>';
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
    visBtn.title = g.visible ? 'Ocultar guía' : 'Mostrar guía';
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

document.querySelectorAll('[data-guide-prim]').forEach((btn) => {
  btn.addEventListener('click', () => {
    guideManager.addPrimitiveGuide(btn.dataset.guidePrim, pivot);
    document.getElementById('btn-sk-guide-vis')?.classList.add('active');
    showToast(`Agregada: ${btn.textContent}`);
    setActiveTool('ink');
  });
});

document.getElementById('btn-guide-rot')?.addEventListener('click', () => guideManager.rotateActiveGuideY(15));
document.getElementById('btn-guide-smaller')?.addEventListener('click', () => guideManager.scaleActiveGuide(0.85));
document.getElementById('btn-guide-bigger')?.addEventListener('click', () => guideManager.scaleActiveGuide(1.18));

document.getElementById('btn-sk-guide-vis')?.addEventListener('click', (e) => {
  const vis = guideManager.toggleVisible();
  e.currentTarget.classList.toggle('active', vis);
  showToast(vis ? 'Guías visibles' : 'Guías ocultas');
});

document.getElementById('btn-sk-mirror')?.addEventListener('click', (e) => {
  strokeManager.mirrorX = !strokeManager.mirrorX;
  e.currentTarget.classList.toggle('active', strokeManager.mirrorX);
  showToast(strokeManager.mirrorX ? 'Espejo X ON 🪞' : 'Espejo X OFF');
});

document.getElementById('btn-sk-undo')?.addEventListener('click', () => {
  if (strokeManager.undo()) showToast('Deshacer');
});
document.getElementById('btn-sk-redo')?.addEventListener('click', () => {
  if (strokeManager.redo()) showToast('Rehacer');
});

const joystick3D = new SelectionJoystick3D(scene);
const snapDotEl = document.getElementById('snap-dot');
const railDepthTagEl = document.getElementById('rail-depth-tag');

function hideSnapDot() {
  snapDotEl?.classList.add('hidden');
}

function updateSnapIndicator(pt) {
  const active = guideManager.getActiveGuide();
  if (!active || !guideManager.visible || !active.visible || activeTool === 'move' || activeTool === 'guide' || activeTool === 'eraser') {
    hideSnapDot();
    return;
  }
  const hit = guideManager.projectScreenToGuide(pt.x, pt.y, window.innerWidth, window.innerHeight, camera, pivot);
  if (!hit || !hit.hitGuide) {
    hideSnapDot();
    return;
  }
  const snap = guideManager.snapPointToActiveRails(hit.point, window.innerWidth, window.innerHeight, camera, 20);
  if (snap && snapDotEl) {
    snapDotEl.style.left = `${snap.screenX}px`;
    snapDotEl.style.top = `${snap.screenY}px`;
    snapDotEl.classList.remove('hidden');
  } else {
    hideSnapDot();
  }
}

document.getElementById('btn-sk-new-face')?.addEventListener('click', () => {
  joystick3D.detach();
  guideManager.deactivateGuide();
  hideSnapDot();
  setActiveTool('ink');
  showToast('Nueva cara lista: rota y dibuja para extruir nuevos rieles');
});

document.getElementById('btn-sk-clear')?.addEventListener('click', () => {
  joystick3D.detach();
  strokeManager.clearAll();
  guideManager.clearAllGuides();
  hideSnapDot();
  showToast('Lienzo vacío: tu primer trazo creará Guía + Rieles');
});

document.getElementById('btn-sk-reset-cam')?.addEventListener('click', () => {
  pivot.set(0, 1.6, 0);
  camera.position.set(0, 2.4, 9.5);
  camera.lookAt(pivot);
});

// =========================================================================
// 5. PANEL DE PRUEBA SURFACE PEN (COLAPSABLE)
// =========================================================================
const penTestPanel = new PenTestPanel(document.getElementById('pen-test-mount'));
let penTestOpen = false;
btnPenTest?.addEventListener('click', () => {
  penTestOpen = !penTestOpen;
  penTestPopover?.classList.toggle('hidden', !penTestOpen);
  btnPenTest.classList.toggle('active', penTestOpen);
  penTestPanel.setActive(penTestOpen);
  if (penTestOpen && guidesOpen) {
    guidesOpen = false;
    guidesPopover?.classList.add('hidden');
    btnGuides?.classList.remove('active');
  }
});

// Restaurar preferencia de Modo Oscuro guardada
try {
  if (localStorage.getItem(DARK_MODE_KEY) === '1') {
    setDarkMode(true, { silent: true });
  }
} catch { /* ignore */ }

// =========================================================================
// 6. ENTRADA SURFACE PEN + GESTOS TÁCTILES + RIELES + JOYSTICK 3D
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
let draggingRailArrow = null; // { guide, railStart }
let draggingJoystick = false;

const penInput = new SurfacePenInput(renderer.domElement, {
  onTelemetry: (t) => {
    if (penTestOpen) penTestPanel.updateTelemetry(t);
  },
  onOrbitDelta: (dx, dy) => applyOrbit(dx, dy),
  onPinchPan: (scaleDelta, dx, dy) => applyPinchPan(scaleDelta, dx, dy),
  onStrokeStart: (pt) => {
    brushPopover?.classList.add('hidden');

    // 1) Prioridad: arrastrar punta de flecha de un riel para ajustar profundidad
    const railHit = guideManager.pickActiveRailArrow(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
    if (railHit) {
      draggingRailArrow = railHit;
      if (railDepthTagEl) {
        railDepthTagEl.textContent = `${railHit.guide.depth.toFixed(1)} m`;
        railDepthTagEl.style.left = `${pt.x}px`;
        railDepthTagEl.style.top = `${pt.y}px`;
        railDepthTagEl.classList.remove('hidden');
      }
      return;
    }

    // 2) Modo Joystick 3D (mover trazos ya dibujados, separado de los rieles)
    if (activeTool === 'move') {
      if (joystick3D.tryBeginDrag(pt.x, pt.y, window.innerWidth, window.innerHeight, camera)) {
        draggingJoystick = true;
        return;
      }
      const picked = strokeManager.pickStrokeAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      if (picked) {
        joystick3D.attach(picked.mesh);
        showToast('Trazo seleccionado: arrastra un eje X/Y/Z');
      } else {
        joystick3D.detach();
      }
      return;
    }

    // 3) Goma (extremo goma del Surface Pen o herramienta Goma)
    if (pt.isEraser || activeTool === 'eraser') {
      isErasingDrag = true;
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }

    // 4) Dibujo normal (Lápiz / Color / Guía manual)
    joystick3D.detach();
    isErasingDrag = false;
    strokeManager.beginStroke(pt, activeTool);
    updateSnapIndicator(pt);
  },
  onStrokePoint: (pt) => {
    if (draggingRailArrow) {
      const nextDepth = guideManager.computeDepthFromDrag(
        pt.x, pt.y, window.innerWidth, window.innerHeight, camera,
        draggingRailArrow.railStart, draggingRailArrow.guide.extrudeDir
      );
      if (nextDepth != null) {
        guideManager.setActiveGuideDepth(nextDepth);
        if (railDepthTagEl) {
          railDepthTagEl.textContent = `${nextDepth.toFixed(1)} m`;
          railDepthTagEl.style.left = `${pt.x}px`;
          railDepthTagEl.style.top = `${pt.y}px`;
        }
      }
      return;
    }
    if (draggingJoystick) {
      joystick3D.updateDrag(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }
    if (isErasingDrag || pt.isEraser || activeTool === 'eraser') {
      strokeManager.eraseAtScreen(pt.x, pt.y, window.innerWidth, window.innerHeight, camera);
      return;
    }
    strokeManager.appendPoint(pt);
    updateSnapIndicator(pt);
  },
  onStrokeEnd: () => {
    hideSnapDot();
    if (draggingRailArrow) {
      draggingRailArrow = null;
      railDepthTagEl?.classList.add('hidden');
      return;
    }
    if (draggingJoystick) {
      draggingJoystick = false;
      joystick3D.endDrag();
      return;
    }
    if (isErasingDrag) {
      isErasingDrag = false;
      return;
    }
    const res = strokeManager.endStroke(window.innerWidth, window.innerHeight, camera, pivot);
    if (res?.kind === 'guide') {
      showToast('Guía + Rieles creados ✨ Rota y dibuja encima');
      setActiveTool('ink');
    } else if (res?.autoGuide) {
      showToast('Guía + Rieles automáticos ✨ Rota para dibujar otra cara');
    } else if (res?.snappedCount > 0) {
      showToast('Esquina imantada al riel ✓');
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
// 7. BUCLE DE RENDER + FPS EN VIVO
// =========================================================================
let fpsFrames = 0;
let fpsStart = performance.now();

function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);

  fpsFrames++;
  const now = performance.now();
  const dt = (now - fpsStart) / 1000;
  if (dt >= 0.5) {
    const fps = Math.round(fpsFrames / dt);
    if (fpsPillEl) fpsPillEl.textContent = `${fps}`;
    fpsFrames = 0;
    fpsStart = now;
  }
  if (penTestOpen) penTestPanel.tickFps();
}

animate();
