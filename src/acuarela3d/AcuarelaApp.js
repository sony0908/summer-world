/**
 * Aplicación principal de Acuarela 3D (MVP estilo Feather 3D con acuarela y tinta reales en 3D).
 * Flujo:
 * 1. Cámara orbital 360° + grilla 3D limpia en el suelo.
 * 2. Sistema de planos activos (Frontal / Lateral / Superior / Desde vista actual + profundidad e inclinación).
 * 3. Trazo de tinta a mano alzada capturado sobre el plano activo (Surface Pen con presión + overlay 2D sin latencia).
 * 4. Al cerrar una forma -> relleno automático de acuarela en ese mismo plano (tinta siempre encima).
 * 5. Duplicar y espejar una hoja completa para dar volumen (ej. el otro costado de un auto o casa).
 * 6. Control de orden de capas por hoja (atrás -> adelante) + Deshacer / Rehacer.
 */
import * as THREE from 'three';
import { SurfacePenInput } from '../sketch3d/SurfacePenInput.js';
import { LiteModeManager } from '../sketch3d/LiteModeManager.js';
import { DrawingPlaneManager } from './DrawingPlaneManager.js';
import { buildInkStrokeMesh, isClosedContour, distancePointToPolyline } from './InkStrokeBuilder.js';
import { buildWatercolorWashMesh } from './WatercolorWashBuilder.js';

const WATERCOLOR_PALETTE = [
  { name: 'Azul Cielo', hex: '#5b9bd5' },
  { name: 'Verde Salvia', hex: '#7aa974' },
  { name: 'Ocre Cálido', hex: '#e0a952' },
  { name: 'Terracota', hex: '#d46a52' },
  { name: 'Rosa Flor', hex: '#df8aa6' },
  { name: 'Lavanda', hex: '#8f84c2' },
  { name: 'Madera', hex: '#9e6f47' },
  { name: 'Gris Piedra', hex: '#7f8c96' },
];

const INK_COLORS = [
  { name: 'Tinta Carbón', hex: '#231f20' },
  { name: 'Tinta Sepia', hex: '#4a3222' },
  { name: 'Tinta Índigo', hex: '#1f3654' },
];

