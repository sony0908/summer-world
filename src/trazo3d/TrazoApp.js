/**
 * Escena de prueba y estudio de trazo fino de lápiz/tinta 3D (estilo Feather 3D).
 * - Guía 3D real (GuideObject) con superficie, cuadrícula del sistema, línea naranja de inicio
 *   en el borde superior-izquierdo y grupo propio de trazos.
 * - Proyección mediante raycast real contra la malla de la guía (rechaza fuera de límites y ángulos rasantes).
 * - Oclusión de ambos lados (front/back): los trazos del lado oculto no se pueden seleccionar ni borrar.
 * - Creación de nuevas Guías 3D dibujando un contorno cerrado perpendicular a la vista actual.
 */
import * as THREE from 'three';
import { SurfacePenInput } from '../sketch3d/SurfacePenInput.js';
import { LiteModeManager } from '../sketch3d/LiteModeManager.js';
import {
  smoothHandPoints,
  createStrokeObject,
  cloneStrokeObject,
  distanceToStrokeObject,
  strokeIntersectsBox,
} from './FineRibbonStroke.js';
import {
  createRectangularGuide,
  createShapeGuide,
  GUIDE_DEFAULT_OPACITY,
  GUIDE_MAX_OPACITY,
  SIDE_Z_OFFSET,
} from './GuideObject.js';

const WALL_W = 7.6;
const WALL_H = 4.8;
const WALL_CENTER_Y = 2.4;
const MAX_RAY_DISTANCE = 45;
const MIN_GRAZING_DOT = 0.08;

const STROKE_COLORS = [
  { name: 'Blanco Cian', hex: '#e8fcff' },
  { name: 'Cian Vivo', hex: '#7ee8ff' },
  { name: 'Blanco Puro', hex: '#ffffff' },
  { name: 'Azul Hielo', hex: '#a6d4ff' },
  { name: 'Coral Suave', hex: '#ff9c8a' },
  { name: 'Dorado', hex: '#ffe38a' },
];

class TrazoApp {
  constructor() {
    this.stageEl = document.getElementById('trazo-stage');
    this.canvas3d = document.getElementById('trazo-canvas');
    this.overlay2d = document.getElementById('trazo-overlay');
    this.ctx2d = this.overlay2d.getContext('2d');

    // Estado de dibujo (tamaño en unidades reales del mundo 3D)
    this.tool = 'draw'; // 'draw' | 'select' | 'eraser' | 'create-guide' | 'orbit'
    this.color = STROKE_COLORS[0].hex;
    this.opacity = 0.90;
    this.baseWidth = 0.020; // unidades del mundo
    this.guideOpacity = GUIDE_DEFAULT_OPACITY;
    this.gridVisible = true;

    // Estructura preparada para múltiples guías (una guía activa a la vez por ahora)
    this.guides = [];
    this.activeGuide = null;
    this._nextGuideId = 1;
    this._nextId = 1;

    // Estado de trazo en progreso
    this._drawing = false;
    this._drawingSide = 'front';
    this._rawPlanePts = [];
    this._screenPts = [];
    this._lastSmoothSpeed = 0;

    // Estado de creación de Guía 3D por contorno cerrado
    this._gcRawPts = [];
    this._gcPlane = new THREE.Plane();
    this._gcOrigin = new THREE.Vector3();
    this._gcRight = new THREE.Vector3();
    this._gcUp = new THREE.Vector3();
    this._gcNormal = new THREE.Vector3();
    this._gcBasisMat = new THREE.Matrix4();
    this._gcQuat = new THREE.Quaternion();

    // Estado de selección / arrastre de grupo
    this._selMode = null; // null | 'marquee' | 'move'
    this._selStartUV = { u: 0, v: 0 };
    this._selStartScreen = { x: 0, y: 0 };
    this._selCurScreen = { x: 0, y: 0 };
    this._moveOriginOffsets = new Map(); // strokeId -> { offsetU, offsetV }

    // Historial Deshacer / Rehacer
    this._undoStack = [];
    this._redoStack = [];

    // Temporales reutilizables (cero alocaciones en pointermove)
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._intersections = [];
    this._hitPoint = new THREE.Vector3();
    this._localHit = new THREE.Vector3();
    this._tmpNormal = new THREE.Vector3();
    this._tmpToCam = new THREE.Vector3();
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();

    // Cámara orbital 360° con zoom profundo para micro-detalles
    this.orbit = {
      target: new THREE.Vector3(0, WALL_CENTER_Y, 0),
      radius: 7.4,
      theta: 0.0,
      phi: Math.PI * 0.5,
      animating: false,
      animStart: 0,
      animDur: 280,
      from: null,
      to: null,
    };

    this._mouseOrbitActive = false;
    this._mousePanActive = false;
    this._lastMouseX = 0;
    this._lastMouseY = 0;

    this._initScene();
    this._initInput();
    this._initUI();
    this._resize();

    window.__TRAZO_APP__ = this;
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // Accesores de compatibilidad sobre la guía activa
  get strokes() {
    return this.activeGuide ? this.activeGuide.strokes : [];
  }

  get wallMesh() {
    return this.activeGuide ? this.activeGuide.surfaceMesh : null;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070d1a);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.02, 120);
    this._applyOrbitToCamera();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas3d,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Modo liviano automático para Surface Pro 6 (Intel UHD 620)
    this.liteMode = new LiteModeManager({
      renderer: this.renderer,
      onResize: () => this._resize(),
    });
    if (this.liteMode.autoDetected) {
      this.liteMode.setEnabled(true);
    }

