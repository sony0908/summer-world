/**
 * Escena de prueba y estudio de trazo fino de lápiz/tinta 3D (estilo Feather 3D).
 * - Pared vertical azul oscuro como plano activo único con guía recta generada por sistema.
 * - Trazos de cinta plana en unidades del mundo (se acortan en perspectiva al orbitar 360°).
 * - Cada trazo es un objeto independiente: seleccionar (clic o recuadro), copiar grupo, mover y borrar.
 * - Zoom profundo para añadir detalles mucho más finos encima de los trazos iniciales.
 */
import * as THREE from 'three';
import { SurfacePenInput } from '../sketch3d/SurfacePenInput.js';
import { LiteModeManager } from '../sketch3d/LiteModeManager.js';
import {
  createStrokeObject,
  cloneStrokeObject,
  distanceToStrokeObject,
  strokeIntersectsBox,
  disposeStrokeObject,
} from './FineRibbonStroke.js';

const WALL_W = 7.6;
const WALL_H = 4.8;
const WALL_CENTER_Y = 2.4;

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
    this.tool = 'draw'; // 'draw' | 'select' | 'eraser' | 'orbit'
    this.color = STROKE_COLORS[0].hex;
    this.opacity = 0.90;
    this.baseWidth = 0.020; // unidades del mundo

    // Lista de objetos de trazo independientes
    this.strokes = [];
    this._nextId = 1;

    // Estado de trazo en progreso
    this._drawing = false;
    this._rawPlanePts = [];
    this._screenPts = [];
    this._lastSmoothSpeed = 0;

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
    this._wallMathPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this._hitPoint = new THREE.Vector3();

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

    // Grupo del plano vertical (pared azul oscuro)
    this.wallGroup = new THREE.Group();
    this.wallGroup.position.set(0, WALL_CENTER_Y, 0);
    this.scene.add(this.wallGroup);

    // 1. Pared vertical azul oscuro (polygonOffset para que las cintas en z=0 se vean limpias por ambos lados)
    const wallGeo = new THREE.PlaneGeometry(WALL_W, WALL_H);
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x0f2142,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    this.wallMesh = new THREE.Mesh(wallGeo, wallMat);
    this.wallMesh.renderOrder = -20;
    this.wallGroup.add(this.wallMesh);

    // 2. Cuadrícula guía recta y uniforme sobre la pared (generada por sistema, nunca a mano)
    this.wallGuideGroup = new THREE.Group();
    this._buildWallGuide();
    this.wallGroup.add(this.wallGuideGroup);

    // 3. Grupo contenedor de todos los trazos independientes sobre la pared
    this.strokesGroup = new THREE.Group();
    this.wallGroup.add(this.strokesGroup);

    // 4. Marco 3D de selección del grupo seleccionado (visible al orbitar)
    this._selBoxLine = null;
    this._buildSelectionBoxVisual();
  }

  _buildWallGuide() {
    const hw = WALL_W * 0.5;
    const hh = WALL_H * 0.5;
    const step = 0.4;
    const gridPos = [];

    for (let x = -hw + step; x < hw - 0.01; x += step) {
      gridPos.push(x, -hh, 0, x, hh, 0);
    }
    for (let y = -hh + step; y < hh - 0.01; y += step) {
      gridPos.push(-hw, y, 0, hw, y, 0);
    }

    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
    const gridMat = new THREE.LineBasicMaterial({
      color: 0x5ea2ff,
      transparent: true,
      opacity: 0.10,
      depthWrite: false,
    });
    const gridLines = new THREE.LineSegments(gridGeo, gridMat);
    gridLines.renderOrder = -15;
    this.wallGuideGroup.add(gridLines);

    // Marco exterior nítido y uniforme
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -hw, -hh, 0, hw, -hh, 0,
      hw, -hh, 0, hw, hh, 0,
      hw, hh, 0, -hw, hh, 0,
      -hw, hh, 0, -hw, -hh, 0,
    ], 3));
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const borderLines = new THREE.LineSegments(borderGeo, borderMat);
    borderLines.renderOrder = -14;
    this.wallGuideGroup.add(borderLines);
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
    this.wallGroup.add(this._selBoxLine);
  }

  _updateSelectionBoxVisual() {
    const sel = this.getSelectedStrokes();
    const bar = document.getElementById('tr-sel-bar');
    const countEl = document.getElementById('tr-sel-count');

    if (sel.length === 0) {
      this._selBoxLine.visible = false;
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

    const pos = this._selBoxLine.geometry.attributes.position;
    pos.setXYZ(0, x0, y0, 0); pos.setXYZ(1, x1, y0, 0);
    pos.setXYZ(2, x1, y0, 0); pos.setXYZ(3, x1, y1, 0);
    pos.setXYZ(4, x1, y1, 0); pos.setXYZ(5, x0, y1, 0);
    pos.setXYZ(6, x0, y1, 0); pos.setXYZ(7, x0, y0, 0);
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

  // ==================== PROYECCIÓN AL PLANO DE LA PARED ====================

  _projectScreenToWall(sx, sy) {
    const rect = this.stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    this._ndc.x = (sx / rect.width) * 2 - 1;
    this._ndc.y = -(sy / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);

    const hit = this._raycaster.ray.intersectPlane(this._wallMathPlane, this._hitPoint);
    if (!hit) return null;

    // Convertir a coordenadas locales (u, v) centradas en la pared
    const u = this._hitPoint.x;
    const v = this._hitPoint.y - WALL_CENTER_Y;
    if (Math.abs(u) > 25 || Math.abs(v) > 25) return null;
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
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.orbit.target.addScaledVector(right, -dx * scale);
    this.orbit.target.addScaledVector(up, dy * scale);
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
    this.orbit.from = {
      target: this.orbit.target.clone(),
      radius: this.orbit.radius,
      theta: this.orbit.theta,
      phi: this.orbit.phi,
    };
    this.orbit.to = {
      target: new THREE.Vector3(0, WALL_CENTER_Y, 0),
      radius: 7.4,
      theta: 0,
      phi: Math.PI * 0.5,
    };
    this.orbit.animStart = performance.now();
    this.orbit.animating = true;
  }

  // ==================== INTERACCIÓN: DIBUJAR / SELECCIONAR / BORRAR ====================

  _onPointerDown(pt) {
    if (this.tool === 'orbit' && !pt.isEraser) {
      this._lastMouseX = pt.x;
      this._lastMouseY = pt.y;
      this._drawing = true;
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

    // Modo Dibujar trazo fino sobre la pared
    const hit = this._projectScreenToWall(pt.x, pt.y);
    if (!hit) return;

    this._drawing = true;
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
    if (!hit) return;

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

    if (this.tool === 'select') {
      this._endSelectOrMove(pt);
      return;
    }

    if (this.tool === 'orbit' || this.tool === 'eraser') {
      this._rawPlanePts = [];
      this._screenPts = [];
      return;
    }

    if (this._rawPlanePts.length >= 2) {
      const stroke = createStrokeObject({
        id: this._nextId++,
        rawPoints: this._rawPlanePts,
        color: this.color,
        opacity: this.opacity,
        baseWidth: this.baseWidth,
      });

      if (stroke) {
        this._attachStroke(stroke);
        this._pushUndo({ kind: 'add', strokes: [stroke] });
      }
    }

    this._rawPlanePts = [];
    this._screenPts = [];
  }

  _attachStroke(stroke) {
    stroke.mesh.renderOrder = 10 + this.strokes.length;
    this.strokesGroup.add(stroke.mesh);
    this.strokes.push(stroke);
  }

  _detachStroke(stroke) {
    const idx = this.strokes.indexOf(stroke);
    if (idx >= 0) this.strokes.splice(idx, 1);
    this.strokesGroup.remove(stroke.mesh);
    stroke.selected = false;
  }

  // ==================== SELECCIONAR, COPIAR Y MOVER GRUPOS ====================

  getSelectedStrokes() {
    return this.strokes.filter((s) => s.selected);
  }

  clearSelection() {
    this.strokes.forEach((s) => { s.selected = false; });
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

  _findClosestStroke(u, v, maxDist = 0.14) {
    let best = null;
    let bestD = maxDist;
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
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
    this._selStartUV = { u: hit.u, v: hit.v };
    this._selStartScreen = { x: pt.x, y: pt.y };
    this._selCurScreen = { x: pt.x, y: pt.y };

    // Si tocamos dentro del grupo ya seleccionado -> mover el grupo completo
    if (this._isPointInsideSelectedGroup(hit.u, hit.v)) {
      this._selMode = 'move';
      this._moveOriginOffsets.clear();
      this.getSelectedStrokes().forEach((s) => {
        this._moveOriginOffsets.set(s.id, { offsetU: s.offsetU, offsetV: s.offsetV });
      });
      return;
    }

    // Si tocamos un trazo suelto -> seleccionarlo y permitir moverlo al tiro
    const hitStroke = this._findClosestStroke(hit.u, hit.v, Math.max(0.10, this.orbit.radius * 0.018));
    if (hitStroke) {
      this.strokes.forEach((s) => { s.selected = (s === hitStroke); });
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
        s.mesh.position.set(s.offsetU, s.offsetV, 0);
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
      if (!endHit) return;

      const minU = Math.min(this._selStartUV.u, endHit.u);
      const maxU = Math.max(this._selStartUV.u, endHit.u);
      const minV = Math.min(this._selStartUV.v, endHit.v);
      const maxV = Math.max(this._selStartUV.v, endHit.v);

      let count = 0;
      for (const s of this.strokes) {
        s.selected = strokeIntersectsBox(s, minU, maxU, minV, maxV);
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
    const sel = this.getSelectedStrokes();
    if (sel.length === 0) {
      this._showToast('Primero selecciona uno o más trazos con ☝️');
      return;
    }

    const clones = [];
    sel.forEach((s) => {
      s.selected = false;
      const copy = cloneStrokeObject(s, this._nextId++, 0.45, -0.18);
      if (copy) {
        copy.selected = true;
        this._attachStroke(copy);
        clones.push(copy);
      }
    });

    if (clones.length > 0) {
      this._pushUndo({ kind: 'add', strokes: clones });
      this._updateSelectionBoxVisual();
      this._showToast(`Copia creada (${clones.length} trazos) · Arrastra para ubicarla`);
    }
  }

  deleteSelected() {
    const sel = this.getSelectedStrokes();
    if (sel.length === 0) return;

    sel.forEach((s) => this._detachStroke(s));
    this._pushUndo({ kind: 'remove', strokes: sel });
    this._updateSelectionBoxVisual();
  }

  _eraseNear(sx, sy) {
    const hit = this._projectScreenToWall(sx, sy);
    if (!hit) return;
    const target = this._findClosestStroke(hit.u, hit.v, Math.max(0.08, this.baseWidth * 3.5));
    if (!target) return;

    this._detachStroke(target);
    this._pushUndo({ kind: 'remove', strokes: [target] });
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
      action.strokes.forEach((s) => this._detachStroke(s));
    } else if (action.kind === 'remove') {
      action.strokes.forEach((s) => this._attachStroke(s));
    } else if (action.kind === 'move') {
      action.moves.forEach((m) => {
        m.stroke.offsetU = m.fromU;
        m.stroke.offsetV = m.fromV;
        m.stroke.mesh.position.set(m.fromU, m.fromV, 0);
      });
    }

    this._redoStack.push(action);
    this._updateSelectionBoxVisual();
  }

  redo() {
    const action = this._redoStack.pop();
    if (!action) return;

    if (action.kind === 'add') {
      action.strokes.forEach((s) => this._attachStroke(s));
    } else if (action.kind === 'remove') {
      action.strokes.forEach((s) => this._detachStroke(s));
    } else if (action.kind === 'move') {
      action.moves.forEach((m) => {
        m.stroke.offsetU = m.toU;
        m.stroke.offsetV = m.toV;
        m.stroke.mesh.position.set(m.toU, m.toV, 0);
      });
    }

    this._undoStack.push(action);
    this._updateSelectionBoxVisual();
  }

  // ==================== INTERFAZ MÍNIMA ====================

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
    const setTool = (t) => {
      this.tool = t;
      if (t !== 'select') this.clearSelection();
      document.querySelectorAll('[data-tool]').forEach((b) => {
        b.classList.toggle('active', b.dataset.tool === t);
      });
    };
    document.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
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
      this.wallGuideGroup.visible = !this.wallGuideGroup.visible;
      guideBtn.classList.toggle('active', this.wallGuideGroup.visible);
    });

    const verEl = document.getElementById('tr-build-tag');
    if (verEl && typeof __STUDIO_BUILD__ !== 'undefined') {
      verEl.textContent = `Trazo 3D · ${__STUDIO_BUILD__} · Ctrl+Shift+R`;
    }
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