class AcuarelaApp {
  constructor() {
    this.stageEl = document.getElementById('acuarela-stage');
    this.canvas3d = document.getElementById('acuarela-canvas');
    this.overlay2d = document.getElementById('acuarela-overlay');
    this.ctx2d = this.overlay2d.getContext('2d');

    // Estado artístico
    this.tool = 'ink'; // 'ink' | 'eraser' | 'orbit'
    this.autoFill = true;
    this.washColor = WATERCOLOR_PALETTE[0].hex;
    this.inkColor = INK_COLORS[0].hex;
    this.inkWidth = 0.032;
    this.washOpacity = 0.78;
    this.darkMode = false;

    // Trazo activo en curso (buffers reutilizados)
    this._drawing = false;
    this._activeRawPlanePts = []; // [{ u, v, pressure }]
    this._activeScreenPts = [];   // [{ x, y, pressure }]
    this._projBuf = { u: 0, v: 0, world: new THREE.Vector3() };

    // Historial Undo / Redo
    this._undoStack = [];
    this._redoStack = [];
    this._nextItemId = 1;

    // Estado de cámara orbital 360°
    this.orbit = {
      target: new THREE.Vector3(0, 1.5, 0),
      radius: 8.5,
      theta: 0.42, // ángulo horizontal
      phi: 1.44,   // ángulo vertical (casi a nivel)
      animating: false,
      animStart: 0,
      animDur: 320,
      from: null,
      to: null,
    };

    // Estado para mouse derecho / rueda
    this._mouseOrbitActive = false;
    this._mousePanActive = false;
    this._lastMouseX = 0;
    this._lastMouseY = 0;

    this._initScene();
    this._initInput();
    this._initUI();
    this._resize();

    // Crear la primera hoja Frontal lista para dibujar de inmediato
    this.planeMgr.createPlane('front', { name: 'Frontal 1', offset: 0 });
    this._refreshPlaneUI();
    this._showToast('Dibuja una forma cerrada sobre la hoja para pintarla con acuarela');

    // Exponer estado mínimo para depuración / pruebas
    window.__ACUARELA_APP__ = this;

    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf6f1e7);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 160);
    this._applyOrbitToCamera();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas3d,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Modo liviano automático para Intel UHD 620 (Surface Pro 6)
    this.liteMode = new LiteModeManager({
      renderer: this.renderer,
      onResize: () => this._resize(),
    });
    if (this.liteMode.autoDetected) {
      this.liteMode.setEnabled(true);
    }

    // Grilla 3D limpia en el suelo (generada por sistema, perfectamente recta y uniforme)
    this._buildFloorGrid();

    // Gestor de planos de dibujo 3D
    this.planeMgr = new DrawingPlaneManager(this.scene);
  }

  _buildFloorGrid() {
    if (this.floorGrid) {
      this.scene.remove(this.floorGrid);
      this.floorGrid.geometry?.dispose();
      if (Array.isArray(this.floorGrid.material)) {
        this.floorGrid.material.forEach((m) => m.dispose());
      } else {
        this.floorGrid.material?.dispose();
      }
    }
    const centerColor = this.darkMode ? 0x4b5563 : 0xb8ae9c;
    const gridColor = this.darkMode ? 0x2f3542 : 0xdcd4c4;
    this.floorGrid = new THREE.GridHelper(18, 18, centerColor, gridColor);
    this.floorGrid.position.y = 0;
    this.floorGrid.renderOrder = -30;
    this.scene.add(this.floorGrid);
  }

  _initInput() {
    // Bloquear menú contextual global para que Windows Ink no interrumpa al mantener el lápiz
    window.addEventListener('contextmenu', (e) => e.preventDefault(), { passive: false });

    this.penInput = new SurfacePenInput(this.stageEl, {
      onStrokeStart: (pt) => this._onPointerStrokeStart(pt),
      onStrokePoint: (pt) => this._onPointerStrokeMove(pt),
      onStrokeEnd: (pt) => this._onPointerStrokeEnd(pt),
      onOrbitDelta: (dx, dy) => this._orbitByPixels(dx, dy),
      onPinchPan: (scaleDelta, dx, dy) => this._pinchAndPan(scaleDelta, dx, dy),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onDoubleTap: () => this.frameActivePlane(),
    });
    this.penInput.attach();

    // Soporte de mouse derecho/medio para orbitar y rueda para zoom en escritorio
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
      if (this._mousePanActive) {
        this._panByPixels(dx, dy);
      } else {
        this._orbitByPixels(dx, dy);
      }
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
      const factor = e.deltaY > 0 ? 1.09 : 0.92;
      this.orbit.radius = Math.max(1.8, Math.min(28, this.orbit.radius * factor));
      this._applyOrbitToCamera();
    }, { passive: false });

    // Atajos de teclado simples
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.redo();
      } else if (e.key === '1') {
        this._selectOrientation('front');
      } else if (e.key === '2') {
        this._selectOrientation('side');
      } else if (e.key === '3') {
        this._selectOrientation('top');
      } else if (e.key.toLowerCase() === 'f') {
        this.frameActivePlane();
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

    // Canvas 2D overlay para dibujo con latencia cero
    const dpr = this.liteMode?.enabled ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.overlay2d.width = Math.max(1, Math.floor(w * dpr));
    this.overlay2d.height = Math.max(1, Math.floor(h * dpr));
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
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
      this.orbit.radius = Math.max(1.8, Math.min(28, this.orbit.radius / scaleDelta));
    }
    this._panByPixels(dx, dy);
    this._applyOrbitToCamera();
  }

  /**
   * Alinea la cámara suavemente de frente al plano activo (también al dar doble toque con 1 dedo).
   */
  frameActivePlane() {
    const plane = this.planeMgr.getActivePlane();
    if (!plane) return;

    // Elegir el lado del plano hacia donde ya está mirando la cámara (para poder dibujar por delante o por detrás)
    const camToOrigin = new THREE.Vector3().subVectors(this.camera.position, plane.origin);
    const sideSign = camToOrigin.dot(plane.normal) >= 0 ? 1 : -1;
    const desiredDir = plane.normal.clone().multiplyScalar(sideSign).normalize();

    const nextPhi = Math.max(0.08, Math.min(Math.PI - 0.08, Math.acos(THREE.MathUtils.clamp(desiredDir.y, -1, 1))));
    const nextTheta = Math.atan2(desiredDir.x, desiredDir.z);

    // Camino angular más corto en theta
    let dTheta = nextTheta - this.orbit.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;

    this.orbit.from = {
      target: this.orbit.target.clone(),
      theta: this.orbit.theta,
      phi: this.orbit.phi,
    };
    this.orbit.to = {
      target: plane.origin.clone(),
      theta: this.orbit.theta + dTheta,
      phi: nextPhi,
    };
    this.orbit.animStart = performance.now();
    this.orbit.animating = true;
  }

  // ==================== DIBUJO SOBRE EL PLANO ACTIVO ====================

  _onPointerStrokeStart(pt) {
    if (this.tool === 'orbit' && !pt.isEraser) {
      this._lastMouseX = pt.x;
      this._lastMouseY = pt.y;
      this._drawing = true;
      return;
    }

    const plane = this.planeMgr.getActivePlane();
    if (!plane || !plane.visible) {
      this._showToast('La hoja activa está oculta; actívala en Hojas para dibujar.');
      return;
    }

    // Borrador (herramienta goma o extremo trasero del Surface Pen)
    if (this.tool === 'eraser' || pt.isEraser) {
      this._drawing = true;
      this._eraseAtScreenPoint(pt.x, pt.y);
      return;
    }

    const rect = this.stageEl.getBoundingClientRect();
    const hit = this.planeMgr.projectScreenToActivePlane(pt.x, pt.y, rect, this.camera, this._projBuf);
    if (!hit) return;

    this._drawing = true;
    this._activeRawPlanePts = [{ u: hit.u, v: hit.v, pressure: pt.pressure }];
    this._activeScreenPts = [{ x: pt.x, y: pt.y, pressure: pt.pressure }];
    this._redrawOverlay2D();
  }

  _onPointerStrokeMove(pt) {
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
      this._eraseAtScreenPoint(pt.x, pt.y);
      return;
    }

    // Evitar micro-saltos al rozar con presión casi nula en Surface Pen
    if (pt.pointerType === 'pen' && pt.pressure < 0.03) return;

    const rect = this.stageEl.getBoundingClientRect();
    const hit = this.planeMgr.projectScreenToActivePlane(pt.x, pt.y, rect, this.camera, this._projBuf);
    if (!hit) return;

    const last = this._activeRawPlanePts[this._activeRawPlanePts.length - 1];
    if (last && Math.hypot(hit.u - last.u, hit.v - last.v) < 0.008) return;

    this._activeRawPlanePts.push({ u: hit.u, v: hit.v, pressure: pt.pressure });
    this._activeScreenPts.push({ x: pt.x, y: pt.y, pressure: pt.pressure });
    this._redrawOverlay2D();
  }

  _onPointerStrokeEnd() {
    if (!this._drawing) return;
    this._drawing = false;
    this._clearOverlay2D();

    if (this.tool === 'orbit' || this.tool === 'eraser') {
      this._activeRawPlanePts = [];
      this._activeScreenPts = [];
      return;
    }

    const plane = this.planeMgr.getActivePlane();
    if (!plane || this._activeRawPlanePts.length < 2) {
      this._activeRawPlanePts = [];
      this._activeScreenPts = [];
      return;
    }

    const rawPts = this._activeRawPlanePts;
    const closed = this.autoFill && isClosedContour(rawPts);
    const seed = Math.floor(Math.random() * 99991);

    const createdItems = [];

    // 1. Si cerró la forma y Auto-Acuarela está activo -> generar relleno de acuarela en ese mismo plano
    if (closed) {
      const washItem = this._addWashToPlane(plane, {
        points: rawPts.map((p) => ({ u: p.u, v: p.v })),
        color: this.washColor,
        opacity: this.washOpacity,
        seed,
      });
      if (washItem) createdItems.push(washItem);
    }

    // 2. Construir el trazo de tinta suelta encima de la acuarela en el mismo plano
    const strokeItem = this._addStrokeToPlane(plane, {
      points: rawPts.map((p) => ({ u: p.u, v: p.v, pressure: p.pressure })),
      color: this.inkColor,
      width: this.inkWidth,
      opacity: 0.92,
      closed,
      seed,
      linkedWashId: createdItems[0]?.id || null,
    });
    if (strokeItem) createdItems.push(strokeItem);

    if (createdItems.length > 0) {
      this._pushUndo({
        kind: 'add-items',
        planeId: plane.id,
        items: createdItems,
      });
      this.planeMgr._syncLayerOrders();
      if (closed) {
        this._showToast('Forma cerrada · Acuarela aplicada en la hoja');
      }
    }

    this._activeRawPlanePts = [];
    this._activeScreenPts = [];
  }

  _addWashToPlane(plane, data) {
    const maxTexSize = this.liteMode?.enabled ? 224 : 320;
    const built = buildWatercolorWashMesh(data.points, {
      color: data.color,
      opacity: data.opacity,
      seed: data.seed,
      maxTexSize,
    });
    if (!built) return null;

    const item = {
      id: this._nextItemId++,
      type: 'wash',
      mesh: built.mesh,
      data,
    };
    plane.group.add(item.mesh);
    plane.items.push(item);
    return item;
  }

  _addStrokeToPlane(plane, data) {
    const built = buildInkStrokeMesh(data.points, {
      color: data.color,
      width: data.width,
      opacity: data.opacity,
      closed: data.closed,
      seed: data.seed,
    });
    if (!built) return null;

    const item = {
      id: this._nextItemId++,
      type: 'stroke',
      mesh: built.mesh,
      data,
    };
    plane.group.add(item.mesh);
    plane.items.push(item);
    return item;
  }

  /**
   * Borra el trazo (y su relleno de acuarela asociado) más cercano al lápiz en la hoja activa.
   */
  _eraseAtScreenPoint(sx, sy) {
    const plane = this.planeMgr.getActivePlane();
    if (!plane || plane.items.length === 0) return;

    const rect = this.stageEl.getBoundingClientRect();
    const hit = this.planeMgr.projectScreenToActivePlane(sx, sy, rect, this.camera, this._projBuf);
    if (!hit) return;

    const eraseRadius = Math.max(0.14, this.inkWidth * 5.5);
    let targetStroke = null;
    let bestDist = eraseRadius;

    for (let i = plane.items.length - 1; i >= 0; i--) {
      const it = plane.items[i];
      if (it.type !== 'stroke') continue;
      const d = distancePointToPolyline(hit.u, hit.v, it.data.points);
      if (d < bestDist) {
        bestDist = d;
        targetStroke = it;
      }
    }

    if (!targetStroke) return;

    const removed = [];
    this._detachItemFromPlane(plane, targetStroke);
    removed.push(targetStroke);

    // Si el trazo tenía una acuarela asociada, borrarla también
    if (targetStroke.data.linkedWashId) {
      const wash = plane.items.find((it) => it.id === targetStroke.data.linkedWashId);
      if (wash) {
        this._detachItemFromPlane(plane, wash);
        removed.push(wash);
      }
    }

    this._pushUndo({
      kind: 'remove-items',
      planeId: plane.id,
      items: removed,
    });
  }

  _detachItemFromPlane(plane, item) {
    const idx = plane.items.indexOf(item);
    if (idx >= 0) plane.items.splice(idx, 1);
    plane.group.remove(item.mesh);
  }

  // ==================== OVERLAY 2D SIN LATENCIA ====================

  _clearOverlay2D() {
    this.ctx2d.clearRect(0, 0, this.overlay2d.width, this.overlay2d.height);
  }

  _redrawOverlay2D() {
    const ctx = this.ctx2d;
    this._clearOverlay2D();
    const pts = this._activeScreenPts;
    if (pts.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = this.inkColor;

    // Dibujar segmentos con grosor proporcional a la presión del lápiz
    const pxScale = Math.max(2, this.inkWidth * 110);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      ctx.lineWidth = Math.max(1.2, pxScale * (0.45 + 0.9 * b.pressure));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Si el trazo está cerca de cerrarse, mostrar un pequeño aro cálido de aviso en el inicio
    if (this.autoFill && this._activeRawPlanePts.length >= 8 && isClosedContour(this._activeRawPlanePts)) {
      const first = pts[0];
      ctx.strokeStyle = this.washColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(first.x, first.y, 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  // ==================== DUPLICAR Y ESPEJAR HOJAS ====================

  /**
   * Duplica la hoja activa con todos sus trazos y acuarelas, desplazada en profundidad
   * para darle ancho al objeto (por ejemplo el otro lado de un auto o pared trasera).
   */
  duplicateActivePlane(depthStep = 1.4) {
    const src = this.planeMgr.getActivePlane();
    if (!src) return;

    const nextOffset = src.offset >= 0 ? src.offset + depthStep : src.offset - depthStep;
    const copy = this.planeMgr.createPlane(src.orientation, {
      name: `${src.name} (copia)`,
      baseOrigin: src.baseOrigin,
      right: src.baseRight,
      up: src.baseUp,
      normal: src.baseNormal,
      offset: Math.max(-5, Math.min(5, nextOffset)),
      tiltDeg: src.tiltDeg,
    });

    this._cloneItemsBetweenPlanes(src, copy, false);
    this.planeMgr._syncLayerOrders();
    this._refreshPlaneUI();
    this._showToast(`Hoja duplicada con profundidad ${copy.offset.toFixed(1)}`);
  }

  /**
   * Espeja la hoja activa al lado opuesto (invirtiendo su desplazamiento respecto al centro
   * o creando su reflejo espejo para armar objetos simétricos).
   */
  mirrorActivePlane() {
    const src = this.planeMgr.getActivePlane();
    if (!src) return;

    // Si está en el centro (offset ~0), separar a +1.2 y poner el espejo en -1.2
    let mirrorOffset = -src.offset;
    if (Math.abs(src.offset) < 0.15) {
      this.planeMgr.setPlaneOffset(src.id, 1.2);
      mirrorOffset = -1.2;
    }

    const mirrored = this.planeMgr.createPlane(src.orientation, {
      name: `${src.name} (espejo)`,
      baseOrigin: src.baseOrigin,
      right: src.baseRight,
      up: src.baseUp,
      normal: src.baseNormal,
      offset: Math.max(-5, Math.min(5, mirrorOffset)),
      tiltDeg: -src.tiltDeg,
    });

    // Clonar todos los trazos y acuarelas en la nueva hoja
    this._cloneItemsBetweenPlanes(src, mirrored, false);
    this.planeMgr._syncLayerOrders();
    this._refreshPlaneUI();
    this._showToast(`Hoja espejada en el lado opuesto (${mirrored.offset.toFixed(1)})`);
  }

  _cloneItemsBetweenPlanes(src, dst, flipU = false) {
    const washIdMap = new Map();

    // Primero clonar manchas de acuarela
    for (const item of src.items) {
      if (item.type !== 'wash') continue;
      const clonedPts = item.data.points.map((p) => ({ u: flipU ? -p.u : p.u, v: p.v }));
      const newWash = this._addWashToPlane(dst, {
        ...item.data,
        points: clonedPts,
      });
      if (newWash) washIdMap.set(item.id, newWash.id);
    }

    // Luego clonar trazos de tinta
    for (const item of src.items) {
      if (item.type !== 'stroke') continue;
      const clonedPts = item.data.points.map((p) => ({
        u: flipU ? -p.u : p.u,
        v: p.v,
        pressure: p.pressure,
      }));
      this._addStrokeToPlane(dst, {
        ...item.data,
        points: clonedPts,
        linkedWashId: item.data.linkedWashId ? (washIdMap.get(item.data.linkedWashId) || null) : null,
      });
    }
  }

  // ==================== DESHACER / REHACER ====================

  _pushUndo(action) {
    this._undoStack.push(action);
    if (this._undoStack.length > 60) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  undo() {
    const action = this._undoStack.pop();
    if (!action) return;
    const plane = this.planeMgr.getPlaneById(action.planeId);
    if (!plane) return;

    if (action.kind === 'add-items') {
      action.items.forEach((it) => this._detachItemFromPlane(plane, it));
    } else if (action.kind === 'remove-items') {
      action.items.forEach((it) => {
        plane.group.add(it.mesh);
        plane.items.push(it);
      });
    }

    this._redoStack.push(action);
    this.planeMgr._syncLayerOrders();
  }

  redo() {
    const action = this._redoStack.pop();
    if (!action) return;
    const plane = this.planeMgr.getPlaneById(action.planeId);
    if (!plane) return;

    if (action.kind === 'add-items') {
      action.items.forEach((it) => {
        plane.group.add(it.mesh);
        plane.items.push(it);
      });
    } else if (action.kind === 'remove-items') {
      action.items.forEach((it) => this._detachItemFromPlane(plane, it));
    }

    this._undoStack.push(action);
    this.planeMgr._syncLayerOrders();
  }

  // ==================== INTERFAZ DE USUARIO ====================

  _initUI() {
    // 1. Paleta de acuarela
    const paletteEl = document.getElementById('ac-palette');
    WATERCOLOR_PALETTE.forEach((swatch, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ac-swatch' + (idx === 0 ? ' active' : '');
      btn.style.background = swatch.hex;
      btn.title = swatch.name;
      btn.addEventListener('click', () => {
        this.washColor = swatch.hex;
        paletteEl.querySelectorAll('.ac-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('ac-custom-color').value = swatch.hex;
      });
      paletteEl.appendChild(btn);
    });

    const customColor = document.getElementById('ac-custom-color');
    customColor.value = this.washColor;
    customColor.addEventListener('input', (e) => {
      this.washColor = e.target.value;
      paletteEl.querySelectorAll('.ac-swatch').forEach((b) => b.classList.remove('active'));
    });

    // 2. Color de tinta
    const inkRow = document.getElementById('ac-ink-colors');
    INK_COLORS.forEach((ink, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ac-ink-dot' + (idx === 0 ? ' active' : '');
      btn.style.background = ink.hex;
      btn.title = ink.name;
      btn.addEventListener('click', () => {
        this.inkColor = ink.hex;
        inkRow.querySelectorAll('.ac-ink-dot').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      inkRow.appendChild(btn);
    });

    // 3. Herramientas izquierda
    const setTool = (t) => {
      this.tool = t;
      document.querySelectorAll('[data-tool]').forEach((b) => {
        b.classList.toggle('active', b.dataset.tool === t);
      });
    };
    document.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });

    const autoFillBtn = document.getElementById('ac-autofill-btn');
    autoFillBtn.addEventListener('click', () => {
      this.autoFill = !this.autoFill;
      autoFillBtn.classList.toggle('active', this.autoFill);
      this._showToast(this.autoFill
        ? 'Auto-Acuarela activada: al cerrar una forma se pinta sola'
        : 'Solo tinta: ideal para detalles, ventanas y texto en 3D');
    });

    const sizeSlider = document.getElementById('ac-size');
    sizeSlider.addEventListener('input', (e) => {
      this.inkWidth = Number(e.target.value) / 1000;
    });

    const opacitySlider = document.getElementById('ac-opacity');
    opacitySlider.addEventListener('input', (e) => {
      this.washOpacity = Number(e.target.value) / 100;
    });

    document.getElementById('ac-undo').addEventListener('click', () => this.undo());
    document.getElementById('ac-redo').addEventListener('click', () => this.redo());

    // 4. Cápsula inferior de Planos (Hojas)
    document.querySelectorAll('[data-orient]').forEach((btn) => {
      btn.addEventListener('click', () => this._selectOrientation(btn.dataset.orient));
    });

    const offsetSlider = document.getElementById('ac-offset');
    const offsetVal = document.getElementById('ac-offset-val');
    offsetSlider.addEventListener('input', (e) => {
      const plane = this.planeMgr.getActivePlane();
      if (!plane) return;
      const val = Number(e.target.value);
      this.planeMgr.setPlaneOffset(plane.id, val);
      offsetVal.textContent = val.toFixed(1);
    });

    const tiltSlider = document.getElementById('ac-tilt');
    const tiltVal = document.getElementById('ac-tilt-val');
    tiltSlider.addEventListener('input', (e) => {
      const plane = this.planeMgr.getActivePlane();
      if (!plane) return;
      const deg = Number(e.target.value);
      this.planeMgr.setPlaneTilt(plane.id, deg);
      tiltVal.textContent = `${deg}°`;
    });

    document.getElementById('ac-frame').addEventListener('click', () => this.frameActivePlane());
    document.getElementById('ac-dup').addEventListener('click', () => this.duplicateActivePlane(1.4));
    document.getElementById('ac-mirror').addEventListener('click', () => this.mirrorActivePlane());

    const guideBtn = document.getElementById('ac-guide-toggle');
    guideBtn.addEventListener('click', () => {
      const next = !this.planeMgr.guideVisible;
      this.planeMgr.setGuideVisible(next);
      guideBtn.classList.toggle('active', next);
    });

    // 5. Panel derecho de Hojas (orden de capas)
    const layersPanel = document.getElementById('ac-layers-panel');
    const layersToggle = document.getElementById('ac-layers-toggle');
    layersToggle.addEventListener('click', () => {
      const open = !layersPanel.classList.contains('open');
      layersPanel.classList.toggle('open', open);
      layersToggle.classList.toggle('active', open);
      if (open) this._refreshPlaneUI();
    });
    document.getElementById('ac-new-plane-btn').addEventListener('click', () => {
      const cur = this.planeMgr.getActivePlane();
      const orient = cur ? cur.orientation : 'front';
      this.planeMgr.createPlane(orient === 'custom' ? 'front' : orient, {
        offset: cur ? Math.min(4.5, cur.offset + 0.8) : 0,
      });
      this._refreshPlaneUI();
    });

    // 6. Controles superiores (Tema claro/oscuro, Modo liviano)
    const themeBtn = document.getElementById('ac-theme-btn');
    themeBtn.addEventListener('click', () => {
      this.darkMode = !this.darkMode;
      document.body.classList.toggle('dark', this.darkMode);
      this.scene.background.setHex(this.darkMode ? 0x1d1f24 : 0xf6f1e7);
      this._buildFloorGrid();
      this.planeMgr.setDarkMode(this.darkMode);
      themeBtn.textContent = this.darkMode ? '☀' : '🌙';
    });

    const liteBtn = document.getElementById('ac-lite-btn');
    liteBtn.classList.toggle('active', this.liteMode.enabled);
    liteBtn.addEventListener('click', () => {
      this.liteMode.setEnabled(!this.liteMode.enabled);
      liteBtn.classList.toggle('active', this.liteMode.enabled);
      this._showToast(this.liteMode.enabled ? 'Modo liviano activado (60 FPS Surface)' : 'Modo alta resolución activado');
    });

    // Sello de versión discreto abajo a la izquierda
    const verEl = document.getElementById('ac-build-tag');
    if (verEl && typeof __STUDIO_BUILD__ !== 'undefined') {
      verEl.textContent = `Acuarela 3D · ${__STUDIO_BUILD__} · Ctrl+Shift+R`;
    }
  }

  _selectOrientation(orient) {
    if (orient === 'custom') {
      this.planeMgr.createPlane('custom', {
        camera: this.camera,
        target: this.orbit.target,
      });
      this._showToast('Hoja creada frente a tu vista actual');
    } else {
      this.planeMgr.switchOrCreateOrientation(orient);
    }
    this._refreshPlaneUI();
  }

  _refreshPlaneUI() {
    const active = this.planeMgr.getActivePlane();
    if (!active) return;

    // Resaltar orientación activa
    document.querySelectorAll('[data-orient]').forEach((b) => {
      b.classList.toggle('active', b.dataset.orient === active.orientation);
    });

    // Sincronizar sliders de profundidad e inclinación
    const offsetSlider = document.getElementById('ac-offset');
    const offsetVal = document.getElementById('ac-offset-val');
    offsetSlider.value = String(active.offset);
    offsetVal.textContent = active.offset.toFixed(1);

    const tiltSlider = document.getElementById('ac-tilt');
    const tiltVal = document.getElementById('ac-tilt-val');
    tiltSlider.value = String(active.tiltDeg);
    tiltVal.textContent = `${Math.round(active.tiltDeg)}°`;

    // Renderizar lista de Hojas (arriba = pinta más adelante, abajo = pinta más atrás)
    const listEl = document.getElementById('ac-layers-list');
    listEl.innerHTML = '';
    const orderedTopFirst = [...this.planeMgr.planes].reverse();

    orderedTopFirst.forEach((plane) => {
      const row = document.createElement('div');
      row.className = 'ac-layer-row' + (plane.id === active.id ? ' active' : '');

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'ac-layer-name';
      nameBtn.textContent = `${plane.name} (${plane.items.filter((i) => i.type === 'stroke').length})`;
      nameBtn.addEventListener('click', () => {
        this.planeMgr.setActivePlane(plane.id);
        this._refreshPlaneUI();
      });

      const actions = document.createElement('div');
      actions.className = 'ac-layer-actions';

      const mkBtn = (label, title, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
        return b;
      };

      actions.appendChild(mkBtn(plane.visible ? '👁' : '🚫', 'Mostrar / ocultar hoja', () => {
        this.planeMgr.setPlaneVisible(plane.id, !plane.visible);
        this._refreshPlaneUI();
      }));
      actions.appendChild(mkBtn('▲', 'Pintar más adelante', () => {
        this.planeMgr.movePlaneOrder(plane.id, 1);
        this._refreshPlaneUI();
      }));
      actions.appendChild(mkBtn('▼', 'Pintar más atrás', () => {
        this.planeMgr.movePlaneOrder(plane.id, -1);
        this._refreshPlaneUI();
      }));
      if (this.planeMgr.planes.length > 1) {
        actions.appendChild(mkBtn('🗑', 'Eliminar hoja', () => {
          this.planeMgr.deletePlane(plane.id);
          this._refreshPlaneUI();
        }));
      }

      row.appendChild(nameBtn);
      row.appendChild(actions);
      listEl.appendChild(row);
    });
  }

  _showToast(msg) {
    const el = document.getElementById('ac-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ==================== BUCLE PRINCIPAL ====================

  _loop(now) {
    requestAnimationFrame(this._loop);

    // Animación suave de encuadre de cámara
    if (this.orbit.animating && this.orbit.from && this.orbit.to) {
      const t = Math.min(1, (now - this.orbit.animStart) / this.orbit.animDur);
      const ease = 1 - Math.pow(1 - t, 3);
      this.orbit.target.lerpVectors(this.orbit.from.target, this.orbit.to.target, ease);
      this.orbit.theta = THREE.MathUtils.lerp(this.orbit.from.theta, this.orbit.to.theta, ease);
      this.orbit.phi = THREE.MathUtils.lerp(this.orbit.from.phi, this.orbit.to.phi, ease);
      this._applyOrbitToCamera();
      if (t >= 1) this.orbit.animating = false;
    }

    this.renderer.render(this.scene, this.camera);
  }
}

new AcuarelaApp();