    // Grilla sutil del suelo para referencia espacial al orbitar 360°
    const floorGrid = new THREE.GridHelper(16, 16, 0x263b5e, 0x132038);
    floorGrid.position.y = 0;
    floorGrid.renderOrder = -40;
    this.scene.add(floorGrid);

    // Marco 3D de selección del grupo seleccionado (se adjunta a la guía activa)
    this._selBoxLine = null;
    this._buildSelectionBoxVisual();

    // Crear la Guía 3D inicial (pared vertical azul oscuro)
    const initialGuide = createRectangularGuide({
      id: this._nextGuideId++,
      name: 'Guía 1',
      width: WALL_W,
      height: WALL_H,
      position: new THREE.Vector3(0, WALL_CENTER_Y, 0),
      opacity: this.guideOpacity,
    });
    this._addAndActivateGuide(initialGuide);
  }

  _addAndActivateGuide(guide) {
    if (!guide) return;
    if (!this.guides.includes(guide)) {
      this.guides.push(guide);
    }
    if (guide.group.parent !== this.scene) {
      this.scene.add(guide.group);
    }
    this.activeGuide = guide;
    guide.setOpacity(this.guideOpacity);
    guide.setGridVisible(this.gridVisible);
    if (this._selBoxLine) {
      guide.group.add(this._selBoxLine);
    }
    this._syncGuideUI();
  }

  _deactivateGuide(guide) {
    if (!guide) return;
    guide.strokes.forEach((s) => { s.selected = false; });
    if (this._selBoxLine && this._selBoxLine.parent === guide.group) {
      guide.group.remove(this._selBoxLine);
      this._selBoxLine.visible = false;
    }
    if (guide.group.parent === this.scene) {
      this.scene.remove(guide.group);
    }
    const idx = this.guides.indexOf(guide);
    if (idx >= 0) this.guides.splice(idx, 1);
    if (this.activeGuide === guide) {
      this.activeGuide = this.guides.length > 0 ? this.guides[this.guides.length - 1] : null;
      if (this.activeGuide && this._selBoxLine) {
        this.activeGuide.group.add(this._selBoxLine);
      }
    }
    this._updateSelectionBoxVisual();
    this._syncGuideUI();
  }

  /**
   * Cierra la Guía 3D activa (acción deshacible con Ctrl+Z / 2 dedos).
   */
  closeActiveGuide() {
    if (!this.activeGuide) {
      this._showToast('No hay ninguna Guía 3D activa');
      return;
    }
    const closedGuide = this.activeGuide;
    this.clearSelection();
    this._deactivateGuide(closedGuide);
    this._pushUndo({ kind: 'guide-close', guide: closedGuide });
    this._showToast('Guía 3D cerrada · Deshacer para restaurarla');
  }

  /**
   * Ajusta la opacidad de la superficie de la guía (0 a 0.8) sin alterar los trazos.
   */
  setGuideOpacity(val) {
    this.guideOpacity = THREE.MathUtils.clamp(Number(val) || 0, 0, GUIDE_MAX_OPACITY);
    if (this.activeGuide) {
      this.activeGuide.setOpacity(this.guideOpacity);
    }
    const opSlider = document.getElementById('tr-guide-opacity');
    const opVal = document.getElementById('tr-guide-opacity-val');
    if (opSlider) opSlider.value = String(Math.round(this.guideOpacity * 100));
    if (opVal) opVal.textContent = `${Math.round(this.guideOpacity * 100)}%`;
  }

  _syncGuideUI() {
    const hasGuide = Boolean(this.activeGuide);
    const closeBtn = document.getElementById('tr-close-guide');
    const gridBtn = document.getElementById('tr-guide');
    const opSlider = document.getElementById('tr-guide-opacity');
    if (closeBtn) closeBtn.disabled = !hasGuide;
    if (gridBtn) {
      gridBtn.disabled = !hasGuide;
      gridBtn.classList.toggle('active', hasGuide && this.gridVisible);
    }
    if (opSlider) opSlider.disabled = !hasGuide;
  }

  _buildSelectionBoxVisual() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(24), 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this._selBoxLine = new THREE.LineSegments(geo, mat);
    this._selBoxLine.visible = false;
    this._selBoxLine.renderOrder = 200;
  }

  _updateSelectionBoxVisual() {
    const sel = this.getSelectedStrokes();
    const bar = document.getElementById('tr-sel-bar');
    const countEl = document.getElementById('tr-sel-count');

    if (!this.activeGuide || sel.length === 0) {
      if (this._selBoxLine) this._selBoxLine.visible = false;
      if (bar) bar.classList.remove('show');
      return;
    }

    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const s of sel) {
      minU = Math.min(minU, s.localBounds.minU + s.offsetU);
      maxU = Math.max(maxU, s.localBounds.maxU + s.offsetU);
      minV = Math.min(minV, s.localBounds.minV + s.offsetV);
      maxV = Math.max(maxV, s.localBounds.maxV + s.offsetV);
    }

    const pad = 0.06;
    const x0 = minU - pad;
    const x1 = maxU + pad;
    const y0 = minV - pad;
    const y1 = maxV + pad;
    const zBox = sel[0].side === 'back' ? -(SIDE_Z_OFFSET + 0.001) : (SIDE_Z_OFFSET + 0.001);

    const pos = this._selBoxLine.geometry.attributes.position;
    pos.setXYZ(0, x0, y0, zBox); pos.setXYZ(1, x1, y0, zBox);
    pos.setXYZ(2, x1, y0, zBox); pos.setXYZ(3, x1, y1, zBox);
    pos.setXYZ(4, x1, y1, zBox); pos.setXYZ(5, x0, y1, zBox);
    pos.setXYZ(6, x0, y1, zBox); pos.setXYZ(7, x0, y0, zBox);
    pos.needsUpdate = true;
    this._selBoxLine.visible = true;

    if (countEl) countEl.textContent = sel.length === 1 ? '1 trazo' : `${sel.length} trazos`;
    if (bar) bar.classList.add('show');
  }

  _initInput() {
    window.addEventListener('contextmenu', (e) => e.preventDefault(), { passive: false });

    this.penInput = new SurfacePenInput(this.stageEl, {
      onStrokeStart: (pt) => this._onPointerDown(pt),
      onStrokePoint: (pt) => this._onPointerMove(pt),
      onStrokeEnd: (pt) => this._onPointerUp(pt),
      onOrbitDelta: (dx, dy) => this._orbitByPixels(dx, dy),
      onPinchPan: (scaleDelta, dx, dy) => this._pinchAndPan(scaleDelta, dx, dy),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onDoubleTap: () => this.frameWall(),
    });
    this.penInput.attach();

    // Mouse derecho/medio para orbitar y panear; rueda para zoom profundo
    this.stageEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.button === 2 || e.button === 1) {
        e.preventDefault();
        this._mousePanActive = e.shiftKey || e.button === 1;
        this._mouseOrbitActive = !this._mousePanActive;
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
        try { this.stageEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
    }, { passive: false });

    this.stageEl.addEventListener('pointermove', (e) => {
      if (!this._mouseOrbitActive && !this._mousePanActive) return;
      const dx = e.clientX - this._lastMouseX;
      const dy = e.clientY - this._lastMouseY;
      this._lastMouseX = e.clientX;
      this._lastMouseY = e.clientY;
      if (this._mousePanActive) this._panByPixels(dx, dy);
      else this._orbitByPixels(dx, dy);
    }, { passive: false });

    const endMouseNav = (e) => {
      if (this._mouseOrbitActive || this._mousePanActive) {
        this._mouseOrbitActive = false;
        this._mousePanActive = false;
        try { this.stageEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      }
    };
    this.stageEl.addEventListener('pointerup', endMouseNav);
    this.stageEl.addEventListener('pointercancel', endMouseNav);

    this.stageEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.10 : 0.90;
      this.orbit.radius = Math.max(0.42, Math.min(20, this.orbit.radius * factor));
      this._applyOrbitToCamera();
    }, { passive: false });

    // Se preservan exactamente los atajos existentes (sin añadir atajos nuevos)
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        this.redo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'd') {
        e.preventDefault();
        this.duplicateSelected();
      } else if (k === 'delete' || k === 'backspace') {
        if (this.getSelectedStrokes().length > 0) {
          e.preventDefault();
          this.deleteSelected();
        }
      } else if (k === 'escape') {
        this.clearSelection();
      } else if (k === 'f') {
        this.frameWall();
      }
    });

    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const rect = this.stageEl.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);

    const dpr = this.liteMode?.enabled ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.overlay2d.width = Math.max(1, Math.floor(w * dpr));
    this.overlay2d.height = Math.max(1, Math.floor(h * dpr));
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ==================== PROYECCIÓN REAL SOBRE LA MALLA DE LA GUÍA ====================

  _getVisibleSide() {
    if (!this.activeGuide) return 'front';
    return this.activeGuide.getVisibleSide(this.camera.position, this._tmpNormal, this._tmpToCam);
  }

  _projectScreenToWall(sx, sy) {
    if (!this.activeGuide) return null;
    const rect = this.stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    this._ndc.x = (sx / rect.width) * 2 - 1;
    this._ndc.y = -(sy / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    this._raycaster.far = MAX_RAY_DISTANCE;

    // Raycast real contra la malla de superficie de la guía activa (cero alocación de array)
    this.activeGuide.group.updateMatrixWorld(true);
    this._intersections.length = 0;
    this._raycaster.intersectObject(this.activeGuide.surfaceMesh, false, this._intersections);
    if (this._intersections.length === 0) return null;

    const hit = this._intersections[0];
    if (hit.distance > MAX_RAY_DISTANCE) return null;

    // Rechazar ángulos demasiado oblicuos (normal · rayo < 0.08)
    this._tmpNormal.set(0, 0, 1).applyQuaternion(this.activeGuide.group.quaternion).normalize();
    const ndotd = this._tmpNormal.dot(this._raycaster.ray.direction);
    if (Math.abs(ndotd) < MIN_GRAZING_DOT) return null;

    // Determinar si el rayo impacta la cara frontal o trasera de la guía
    const side = ndotd < 0 ? 'front' : 'back';

    // Convertir punto de impacto al sistema local (u, v) de la guía activa
    this._localHit.copy(hit.point);
    this.activeGuide.group.worldToLocal(this._localHit);

    return { u: this._localHit.x, v: this._localHit.y, side };
  }

  /**
   * Proyecta un punto de pantalla sobre el plano temporal perpendicular a la cámara
   * usado al dibujar el contorno de una nueva Guía 3D.
   */
  _projectScreenToCreatePlane(sx, sy) {
    const rect = this.stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    this._ndc.x = (sx / rect.width) * 2 - 1;
    this._ndc.y = -(sy / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);

    const hit = this._raycaster.ray.intersectPlane(this._gcPlane, this._hitPoint);
    if (!hit) return null;
    if (this._hitPoint.distanceTo(this.camera.position) > MAX_RAY_DISTANCE) return null;

    this._tmpVecA.subVectors(this._hitPoint, this._gcOrigin);
    const u = this._tmpVecA.dot(this._gcRight);
    const v = this._tmpVecA.dot(this._gcUp);
    return { u, v };
  }

  // ==================== CÁMARA ORBITAL 360° ====================

  _applyOrbitToCamera() {
    const { target, radius, theta, phi } = this.orbit;
    const sinPhi = Math.sin(phi);
    this.camera.position.set(
      target.x + radius * sinPhi * Math.sin(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * sinPhi * Math.cos(theta),
    );
    this.camera.lookAt(target);
  }

  _orbitByPixels(dx, dy) {
    this.orbit.animating = false;
    this.orbit.theta -= dx * 0.0068;
    this.orbit.phi = Math.max(0.08, Math.min(Math.PI - 0.08, this.orbit.phi - dy * 0.0068));
    this._applyOrbitToCamera();
  }

  _panByPixels(dx, dy) {
    this.orbit.animating = false;
    const scale = this.orbit.radius * 0.0014;
    this._tmpVecA.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this._tmpVecB.setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.orbit.target.addScaledVector(this._tmpVecA, -dx * scale);
    this.orbit.target.addScaledVector(this._tmpVecB, dy * scale);
    this._applyOrbitToCamera();
  }

  _pinchAndPan(scaleDelta, dx, dy) {
    this.orbit.animating = false;
    if (scaleDelta > 0.2 && scaleDelta < 4) {
      this.orbit.radius = Math.max(0.42, Math.min(20, this.orbit.radius / scaleDelta));
    }
    this._panByPixels(dx, dy);
    this._applyOrbitToCamera();
  }

  frameWall() {
    const target = this.activeGuide
      ? this.activeGuide.group.position.clone()
      : new THREE.Vector3(0, WALL_CENTER_Y, 0);

    // Orientar la cámara perpendicular a la cara frontal de la guía activa
    let targetTheta = 0;
    let targetPhi = Math.PI * 0.5;
    if (this.activeGuide) {
      this._tmpNormal.set(0, 0, 1).applyQuaternion(this.activeGuide.group.quaternion).normalize();
      targetPhi = Math.acos(THREE.MathUtils.clamp(this._tmpNormal.y, -0.99, 0.99));
      targetTheta = Math.atan2(this._tmpNormal.x, this._tmpNormal.z);
    }

    this.orbit.from = {
      target: this.orbit.target.clone(),
      radius: this.orbit.radius,
      theta: this.orbit.theta,
      phi: this.orbit.phi,
    };
    this.orbit.to = {
      target,
      radius: 7.4,
      theta: targetTheta,
      phi: targetPhi,
    };
    this.orbit.animStart = performance.now();
    this.orbit.animating = true;
  }

  // ==================== INTERACCIÓN: DIBUJAR / SELECCIONAR / BORRAR / CREAR GUÍA ====================

  _onPointerDown(pt) {
    if (this.tool === 'orbit' && !pt.isEraser) {
      this._lastMouseX = pt.x;
      this._lastMouseY = pt.y;
      this._drawing = true;
      return;
    }

    if (this.tool === 'create-guide' && !pt.isEraser) {
      this._startCreateGuideStroke(pt);
      return;
    }

    if (this.tool === 'eraser' || pt.isEraser) {
      this._drawing = true;
      this._eraseNear(pt.x, pt.y);
      return;
    }

    if (this.tool === 'select') {
      this._startSelectOrMove(pt);
      return;
    }

    // Modo Dibujar trazo fino sobre la Guía 3D activa
    const hit = this._projectScreenToWall(pt.x, pt.y);
    if (!hit) return;

    this._drawing = true;
    this._drawingSide = hit.side;
    this._lastSmoothSpeed = 0;
    this._rawPlanePts = [{
      u: hit.u,
      v: hit.v,
      pressure: pt.pressure,
      speed: 0,
      t: pt.timeStamp || performance.now(),
    }];
    this._screenPts = [{ x: pt.x, y: pt.y, pressure: pt.pressure }];
    this._redrawOverlay2D();
  }

  _onPointerMove(pt) {
    if (!this._drawing) return;

    if (this.tool === 'orbit' && !pt.isEraser) {
      const dx = pt.x - this._lastMouseX;
      const dy = pt.y - this._lastMouseY;
      this._lastMouseX = pt.x;
      this._lastMouseY = pt.y;
      this._orbitByPixels(dx, dy);
      return;
    }

    if (this.tool === 'create-guide' && !pt.isEraser) {
      this._updateCreateGuideStroke(pt);
      return;
    }

    if (this.tool === 'eraser' || pt.isEraser) {
      this._eraseNear(pt.x, pt.y);
      return;
    }

    if (this.tool === 'select') {
      this._updateSelectOrMove(pt);
      return;
    }

    // Evitar micro-ruido al rozar con presión casi cero en lápiz
    if (pt.pointerType === 'pen' && pt.pressure < 0.03) return;

    const hit = this._projectScreenToWall(pt.x, pt.y);
    if (!hit || hit.side !== this._drawingSide) return;

    const prev = this._rawPlanePts[this._rawPlanePts.length - 1];
    const dist = Math.hypot(hit.u - prev.u, hit.v - prev.v);
    const minStep = Math.max(0.0015, this.baseWidth * 0.18);
    if (dist < minStep) return;

    const now = pt.timeStamp || performance.now();
    const dtSec = Math.max(0.004, (now - prev.t) / 1000);
    const instSpeed = dist / dtSec;
    this._lastSmoothSpeed = this._lastSmoothSpeed * 0.72 + instSpeed * 0.28;

    this._rawPlanePts.push({
      u: hit.u,
      v: hit.v,
      pressure: pt.pressure,
      speed: this._lastSmoothSpeed,
      t: now,
    });
    this._screenPts.push({ x: pt.x, y: pt.y, pressure: pt.pressure });
    this._redrawOverlay2D();
  }

  _onPointerUp(pt) {
    if (!this._drawing) return;
    this._drawing = false;
    this._clearOverlay2D();

    if (this.tool === 'create-guide') {
      this._finishCreateGuideStroke();
      return;
    }

    if (this.tool === 'select') {
      this._endSelectOrMove(pt);
      return;
    }

    if (this.tool === 'orbit' || this.tool === 'eraser') {
      this._rawPlanePts = [];
      this._screenPts = [];
      return;
    }

    if (this.activeGuide && this._rawPlanePts.length >= 2) {
      const stroke = createStrokeObject({
        id: this._nextId++,
        rawPoints: this._rawPlanePts,
        color: this.color,
        opacity: this.opacity,
        baseWidth: this.baseWidth,
        side: this._drawingSide,
      });

      if (stroke) {
        const guide = this.activeGuide;
        this._attachStroke(stroke, guide);
        this._pushUndo({ kind: 'add', guide, strokes: [stroke] });
      }
    }

    this._rawPlanePts = [];
    this._screenPts = [];
  }

  _attachStroke(stroke, guide = this.activeGuide) {
    if (!guide) return;
    guide.attachStroke(stroke);
  }

  _detachStroke(stroke, guide = this.activeGuide) {
    if (!guide) return;
    guide.detachStroke(stroke);
  }

  // ==================== CREACIÓN DE GUÍA 3D DIBUJANDO CONTORNO CERRADO ====================

  _startCreateGuideStroke(pt) {
    // Plano perpendicular a la dirección de vista actual, mirando hacia la cámara
    this.camera.updateMatrixWorld(true);
    this._gcRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    this._gcUp.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
    this._gcNormal.setFromMatrixColumn(this.camera.matrixWorld, 2).normalize();
    this._gcOrigin.copy(this.orbit.target);
    this._gcPlane.setFromNormalAndCoplanarPoint(this._gcNormal, this._gcOrigin);

    const hit = this._projectScreenToCreatePlane(pt.x, pt.y);
    if (!hit) return;

    this._drawing = true;
    this._gcRawPts = [{ u: hit.u, v: hit.v, pressure: 0.5, speed: 0 }];
    this._screenPts = [{ x: pt.x, y: pt.y, pressure: 0.5 }];
    this._redrawGuideOutlineOverlay();
  }

  _updateCreateGuideStroke(pt) {
    const hit = this._projectScreenToCreatePlane(pt.x, pt.y);
    if (!hit) return;

    const prev = this._gcRawPts[this._gcRawPts.length - 1];
    if (Math.hypot(hit.u - prev.u, hit.v - prev.v) < 0.04) return;

    this._gcRawPts.push({ u: hit.u, v: hit.v, pressure: 0.5, speed: 0 });
    this._screenPts.push({ x: pt.x, y: pt.y, pressure: 0.5 });
    this._redrawGuideOutlineOverlay();
  }

  _finishCreateGuideStroke() {
    const raw = this._gcRawPts;
    this._gcRawPts = [];
    this._screenPts = [];

    if (raw.length < 4) {
      this._showToast('Dibuja un contorno cerrado más amplio para crear la Guía 3D');
      return;
    }

    // Suavizar el contorno reutilizando smoothHandPoints de FineRibbonStroke.js
    const smoothed = smoothHandPoints(raw, 0.04);
    if (smoothed.length < 3) return;

    // Calcular centroide y tamaño del contorno
    let cx = 0;
    let cy = 0;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let i = 0; i < smoothed.length; i++) {
      const p = smoothed[i];
      cx += p.u;
      cy += p.v;
      if (p.u < minU) minU = p.u;
      if (p.u > maxU) maxU = p.u;
      if (p.v < minV) minV = p.v;
      if (p.v > maxV) maxV = p.v;
    }
    cx /= smoothed.length;
    cy /= smoothed.length;

    if ((maxU - minU) < 0.25 || (maxV - minV) < 0.25) {
      this._showToast('El contorno es muy pequeño para una Guía 3D');
      return;
    }

    // Centrar los puntos en el centroide para el marco local (u, v) de la guía
    const centeredPoints = smoothed.map((p) => ({ u: p.u - cx, v: p.v - cy }));

    // Posición mundo en el centroide del contorno y orientación mirando a la cámara
    const worldCenter = this._gcOrigin.clone()
      .addScaledVector(this._gcRight, cx)
      .addScaledVector(this._gcUp, cy);
    this._gcBasisMat.makeBasis(this._gcRight, this._gcUp, this._gcNormal);
    this._gcQuat.setFromRotationMatrix(this._gcBasisMat);

    const newGuide = createShapeGuide({
      id: this._nextGuideId++,
      name: `Guía ${this._nextGuideId - 1}`,
      centeredPoints,
      position: worldCenter,
      quaternion: this._gcQuat,
      opacity: this.guideOpacity,
    });
    if (!newGuide) return;

    // Reemplazar guía activa (una activa a la vez por ahora) guardando el estado previo en Undo
    const prevGuide = this.activeGuide;
    this.clearSelection();
    if (prevGuide) {
      this._deactivateGuide(prevGuide);
    }
    this._addAndActivateGuide(newGuide);
    this._pushUndo({ kind: 'guide-create', guide: newGuide, prevGuide });

    // Volver automáticamente a dibujar sobre la nueva Guía 3D
    this._setTool('draw');
    this._showToast('Nueva Guía 3D creada · Ya puedes dibujar sobre ella');
  }

  // ==================== SELECCIONAR, COPIAR Y MOVER GRUPOS (CON FILTRO DE LADO VISIBLE) ====================

  getSelectedStrokes() {
    if (!this.activeGuide) return [];
    const visibleSide = this._getVisibleSide();
    return this.activeGuide.strokes.filter((s) => s.selected && s.side === visibleSide);
  }

  clearSelection() {
    if (this.activeGuide) {
      this.activeGuide.strokes.forEach((s) => { s.selected = false; });
    }
    this._updateSelectionBoxVisual();
  }

  _isPointInsideSelectedGroup(u, v) {
    const sel = this.getSelectedStrokes();
    if (sel.length === 0) return false;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const s of sel) {
      minU = Math.min(minU, s.localBounds.minU + s.offsetU);
      maxU = Math.max(maxU, s.localBounds.maxU + s.offsetU);
      minV = Math.min(minV, s.localBounds.minV + s.offsetV);
      maxV = Math.max(maxV, s.localBounds.maxV + s.offsetV);
    }
    const pad = 0.08;
    return u >= minU - pad && u <= maxU + pad && v >= minV - pad && v <= maxV + pad;
  }

  _findClosestStroke(u, v, maxDist = 0.14, sideFilter = null) {
    if (!this.activeGuide) return null;
    const targetSide = sideFilter || this._getVisibleSide();
    let best = null;
    let bestD = maxDist;
    const list = this.activeGuide.strokes;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      // Oclusión: ignorar trazos que pertenecen al lado oculto de la guía
      if (s.side !== targetSide) continue;
      const d = distanceToStrokeObject(u, v, s);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  _startSelectOrMove(pt) {
    const hit = this._projectScreenToWall(pt.x, pt.y);
    if (!hit) return;

    this._drawing = true;
    this._drawingSide = hit.side;
    this._selStartUV = { u: hit.u, v: hit.v };
    this._selStartScreen = { x: pt.x, y: pt.y };
    this._selCurScreen = { x: pt.x, y: pt.y };

    // Si tocamos dentro del grupo ya seleccionado en el lado visible -> mover el grupo completo
    if (this._isPointInsideSelectedGroup(hit.u, hit.v)) {
      this._selMode = 'move';
      this._moveOriginOffsets.clear();
      this.getSelectedStrokes().forEach((s) => {
        this._moveOriginOffsets.set(s.id, { offsetU: s.offsetU, offsetV: s.offsetV });
      });
      return;
    }

    // Si tocamos un trazo suelto del lado visible -> seleccionarlo y permitir moverlo al tiro
    const hitStroke = this._findClosestStroke(hit.u, hit.v, Math.max(0.10, this.orbit.radius * 0.018), hit.side);
    if (hitStroke) {
      this.activeGuide.strokes.forEach((s) => { s.selected = (s === hitStroke); });
      this._updateSelectionBoxVisual();
      this._selMode = 'move';
      this._moveOriginOffsets.clear();
      this._moveOriginOffsets.set(hitStroke.id, { offsetU: hitStroke.offsetU, offsetV: hitStroke.offsetV });
      return;
    }

    // Si tocamos espacio vacío -> iniciar recuadro de selección de grupo
    this._selMode = 'marquee';
    this._redrawMarqueeOverlay();
  }

  _updateSelectOrMove(pt) {
    const hit = this._projectScreenToWall(pt.x, pt.y);
    if (!hit) return;

    if (this._selMode === 'move') {
      const du = hit.u - this._selStartUV.u;
      const dv = hit.v - this._selStartUV.v;
      for (const s of this.getSelectedStrokes()) {
        const orig = this._moveOriginOffsets.get(s.id);
        if (!orig) continue;
        s.offsetU = orig.offsetU + du;
        s.offsetV = orig.offsetV + dv;
        const zOffset = s.side === 'back' ? -SIDE_Z_OFFSET : SIDE_Z_OFFSET;
        s.mesh.position.set(s.offsetU, s.offsetV, zOffset);
      }
      this._updateSelectionBoxVisual();
    } else if (this._selMode === 'marquee') {
      this._selCurScreen = { x: pt.x, y: pt.y };
      this._redrawMarqueeOverlay();
    }
  }

  _endSelectOrMove(pt) {
    const mode = this._selMode;
    this._selMode = null;

    if (mode === 'move') {
      // Guardar acción de movimiento en historial si realmente se desplazó
      const moves = [];
      for (const s of this.getSelectedStrokes()) {
        const orig = this._moveOriginOffsets.get(s.id);
        if (!orig) continue;
        if (Math.hypot(s.offsetU - orig.offsetU, s.offsetV - orig.offsetV) > 0.005) {
          moves.push({
            stroke: s,
            fromU: orig.offsetU,
            fromV: orig.offsetV,
            toU: s.offsetU,
            toV: s.offsetV,
          });
        }
      }
      if (moves.length > 0) {
        this._pushUndo({ kind: 'move', moves });
      }
      this._moveOriginOffsets.clear();
      return;
    }

    if (mode === 'marquee') {
      const movedPx = Math.hypot(pt.x - this._selStartScreen.x, pt.y - this._selStartScreen.y);
      if (movedPx < 8) {
        this.clearSelection();
        return;
      }

      const endHit = this._projectScreenToWall(pt.x, pt.y);
      if (!endHit || !this.activeGuide) return;

      const visibleSide = this._getVisibleSide();
      const minU = Math.min(this._selStartUV.u, endHit.u);
      const maxU = Math.max(this._selStartUV.u, endHit.u);
      const minV = Math.min(this._selStartUV.v, endHit.v);
      const maxV = Math.max(this._selStartUV.v, endHit.v);

      let count = 0;
      for (const s of this.activeGuide.strokes) {
        // Solo seleccionar trazos del lado visible de la guía
        s.selected = (s.side === visibleSide) && strokeIntersectsBox(s, minU, maxU, minV, maxV);
        if (s.selected) count++;
      }
      this._updateSelectionBoxVisual();
      if (count > 0) {
        this._showToast(`${count} trazo(s) seleccionado(s) · Arrastra para mover o pulsa Copiar`);
      }
    }
  }

  /**
   * Copia todos los trazos seleccionados como objetos independientes y deja la copia lista para mover.
   */
  duplicateSelected() {
    if (!this.activeGuide) return;
    const sel = this.getSelectedStrokes();
    if (sel.length === 0) {
      this._showToast('Primero selecciona uno o más trazos con ☝️');
      return;
    }

    const guide = this.activeGuide;
    const clones = [];
    sel.forEach((s) => {
      s.selected = false;
      const copy = cloneStrokeObject(s, this._nextId++, 0.45, -0.18);
      if (copy) {
        copy.selected = true;
        this._attachStroke(copy, guide);
        clones.push(copy);
      }
    });

    if (clones.length > 0) {
      this._pushUndo({ kind: 'add', guide, strokes: clones });
      this._updateSelectionBoxVisual();
      this._showToast(`Copia creada (${clones.length} trazos) · Arrastra para ubicarla`);
    }
  }

  deleteSelected() {
    if (!this.activeGuide) return;
    const sel = this.getSelectedStrokes();
    if (sel.length === 0) return;

    const guide = this.activeGuide;
    sel.forEach((s) => this._detachStroke(s, guide));
    this._pushUndo({ kind: 'remove', guide, strokes: sel });
    this._updateSelectionBoxVisual();
  }

  _eraseNear(sx, sy) {
    const hit = this._projectScreenToWall(sx, sy);
    if (!hit || !this.activeGuide) return;
    const target = this._findClosestStroke(hit.u, hit.v, Math.max(0.08, this.baseWidth * 3.5), hit.side);
    if (!target) return;

    const guide = this.activeGuide;
    this._detachStroke(target, guide);
    this._pushUndo({ kind: 'remove', guide, strokes: [target] });
    this._updateSelectionBoxVisual();
  }

  // ==================== OVERLAY 2D ====================

  _clearOverlay2D() {
    this.ctx2d.clearRect(0, 0, this.overlay2d.width, this.overlay2d.height);
  }

  _redrawOverlay2D() {
    const ctx = this.ctx2d;
    this._clearOverlay2D();
    const pts = this._screenPts;
    if (pts.length < 2) return;

    // Aproximar el ancho en pantalla según distancia de cámara para que el previo coincida con el tamaño real
    const rect = this.stageEl.getBoundingClientRect();
    const worldHeightAtWall = 2 * this.orbit.radius * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const pxPerUnit = rect.height / Math.max(0.1, worldHeightAtWall);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = this.color;
    ctx.globalAlpha = this.opacity;

    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      ctx.lineWidth = Math.max(0.9, this.baseWidth * pxPerUnit * (0.38 + 1.05 * b.pressure));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _redrawGuideOutlineOverlay() {
    const ctx = this.ctx2d;
    this._clearOverlay2D();
    const pts = this._screenPts;
    if (pts.length < 2) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.14)';
    ctx.fill();
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  _redrawMarqueeOverlay() {
    const ctx = this.ctx2d;
    this._clearOverlay2D();
    const x = Math.min(this._selStartScreen.x, this._selCurScreen.x);
    const y = Math.min(this._selStartScreen.y, this._selCurScreen.y);
    const w = Math.abs(this._selCurScreen.x - this._selStartScreen.x);
    const h = Math.abs(this._selCurScreen.y - this._selStartScreen.y);

    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // ==================== DESHACER / REHACER ====================

  _pushUndo(action) {
    this._undoStack.push(action);
    if (this._undoStack.length > 80) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  undo() {
    const action = this._undoStack.pop();
    if (!action) return;

    if (action.kind === 'add') {
      action.strokes.forEach((s) => this._detachStroke(s, action.guide || this.activeGuide));
    } else if (action.kind === 'remove') {
      action.strokes.forEach((s) => this._attachStroke(s, action.guide || this.activeGuide));
    } else if (action.kind === 'move') {
      action.moves.forEach((m) => {
        m.stroke.offsetU = m.fromU;
        m.stroke.offsetV = m.fromV;
        const zOffset = m.stroke.side === 'back' ? -SIDE_Z_OFFSET : SIDE_Z_OFFSET;
        m.stroke.mesh.position.set(m.fromU, m.fromV, zOffset);
      });
    } else if (action.kind === 'guide-close') {
      this._addAndActivateGuide(action.guide);
    } else if (action.kind === 'guide-create') {
      this._deactivateGuide(action.guide);
      if (action.prevGuide) {
        this._addAndActivateGuide(action.prevGuide);
      }
    }

    this._redoStack.push(action);
    this._updateSelectionBoxVisual();
  }

  redo() {
    const action = this._redoStack.pop();
    if (!action) return;

    if (action.kind === 'add') {
      action.strokes.forEach((s) => this._attachStroke(s, action.guide || this.activeGuide));
    } else if (action.kind === 'remove') {
      action.strokes.forEach((s) => this._detachStroke(s, action.guide || this.activeGuide));
    } else if (action.kind === 'move') {
      action.moves.forEach((m) => {
        m.stroke.offsetU = m.toU;
        m.stroke.offsetV = m.toV;
        const zOffset = m.stroke.side === 'back' ? -SIDE_Z_OFFSET : SIDE_Z_OFFSET;
        m.stroke.mesh.position.set(m.toU, m.toV, zOffset);
      });
    } else if (action.kind === 'guide-close') {
      this._deactivateGuide(action.guide);
    } else if (action.kind === 'guide-create') {
      if (action.prevGuide) {
        this._deactivateGuide(action.prevGuide);
      }
      this._addAndActivateGuide(action.guide);
    }

    this._undoStack.push(action);
    this._updateSelectionBoxVisual();
  }

  // ==================== INTERFAZ MÍNIMA ====================

  _setTool(t) {
    this.tool = t;
    if (t !== 'select') this.clearSelection();
    document.querySelectorAll('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === t);
    });
    if (t === 'create-guide') {
      this._showToast('Dibuja un contorno cerrado para crear tu nueva Guía 3D');
    }
  }

  _initUI() {
    // Colores rápidos de trazo
    const palEl = document.getElementById('tr-colors');
    STROKE_COLORS.forEach((c, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tr-swatch' + (idx === 0 ? ' active' : '');
      btn.style.background = c.hex;
      btn.title = c.name;
      btn.addEventListener('click', () => {
        this.color = c.hex;
        palEl.querySelectorAll('.tr-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      palEl.appendChild(btn);
    });

    // Herramientas
    document.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => this._setTool(btn.dataset.tool));
    });

    // Control de tamaño en unidades del mundo con número visible
    const sizeSlider = document.getElementById('tr-size');
    const sizeVal = document.getElementById('tr-size-val');
    const setSize = (w) => {
      this.baseWidth = Math.max(0.004, Math.min(0.100, Number(w)));
      sizeSlider.value = String(Math.round(this.baseWidth * 1000));
      sizeVal.textContent = this.baseWidth.toFixed(3);
    };
    sizeSlider.addEventListener('input', (e) => setSize(Number(e.target.value) / 1000));
    document.querySelectorAll('[data-preset-size]').forEach((btn) => {
      btn.addEventListener('click', () => setSize(Number(btn.dataset.presetSize)));
    });
    setSize(this.baseWidth);

    // Control de opacidad de superficie de Guía 3D (0 a 0.8; los trazos permanecen opacos)
    const opSlider = document.getElementById('tr-guide-opacity');
    opSlider?.addEventListener('input', (e) => {
      this.setGuideOpacity(Number(e.target.value) / 100);
    });
    this.setGuideOpacity(this.guideOpacity);

    // Acciones de selección (copiar grupo / borrar / cancelar)
    document.getElementById('tr-copy-btn').addEventListener('click', () => this.duplicateSelected());
    document.getElementById('tr-del-btn').addEventListener('click', () => this.deleteSelected());
    document.getElementById('tr-desel-btn').addEventListener('click', () => this.clearSelection());

    // Acciones generales
    document.getElementById('tr-undo').addEventListener('click', () => this.undo());
    document.getElementById('tr-redo').addEventListener('click', () => this.redo());
    document.getElementById('tr-frame').addEventListener('click', () => this.frameWall());

    const guideBtn = document.getElementById('tr-guide');
    guideBtn.addEventListener('click', () => {
      if (!this.activeGuide) return;
      this.gridVisible = !this.gridVisible;
      this.activeGuide.setGridVisible(this.gridVisible);
      guideBtn.classList.toggle('active', this.gridVisible);
    });

    document.getElementById('tr-close-guide')?.addEventListener('click', () => {
      this.closeActiveGuide();
    });

    const verEl = document.getElementById('tr-build-tag');
    if (verEl && typeof __STUDIO_BUILD__ !== 'undefined') {
      verEl.textContent = `Trazo 3D · ${__STUDIO_BUILD__} · Ctrl+Shift+R`;
    }

    this._syncGuideUI();
  }

  _showToast(msg) {
    const el = document.getElementById('tr-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  _loop(now) {
    requestAnimationFrame(this._loop);

    if (this.orbit.animating && this.orbit.from && this.orbit.to) {
      const t = Math.min(1, (now - this.orbit.animStart) / this.orbit.animDur);
      const ease = 1 - Math.pow(1 - t, 3);
      this.orbit.target.lerpVectors(this.orbit.from.target, this.orbit.to.target, ease);
      this.orbit.radius = THREE.MathUtils.lerp(this.orbit.from.radius, this.orbit.to.radius, ease);
      this.orbit.theta = THREE.MathUtils.lerp(this.orbit.from.theta, this.orbit.to.theta, ease);
      this.orbit.phi = THREE.MathUtils.lerp(this.orbit.from.phi, this.orbit.to.phi, ease);
      this._applyOrbitToCamera();
      if (t >= 1) this.orbit.animating = false;
    }

    this.renderer.render(this.scene, this.camera);
  }
}

new TrazoApp();
