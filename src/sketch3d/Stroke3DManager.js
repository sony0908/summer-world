import * as THREE from 'three';

/**
 * Gestor de trazos 3D fiel a Feather 3D (Bloque 2 completo):
 * - 3 tipos de pincel: 'ink' (Tinta), 'flat' (Pincel ancho / Acuarela), 'tube' (Tubo 3D redondo).
 * - 2 materiales: 'unlit' (Plano) y 'shaded' (Sombreado con luz 3D).
 * - Estabilizador de pulso (Stable Strokes, 0..1) con suavizado EMA sin GC.
 * - Borrador doble: 'erase' (borra tramos/puntos de la curva) y 'vacuum' (aspira curvas enteras).
 * - Cuentagotas (Eyedropper) sobre trazos existentes.
 * - Hold-to-clean (~400ms quieto): recta (0°/45°/90°) o círculo/óvalo.
 * - Undo/Redo unificado (trazos, borrados, cortes parciales, creación y cierre de Guías 3D).
 */

const MAX_ACTIVE_POINTS = 2048;
const HOLD_CLEAN_MS = 400;
const HOLD_MOVE_PX = 8;

function snapCardinalRad(rad, tolDeg = 2.2) {
  const deg = THREE.MathUtils.radToDeg(rad);
  const nearest90 = Math.round(deg / 90) * 90;
  if (Math.abs(deg - nearest90) <= tolDeg) {
    return { rad: THREE.MathUtils.degToRad(nearest90), snapped: true, deg: ((nearest90 % 360) + 360) % 360 };
  }
  return { rad, snapped: false, deg: ((Math.round(deg) % 360) + 360) % 360 };
}

export class Stroke3DManager {
  constructor(scene, overlayCanvas, guideManager) {
    this.scene = scene;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas?.getContext('2d');
    this.guideManager = guideManager;

    this.group = new THREE.Group();
    this.group.name = 'Feather_Strokes';
    this.scene.add(this.group);

    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this._nextId = 1;
    this._activeGroupId = 1;
    this.groupMeta = new Map(); // groupId -> { name: string, locked: boolean }
    this._liquifySnapshots = null;

    // Capas reales de profundidad (independientes de los Grupos):
    // índice 0 = atrás (abajo en la lista), último índice = adelante (arriba en la lista).
    this.layers = [{ id: 1, name: 'Capa 1', visible: true, locked: false }];
    this._activeLayerId = 1;
    this._nextLayerId = 2;

    // Configuración del pincel
    this.color = '#2b241d';
    this.baseWidth = 0.032;
    this.opacity = 1.0;
    this.brushType = 'ink'; // 'ink' | 'flat' | 'tube'
    this.brushTip = 'pointed'; // 'pointed' | 'round' | 'flat' | 'chisel'
    this.materialMode = 'shaded'; // 'unlit' | 'shaded'
    this.stabilizer = 0.25; // 0..1 (Stable Strokes)
    this.watercolorIntensity = 10; // 0..100 (suave por defecto siempre)
    this.pressureEnabled = true; // Si es false (o mouse/touch), tamaño constante
    this.mirrorX = false;
    this.darkMode = false;

    // Buffers pre-alocados (cero GC en pointermove)
    this._bufX = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufY = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufP = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufT = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufCount = 0;
    this._isDrawing = false;
    this._activeMode = 'ink'; // 'guide' | 'ink' | 'flat' | 'tube'
    this._stabX = 0;
    this._stabY = 0;

    // Hold-to-clean (~400ms)
    this._holdTimer = null;
    this._holdAnchorX = 0;
    this._holdAnchorY = 0;
    this._cleaned2D = null;

    // Malla 3D única para vista previa Y trazo final (fuente única de verdad sobre la Guía 3D)
    this._liveViewCtx = null;
    this._livePts3D = [];
    this._liveNormals3D = [];
    this._livePressures = [];
    this._liveTilts = [];
    this._livePreviewMesh = null;
    this._liveMirrorMesh = null;
    this._liveBrushType = 'ink';
    this._liveBrushTip = 'pointed';
    this._liveBaseWidth = 0.032;
    this._liveOpacity = 1.0;
    this._liveColor = '#2b241d';
    this._liveMaterialMode = 'shaded';
    this._liveMirrorX = false;
    this._liveCalligraphic = false;
    this._liveWcIntensity = 10;
    this._liveWcSeed = 0;
    this._liveLayerId = 1;
    // Zona muerta de inicio para estabilizar el ángulo del remate inicial sin afectar el resto del trazo
    this._liveStartOrigin = null;
    this._liveStartLocked = false;
    this._liveStartDir = null;
    this._liveStampMesh = null;

    this._projVec = new THREE.Vector3();
    this._worldVec = new THREE.Vector3();

    this._onChange = () => {};
    this._onHoldClean = () => {};
    this._onGuideStateChange = () => {};
    this._onLayersChange = () => {};
  }

  onChange(cb) {
    this._onChange = cb;
  }

  onHoldClean(cb) {
    this._onHoldClean = cb;
  }

  onLayersChange(cb) {
    this._onLayersChange = cb;
  }

  // ==================== GESTIÓN DE CAPAS REALES (ORDEN DE PROFUNDIDAD) ====================

  getActiveLayer() {
    return this.layers.find((l) => l.id === this._activeLayerId) || this.layers[0] || null;
  }

  getLayerIndex(layerId) {
    const idx = this.layers.findIndex((l) => l.id === layerId);
    return idx >= 0 ? idx : 0;
  }

  setActiveLayer(layerId) {
    const found = this.layers.find((l) => l.id === layerId);
    if (!found) return null;
    this._activeLayerId = found.id;
    this._onLayersChange(this.layers, this._activeLayerId);
    return found;
  }

  /**
   * Comprueba si se puede dibujar en la capa activa (nunca dibujar invisible).
   */
  canDrawOnActiveLayer() {
    const layer = this.getActiveLayer();
    if (!layer) return { ok: false, reason: 'No hay ninguna capa activa.' };
    if (!layer.visible) {
      return { ok: false, reason: `"${layer.name}" está oculta. Activa el ojo 👁 o elige otra capa para dibujar.` };
    }
    if (layer.locked) {
      return { ok: false, reason: `"${layer.name}" está bloqueada. Desbloquéala o elige otra capa.` };
    }
    return { ok: true, layer };
  }

  addLayerAboveActive() {
    const activeIdx = this.getLayerIndex(this._activeLayerId);
    const id = this._nextLayerId++;
    const layer = { id, name: `Capa ${id}`, visible: true, locked: false };
    this.layers.splice(activeIdx + 1, 0, layer);
    this._activeLayerId = id;
    this.syncLayerDepths();
    this._onLayersChange(this.layers, this._activeLayerId);
    return layer;
  }

  addLayerBelowActive() {
    const activeIdx = this.getLayerIndex(this._activeLayerId);
    const id = this._nextLayerId++;
    const layer = { id, name: `Capa ${id}`, visible: true, locked: false };
    this.layers.splice(activeIdx, 0, layer);
    this._activeLayerId = id;
    this.syncLayerDepths();
    this._onLayersChange(this.layers, this._activeLayerId);
    return layer;
  }

  /**
   * Reordena una capa en la lista (+1 = más adelante / arriba, -1 = más atrás / abajo).
   */
  moveLayerOrder(layerId, delta) {
    const idx = this.layers.findIndex((l) => l.id === layerId);
    if (idx < 0) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= this.layers.length) return false;
    const [moved] = this.layers.splice(idx, 1);
    this.layers.splice(nextIdx, 0, moved);
    this.syncLayerDepths();
    this._onLayersChange(this.layers, this._activeLayerId);
    return true;
  }

  toggleLayerVisibility(layerId) {
    const layer = this.layers.find((l) => l.id === layerId);
    if (!layer) return false;
    layer.visible = !layer.visible;
    this.syncLayerDepths();
    this._onLayersChange(this.layers, this._activeLayerId);
    return layer.visible;
  }

  renameLayer(layerId, newName) {
    const layer = this.layers.find((l) => l.id === layerId);
    if (!layer) return false;
    const clean = String(newName || '').trim();
    if (!clean) return false;
    layer.name = clean;
    this._onLayersChange(this.layers, this._activeLayerId);
    return true;
  }

  deleteLayer(layerId) {
    if (this.layers.length <= 1) return false;
    const idx = this.layers.findIndex((l) => l.id === layerId);
    if (idx < 0) return false;
    this.layers.splice(idx, 1);

    // Eliminar los trazos que pertenecían a esa capa
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (s.layerId === layerId) {
        this._removeEntryFromScene(s);
        this.strokes.splice(i, 1);
      }
    }

    if (this._activeLayerId === layerId) {
      const fallback = this.layers[Math.min(idx, this.layers.length - 1)] || this.layers[0];
      this._activeLayerId = fallback.id;
    }
    this.syncLayerDepths();
    this._onLayersChange(this.layers, this._activeLayerId);
    this._onChange(this.strokes.length);
    return true;
  }

  _computeAverageNormal(normals) {
    const avg = new THREE.Vector3(0, 0, 1);
    if (!normals || normals.length === 0) return avg;
    avg.set(0, 0, 0);
    for (let i = 0; i < normals.length; i++) {
      avg.add(normals[i]);
    }
    return avg.lengthSq() > 1e-6 ? avg.normalize() : new THREE.Vector3(0, 0, 1);
  }

  /**
   * Sincroniza profundidad real, orden de pintado (renderOrder), polygonOffset y visibilidad
   * para todos los trazos según: 1) posición de su capa en la lista, 2) orden del trazo en la capa.
   * Elimina la regla fija de "tinta encima de acuarela" y evita z-fighting o parpadeo.
   */
  syncLayerDepths() {
    const layerIndexMap = new Map();
    const layerVisMap = new Map();
    const layerStrokeCounters = new Map();

    this.layers.forEach((l, idx) => {
      layerIndexMap.set(l.id, idx);
      layerVisMap.set(l.id, l.visible);
      layerStrokeCounters.set(l.id, 0);
    });

    const fallbackLayerId = this.layers[0]?.id ?? 1;

    for (const s of this.strokes) {
      const lid = layerIndexMap.has(s.layerId) ? s.layerId : fallbackLayerId;
      s.layerId = lid;
      const layerIdx = layerIndexMap.get(lid) ?? 0;
      const layerVisible = layerVisMap.get(lid) ?? true;
      const strokeIdx = layerStrokeCounters.get(lid) ?? 0;
      layerStrokeCounters.set(lid, strokeIdx + 1);

      // 1. Orden de pintado estricto: capa primero, luego orden del trazo dentro de la capa
      const order = (layerIdx + 1) * 1000 + strokeIdx;

      // 2. Micro-desplazamiento invisible a lo largo de la normal del plano (1.2 mm por capa)
      //    Invisible de lado al orbitar, pero separa limpiamente en el z-buffer desde cualquier ángulo.
      const normal = this._computeAverageNormal(s.normals);
      const offsetDist = layerIdx * 0.0012 + strokeIdx * 0.00006;
      const nextOffset = normal.clone().multiplyScalar(offsetDist);

      if (!s._appliedDepthOffset) s._appliedDepthOffset = new THREE.Vector3();
      if (s.mesh) {
        s.mesh.position.sub(s._appliedDepthOffset).add(nextOffset);
        s.mesh.renderOrder = order;
        const groupVisible = s._groupHidden ? false : true;
        s.mesh.visible = layerVisible && groupVisible;
        if (s.mesh.material) {
          s.mesh.material.polygonOffset = true;
          s.mesh.material.polygonOffsetFactor = -(layerIdx * 2 + 1);
          s.mesh.material.polygonOffsetUnits = -(layerIdx * 2 + 1);
        }
      }
      s._appliedDepthOffset.copy(nextOffset);

      if (s.mirrorMesh) {
        const mNormal = new THREE.Vector3(-normal.x, normal.y, normal.z);
        const nextMOffset = mNormal.multiplyScalar(offsetDist);
        if (!s._appliedMirrorDepthOffset) s._appliedMirrorDepthOffset = new THREE.Vector3();
        s.mirrorMesh.position.sub(s._appliedMirrorDepthOffset).add(nextMOffset);
        s.mirrorMesh.renderOrder = order;
        const groupVisible = s._groupHidden ? false : true;
        s.mirrorMesh.visible = layerVisible && groupVisible;
        if (s.mirrorMesh.material) {
          s.mirrorMesh.material.polygonOffset = true;
          s.mirrorMesh.material.polygonOffsetFactor = -(layerIdx * 2 + 1);
          s.mirrorMesh.material.polygonOffsetUnits = -(layerIdx * 2 + 1);
        }
        s._appliedMirrorDepthOffset.copy(nextMOffset);
      }
    }
  }

  onGuideStateChange(cb) {
    this._onGuideStateChange = cb;
  }

  startNewGroup() {
    this._activeGroupId++;
    return this._activeGroupId;
  }

  setActiveGroup(groupId) {
    if (groupId == null) return;
    this._activeGroupId = groupId;
  }

  getDrawingCenter(fallback) {
    if (this.strokes.length === 0) return fallback.clone();
    const box = new THREE.Box3();
    for (const s of this.strokes) {
      if (s.mesh.visible) box.expandByObject(s.mesh);
    }
    if (box.isEmpty()) return fallback.clone();
    const center = new THREE.Vector3();
    box.getCenter(center);
    return center;
  }

  getStrokeWorldPoints(entry) {
    if (!entry) return [];
    entry.mesh.updateMatrixWorld();
    const mat = entry.mesh.matrixWorld;
    return entry.points.map((p) => p.clone().applyMatrix4(mat));
  }

  setLoftHighlightIds(idsSet) {
    for (const s of this.strokes) {
      const highlighted = idsSet.has(s.id);
      if (s.mesh?.material?.color) {
        s.mesh.material.color.set(highlighted ? '#f27d26' : s.color);
      }
    }
  }

  resizeOverlay(w, h) {
    if (!this.overlayCanvas) return;
    this.overlayCanvas.width = Math.max(1, Math.round(w));
    this.overlayCanvas.height = Math.max(1, Math.round(h));
  }

  clearOverlay() {
    if (!this.overlayCtx || !this.overlayCanvas) return;
    this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  _clearHoldTimer() {
    if (this._holdTimer) {
      clearTimeout(this._holdTimer);
      this._holdTimer = null;
    }
  }

  _disposeStartStamp() {
    if (this._liveStampMesh) {
      this.group.remove(this._liveStampMesh);
      this._liveStampMesh.geometry?.dispose();
      this._liveStampMesh.material?.dispose();
      this._liveStampMesh = null;
    }
  }

  /**
   * Muestra un sello provisional en el origen mientras el lápiz recorre la zona muerta inicial,
   * evitando cualquier sensación de retraso antes de confirmar la dirección real del trazo.
   */
  _showStartStamp(origin) {
    this._disposeStartStamp();
    if (!origin) return;

    const radius = Math.max(0.005, this._liveBaseWidth * 0.5 * (0.55 + (origin.pressure ?? 0.5) * 0.90));
    const geo = new THREE.CircleGeometry(radius, 18);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(this._liveColor),
      transparent: true,
      opacity: this._liveOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const layerIdx = this.getLayerIndex(this._liveLayerId);
    const strokesInLayer = this.strokes.filter((s) => s.layerId === this._liveLayerId).length;
    const offsetDist = layerIdx * 0.0012 + strokesInLayer * 0.00006;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(origin.point).addScaledVector(origin.normal, offsetDist);
    // Orientar el sello exactamente acostado sobre el plano de la guía
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), origin.normal);
    mesh.quaternion.copy(quat);
    mesh.renderOrder = (layerIdx + 1) * 1000 + strokesInLayer;

    this._liveStampMesh = mesh;
    this.group.add(mesh);
  }

  _disposeLivePreview() {
    this._disposeStartStamp();
    if (this._livePreviewMesh) {
      this.group.remove(this._livePreviewMesh);
      this._livePreviewMesh.geometry?.dispose();
      this._livePreviewMesh.material?.dispose();
      this._livePreviewMesh = null;
    }
    if (this._liveMirrorMesh) {
      this.group.remove(this._liveMirrorMesh);
      this._liveMirrorMesh.geometry?.dispose();
      this._liveMirrorMesh.material?.dispose();
      this._liveMirrorMesh = null;
    }
  }

  _syncLivePreviewMesh() {
    if (this._livePts3D.length < 2) return;

    const capOpts = {
      calligraphicLine: this._liveCalligraphic,
      brushTip: this._liveBrushTip,
      startDir: this._liveStartDir,
    };
    const isFlat = this._liveBrushType === 'flat';
    const nextGeo = this._buildStrokeGeometry(
      this._livePts3D,
      this._liveNormals3D,
      this._livePressures,
      this._liveTilts,
      this._liveBaseWidth,
      this._liveBrushType,
      capOpts
    );
    if (!nextGeo) return;

    const layerIdx = this.getLayerIndex(this._liveLayerId);
    const strokesInLayer = this.strokes.filter((s) => s.layerId === this._liveLayerId).length;
    const liveOrder = (layerIdx + 1) * 1000 + strokesInLayer;
    const avgNorm = this._computeAverageNormal(this._liveNormals3D);
    const offsetDist = layerIdx * 0.0012 + strokesInLayer * 0.00006;

    if (!this._livePreviewMesh) {
      // Mismo material final desde el primer fotograma: cero salto visual entre lápiz apoyado y levantado
      const mat = this._makeMaterial(
        this._liveColor,
        this._liveOpacity,
        this._liveMaterialMode,
        isFlat,
        this._liveWcSeed,
        this._liveWcIntensity,
        this._liveBrushType
      );
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -(layerIdx * 2 + 1);
      mat.polygonOffsetUnits = -(layerIdx * 2 + 1);
      this._livePreviewMesh = new THREE.Mesh(nextGeo, mat);
      this._livePreviewMesh.renderOrder = liveOrder;
      this.group.add(this._livePreviewMesh);
    } else {
      const oldGeo = this._livePreviewMesh.geometry;
      this._livePreviewMesh.geometry = nextGeo;
      oldGeo?.dispose();
    }
    this._livePreviewMesh.position.copy(avgNorm).multiplyScalar(offsetDist);

    if (this._liveMirrorX) {
      const mPts = this._livePts3D.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
      const mNorms = this._liveNormals3D.map((n) => new THREE.Vector3(-n.x, n.y, n.z));
      const mStartDir = this._liveStartDir
        ? new THREE.Vector3(-this._liveStartDir.x, this._liveStartDir.y, this._liveStartDir.z)
        : null;
      const mGeo = this._buildStrokeGeometry(
        mPts,
        mNorms,
        this._livePressures,
        this._liveTilts,
        this._liveBaseWidth,
        this._liveBrushType,
        { ...capOpts, startDir: mStartDir }
      );
      if (mGeo) {
        if (!this._liveMirrorMesh) {
          const mMat = this._makeMaterial(
            this._liveColor,
            this._liveOpacity,
            this._liveMaterialMode,
            isFlat,
            this._liveWcSeed + 17.3,
            this._liveWcIntensity,
            this._liveBrushType
          );
          mMat.polygonOffset = true;
          mMat.polygonOffsetFactor = -(layerIdx * 2 + 1);
          mMat.polygonOffsetUnits = -(layerIdx * 2 + 1);
          this._liveMirrorMesh = new THREE.Mesh(mGeo, mMat);
          this._liveMirrorMesh.renderOrder = liveOrder;
          this.group.add(this._liveMirrorMesh);
        } else {
          const oldMGeo = this._liveMirrorMesh.geometry;
          this._liveMirrorMesh.geometry = mGeo;
          oldMGeo?.dispose();
        }
        const mAvgNorm = new THREE.Vector3(-avgNorm.x, avgNorm.y, avgNorm.z);
        this._liveMirrorMesh.position.copy(mAvgNorm).multiplyScalar(offsetDist);
      }
    }
  }

  _project2DListToLive3D(pts2D) {
    if (!this._liveViewCtx) return;
    const { viewW, viewH, camera } = this._liveViewCtx;
    this._disposeStartStamp();
    this._liveStartLocked = true;
    this._livePts3D = [];
    this._liveNormals3D = [];
    this._livePressures = [];
    this._liveTilts = [];
    for (let i = 0; i < pts2D.length; i++) {
      const hit = this.guideManager.projectScreenToGuide(pts2D[i].x, pts2D[i].y, viewW, viewH, camera);
      if (hit) {
        if (this._livePts3D.length === 0 || hit.point.distanceToSquared(this._livePts3D[this._livePts3D.length - 1]) > 0.0002) {
          this._livePts3D.push(hit.point);
          this._liveNormals3D.push(hit.normal);
          this._livePressures.push(pts2D[i].p);
          this._liveTilts.push(pts2D[i].t);
        }
      }
    }
    if (this._livePts3D.length >= 2) {
      this._liveStartDir = this._livePts3D[1].clone().sub(this._livePts3D[0]).normalize();
    }
    this._syncLivePreviewMesh();
  }

  beginStroke(pt, mode = 'ink', viewCtx = null) {
    this._clearHoldTimer();
    this._disposeLivePreview();
    this._cleaned2D = null;
    this._bufCount = 0;
    this._isDrawing = true;
    this._activeMode = mode;
    this._liveViewCtx = viewCtx;
    this._livePts3D = [];
    this._liveNormals3D = [];
    this._livePressures = [];
    this._liveTilts = [];
    this._liveStartOrigin = null;
    this._liveStartLocked = false;
    this._liveStartDir = null;
    this._liveBrushType = mode;
    this._liveBrushTip = this.brushTip || 'pointed';
    // brushSize = ANCHO TOTAL en unidades del mundo. Sin multiplicadores ocultos.
    this._liveBaseWidth = this.baseWidth;
    this._liveOpacity = mode === 'flat' ? Math.min(0.88, this.opacity) : this.opacity;
    this._liveColor = this.color;
    this._liveMaterialMode = this.materialMode;
    this._liveMirrorX = this.mirrorX;
    this._liveCalligraphic = false;
    this._liveWcIntensity = this.watercolorIntensity;
    this._liveWcSeed = Math.random() * 100;
    this._liveLayerId = this._activeLayerId;

    this._stabX = pt.x;
    this._stabY = pt.y;
    this.clearOverlay();
    this.appendPoint(pt, viewCtx);
  }

  appendPoint(pt, viewCtx = null) {
    if (!this._isDrawing || this._bufCount >= MAX_ACTIVE_POINTS) return;
    if (viewCtx) this._liveViewCtx = viewCtx;
    const idx = this._bufCount;

    // Si ya se activó Hold-to-clean, mantener la forma perfecta siguiendo la punta del lápiz con precisión 1:1
    if (this._cleaned2D) {
      // Evitar micro-saltos del digitalizador Surface Pen justo al levantar la punta (presión casi 0)
      if (pt.pointerType === 'pen' && pt.pressure < 0.045) return;

      if (this._cleaned2D.kind === 'line') {
        const { x0, y0, avgP, avgT } = this._cleaned2D;
        // Suavizado ultra fino (solo elimina temblor de 1px sin lag)
        this._cleaned2D.curX += (pt.x - this._cleaned2D.curX) * 0.65;
        this._cleaned2D.curY += (pt.y - this._cleaned2D.curY) * 0.65;
        const tx = this._cleaned2D.curX;
        const ty = this._cleaned2D.curY;

        const rawRad = Math.atan2(ty - y0, tx - x0);
        const { rad: snappedRad, snapped, deg } = snapCardinalRad(rawRad, 2.2);
        const len = Math.max(6, Math.hypot(tx - x0, ty - y0));
        const nx1 = x0 + Math.cos(snappedRad) * len;
        const ny1 = y0 + Math.sin(snappedRad) * len;
        this._cleaned2D.pts = this._buildCleanLinePoints(x0, y0, nx1, ny1, avgP, avgT);
        this._redrawCleanOverlay(this._cleaned2D.pts, true, { x0, y0, x1: nx1, y1: ny1, snapped, deg });
      } else if (this._cleaned2D.kind === 'circle') {
        const { cx, cy, ratioY, avgP, avgT } = this._cleaned2D;
        const r = Math.max(10, Math.hypot(pt.x - cx, pt.y - cy));
        this._cleaned2D.pts = this._buildCleanCirclePoints(cx, cy, r, r * ratioY, avgP, avgT);
        this._redrawCleanOverlay(this._cleaned2D.pts, false);
      }
      return;
    }

    // Estabilizador de pulso (Stable Strokes): filtro EMA suave sin asignaciones
    let px = pt.x;
    let py = pt.y;
    if (idx > 0 && this.stabilizer > 0.01) {
      const alpha = 1 - THREE.MathUtils.clamp(this.stabilizer * 0.82, 0, 0.82);
      this._stabX += (pt.x - this._stabX) * alpha;
      this._stabY += (pt.y - this._stabY) * alpha;
      px = this._stabX;
      py = this._stabY;
    } else {
      this._stabX = px;
      this._stabY = py;
    }

    if (idx > 0) {
      const dx = px - this._bufX[idx - 1];
      const dy = py - this._bufY[idx - 1];
      if (dx * dx + dy * dy < 3.0) return;
    }

    // Presión efectiva: solo el lápiz con presión activa modula tamaño; mouse/touch o toggle OFF usan valor constante
    const effPressure = (this.pressureEnabled && pt.pointerType === 'pen') ? pt.pressure : 0.5;
    const tiltMag = Math.min(60, Math.hypot(pt.tiltX || 0, pt.tiltY || 0)) / 60;
    this._bufX[idx] = px;
    this._bufY[idx] = py;
    this._bufP[idx] = effPressure;
    this._bufT[idx] = tiltMag;
    this._bufCount++;

    if (this._activeMode === 'guide') {
      // Solo la línea naranja del Paso 1 (para crear una Guía 3D nueva) usa el overlay 2D
      if (this.overlayCtx && idx > 0) {
        this._drawOverlaySegment(this._bufX[idx - 1], this._bufY[idx - 1], px, py);
      }
    } else if (this._liveViewCtx) {
      // Trazos sobre la Guía 3D: malla 3D única en vivo (cero overlay 2D)
      const { viewW, viewH, camera } = this._liveViewCtx;
      const hit = this.guideManager.projectScreenToGuide(px, py, viewW, viewH, camera);
      if (hit) {
        if (!this._liveStartOrigin) {
          // 1. Al apoyar el lápiz: guardar el origen y mostrar sello provisional sin crear aún la cinta
          this._liveStartOrigin = {
            point: hit.point.clone(),
            normal: hit.normal.clone(),
            pressure: effPressure,
            tilt: tiltMag,
            screenX: px,
            screenY: py,
          };
          this._showStartStamp(this._liveStartOrigin);
        } else if (!this._liveStartLocked) {
          // 2. Zona muerta inicial: descartar puntos ruidosos hasta superar el umbral proporcional al ancho
          // Umbral proporcional al ancho, no fijo: max(8px en pantalla, brushWidth * 0.6 en mundo)
          const screenDist = Math.hypot(px - this._liveStartOrigin.screenX, py - this._liveStartOrigin.screenY);
          const worldDist = hit.point.distanceTo(this._liveStartOrigin.point);
          const worldThreshold = this._liveBaseWidth * 0.6;
          if (screenDist >= 8 && worldDist >= worldThreshold) {
            // 3. Dirección confirmada: crear UN solo segmento recto limpio origen -> punto actual
            this._liveStartLocked = true;
            this._disposeStartStamp();
            this._liveStartDir = hit.point.clone().sub(this._liveStartOrigin.point).normalize();
            this._livePts3D = [this._liveStartOrigin.point.clone(), hit.point];
            this._liveNormals3D = [this._liveStartOrigin.normal.clone(), hit.normal];
            this._livePressures = [this._liveStartOrigin.pressure, effPressure];
            this._liveTilts = [this._liveStartOrigin.tilt, tiltMag];
            this._syncLivePreviewMesh();
          }
        } else if (hit.point.distanceToSquared(this._livePts3D[this._livePts3D.length - 1]) > 0.0003) {
          // 4. Desde aquí en adelante, continuar exactamente con la lógica normal del trazo
          this._livePts3D.push(hit.point);
          this._liveNormals3D.push(hit.normal);
          this._livePressures.push(effPressure);
          this._liveTilts.push(tiltMag);
          this._syncLivePreviewMesh();
        }
      }
    }

    if (this._bufCount >= 6) {
      const distFromHold = Math.hypot(px - this._holdAnchorX, py - this._holdAnchorY);
      if (distFromHold > HOLD_MOVE_PX || !this._holdTimer) {
        this._holdAnchorX = px;
        this._holdAnchorY = py;
        this._clearHoldTimer();
        this._holdTimer = setTimeout(() => this._triggerHoldToClean(), HOLD_CLEAN_MS);
      }
    }
  }

  _buildCleanLinePoints(x0, y0, x1, y1, avgP, avgT) {
    const pts = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      pts.push({
        x: x0 + (x1 - x0) * f,
        y: y0 + (y1 - y0) * f,
        p: avgP,
        t: avgT,
      });
    }
    return pts;
  }

  _buildCleanCirclePoints(cx, cy, rx, ry, avgP, avgT) {
    const pts = [];
    const steps = 32;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(a) * rx,
        y: cy + Math.sin(a) * ry,
        p: avgP,
        t: avgT,
      });
    }
    return pts;
  }

  // Solo usado para la línea naranja de creación de Guía 3D en el Paso 1
  _drawOverlaySegment(x0, y0, x1, y1) {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = '#f27d26';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  _triggerHoldToClean() {
    this._holdTimer = null;
    if (!this._isDrawing || this._bufCount < 5) return;

    const n = this._bufCount;
    const x0 = this._bufX[0];
    const y0 = this._bufY[0];
    const x1 = this._bufX[n - 1];
    const y1 = this._bufY[n - 1];

    let totalLen = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let avgP = 0, avgT = 0;
    for (let i = 0; i < n; i++) {
      const px = this._bufX[i];
      const py = this._bufY[i];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      avgP += this._bufP[i];
      avgT += this._bufT[i];
      if (i > 0) totalLen += Math.hypot(px - this._bufX[i - 1], py - this._bufY[i - 1]);
    }
    avgP /= n;
    avgT /= n;

    const endDist = Math.hypot(x1 - x0, y1 - y0);
    const diag = Math.hypot(maxX - minX, maxY - minY) || 1;

    if (totalLen > 60 && endDist < Math.max(36, diag * 0.28)) {
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const rx = Math.max(8, (maxX - minX) * 0.5);
      const ry = Math.max(8, (maxY - minY) * 0.5);
      const isAlmostCircle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.22;
      const finalRx = isAlmostCircle ? (rx + ry) * 0.5 : rx;
      const finalRy = isAlmostCircle ? (rx + ry) * 0.5 : ry;

      const pts = this._buildCleanCirclePoints(cx, cy, finalRx, finalRy, avgP, avgT);
      this._cleaned2D = { kind: 'circle', cx, cy, ratioY: finalRy / Math.max(1, finalRx), avgP, avgT, pts };
      this._liveCalligraphic = false;
      this._redrawCleanOverlay(pts, false);
      this._onHoldClean(this._activeMode === 'guide' ? 'Guía circular ✓' : (isAlmostCircle ? 'Círculo limpio ✓' : 'Óvalo limpio ✓'));
      return;
    }

    const rawRad = Math.atan2(y1 - y0, x1 - x0);
    const { rad: snappedRad, snapped, deg } = snapCardinalRad(rawRad, 2.2);
    const len = Math.max(6, endDist);
    const nx1 = x0 + Math.cos(snappedRad) * len;
    const ny1 = y0 + Math.sin(snappedRad) * len;

    const pts = this._buildCleanLinePoints(x0, y0, nx1, ny1, avgP, avgT);
    this._cleaned2D = { kind: 'line', x0, y0, curX: x1, curY: y1, avgP, avgT, pts };
    this._liveCalligraphic = this._activeMode === 'ink';
    this._redrawCleanOverlay(pts, true, { x0, y0, x1: nx1, y1: ny1, snapped, deg });
    this._onHoldClean(this._activeMode === 'guide' ? 'Guía plana ✓ · Arrastra para ajustar' : 'Línea recta ✓ · Arrastra para ajustar');
  }

  _redrawCleanOverlay(pts, tapered = false, guides = null) {
    this.clearOverlay();

    if (this._activeMode === 'guide') {
      for (let i = 1; i < pts.length; i++) {
        this._drawOverlaySegment(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      }
    } else {
      // Actualizar directamente la malla 3D única en vivo (cero dibujo 2D del trazo)
      this._project2DListToLive3D(pts);
    }

    // Mira de precisión en inicio y punta + ángulo en vivo (naranja cuando calza exacto a 0°/90°)
    const ctx = this.overlayCtx;
    if (ctx && guides) {
      const accent = guides.snapped ? '#f27d26' : '#38b2c4';
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(guides.x0, guides.y0, 3.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(guides.x1, guides.y1, 5.5, 0, Math.PI * 2);
      ctx.moveTo(guides.x1 - 9, guides.y1);
      ctx.lineTo(guides.x1 - 4, guides.y1);
      ctx.moveTo(guides.x1 + 4, guides.y1);
      ctx.lineTo(guides.x1 + 9, guides.y1);
      ctx.moveTo(guides.x1, guides.y1 - 9);
      ctx.lineTo(guides.x1, guides.y1 - 4);
      ctx.moveTo(guides.x1, guides.y1 + 4);
      ctx.lineTo(guides.x1, guides.y1 + 9);
      ctx.stroke();

      const label = guides.snapped ? `${guides.deg}° ✓` : `${guides.deg}°`;
      ctx.font = '600 11px system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const lx = guides.x1 + 12;
      const ly = guides.y1 - 12;
      ctx.fillStyle = 'rgba(26, 28, 32, 0.85)';
      ctx.beginPath();
      ctx.roundRect(lx - 4, ly - 11, tw + 8, 16, 5);
      ctx.fill();
      ctx.fillStyle = guides.snapped ? '#ffb26b' : '#e6eef2';
      ctx.fillText(label, lx, ly + 1);
      ctx.restore();
    }
  }

  recordGuideCreate(guide) {
    if (!guide) return;
    this.undoStack.push({ type: 'guide_create', guide });
    this.redoStack.length = 0;
    const newGroupId = this.startNewGroup();
    this.guideManager?.bindGuideToGroup(newGroupId, guide);
    this._onGuideStateChange(true);
  }

  recordGuideClose(closedGuide) {
    if (!closedGuide) return;
    this.undoStack.push({ type: 'guide_close', guide: closedGuide });
    this.redoStack.length = 0;
    this._onGuideStateChange(false);
  }

  endStroke(viewW, viewH, camera, pivot) {
    this._clearHoldTimer();
    if (!this._isDrawing) return null;
    this._isDrawing = false;
    this.clearOverlay();

    if (this._activeMode === 'guide') {
      const srcPts = [];
      if (this._cleaned2D?.pts?.length >= 2) {
        for (const p of this._cleaned2D.pts) srcPts.push(p);
      } else {
        for (let i = 0; i < this._bufCount; i++) {
          srcPts.push({ x: this._bufX[i], y: this._bufY[i], p: this._bufP[i], t: this._bufT[i] });
        }
      }
      this._cleaned2D = null;
      if (srcPts.length < 2) return null;
      const anchor = this.getDrawingCenter(pivot);
      const guide = this.guideManager.createGuideFromScreenPoints(srcPts, viewW, viewH, camera, anchor);
      if (!guide) return null;
      this.recordGuideCreate(guide);
      return { kind: 'guide', guide };
    }

    this._cleaned2D = null;
    this._disposeStartStamp();

    // Si el usuario soltó antes de superar la zona muerta inicial, mantener comportamiento de tap sin crear mini-cinta rota
    if (!this._liveStartLocked || !this._livePreviewMesh || this._livePts3D.length < 2) {
      this._disposeLivePreview();
      return null;
    }

    const mesh = this._livePreviewMesh;
    const mirrorMesh = this._liveMirrorMesh;
    this._livePreviewMesh = null;
    this._liveMirrorMesh = null;

    const brush = this._liveBrushType;

    const entry = {
      id: this._nextId++,
      groupId: this._activeGroupId,
      layerId: this._liveLayerId,
      mesh,
      mirrorMesh,
      points: this._livePts3D,
      normals: this._liveNormals3D,
      pressures: this._livePressures,
      tilts: this._liveTilts,
      color: this._liveColor,
      baseWidth: this._liveBaseWidth,
      opacity: this._liveOpacity,
      brushType: brush,
      materialMode: this._liveMaterialMode,
      mirrorX: this._liveMirrorX,
      capOpts: {
        calligraphicLine: this._liveCalligraphic,
        brushTip: this._liveBrushTip,
        startDir: this._liveStartDir ? this._liveStartDir.clone() : null,
        wcSeed: this._liveWcSeed,
        wcIntensity: this._liveWcIntensity,
      },
      _appliedDepthOffset: mesh.position.clone(),
      _appliedMirrorDepthOffset: mirrorMesh ? mirrorMesh.position.clone() : new THREE.Vector3(),
    };

    this.strokes.push(entry);
    this.syncLayerDepths();
    this.undoStack.push({ type: 'add', entry });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    this._onLayersChange(this.layers, this._activeLayerId);
    return { kind: 'stroke', entry };
  }

  /**
   * Actualiza la intensidad de acuarela únicamente en los trazos de acuarela del grupo seleccionado.
   */
  setGroupWatercolorIntensity(groupId, intensity) {
    const val = THREE.MathUtils.clamp(Number(intensity) || 0, 0, 100);
    const norm = val / 100;
    let changed = false;
    for (const s of this.strokes) {
      if (s.groupId !== groupId || s.brushType !== 'flat') continue;
      if (!s.capOpts) s.capOpts = {};
      s.capOpts.wcIntensity = val;
      if (s.mesh?.material?.userData?.wcUniforms?.uWcIntensity) {
        s.mesh.material.userData.wcUniforms.uWcIntensity.value = norm;
      }
      if (s.mirrorMesh?.material?.userData?.wcUniforms?.uWcIntensity) {
        s.mirrorMesh.material.userData.wcUniforms.uWcIntensity.value = norm;
      }
      changed = true;
    }
    return changed;
  }

  /**
   * Shader procedural de Acuarela controlado por "Intensidad acuarela" (0 a 100):
   * - 0: color sólido plano y suave, sin variaciones.
   * - 0-20 (zona suave por defecto, 10): casi plano (±4% luminosidad máx.), sin borde oscuro, color limpio.
   * - 20-60 (medio): centro suavemente desigual, pigmento muy suave y orgánico (irregular, nunca tubo/dona), grano sutil.
   * - 60-100 (fuerte): acumulación irregular más clara cerca del borde, aguada más marcada y grano visible,
   *   conservando SIEMPRE el matiz original (menta sigue siendo menta, nunca gris-azulado).
   * - Cero expansión fuera de la silueta y cero cambio entre lápiz apoyado y levantado.
   */
  _applyWatercolorShader(mat, seed = 0, intensity = 10) {
    const normIntensity = THREE.MathUtils.clamp(Number(intensity) || 0, 0, 100) / 100;
    mat.userData.wcUniforms = {
      uWcSeed: { value: seed },
      uWcIntensity: { value: normIntensity },
    };
    mat.customProgramCacheKey = () => 'feather_ghibli_watercolor_v4_intensity';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWcSeed = mat.userData.wcUniforms.uWcSeed;
      shader.uniforms.uWcIntensity = mat.userData.wcUniforms.uWcIntensity;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vWcUv;
          varying vec3 vWcWorldPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWcUv = uv;
          vWcWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWcSeed;
          uniform float uWcIntensity;
          varying vec2 vWcUv;
          varying vec3 vWcWorldPos;

          float wcHash(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float wcNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = wcHash(i);
            float b = wcHash(i + vec2(1.0, 0.0));
            float c = wcHash(i + vec2(0.0, 1.0));
            float d = wcHash(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float wcFbm(vec2 p) {
            float v = 0.0;
            float a = 0.58;
            mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
            for (int i = 0; i < 2; i++) {
              v += a * wcNoise(p);
              p = rot * p * 2.03 + vec2(17.1, 31.7);
              a *= 0.48;
            }
            return v;
          }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // Distancia al borde de la cinta: 0 centro -> 1 borde geométrico exacto
          float edgeDist = abs(vWcUv.y * 2.0 - 1.0);
          float aa = clamp(fwidth(edgeDist) * 1.15, 0.015, 0.12);
          float edgeAA = 1.0 - smoothstep(1.0 - aa, 1.0, edgeDist);
          if (edgeAA < 0.01) discard;

          float k = clamp(uWcIntensity, 0.0, 1.0);
          vec3 baseCol = diffuseColor.rgb;

          if (k > 0.001) {
            // Coordenadas de mundo 3D: misma escala en trazos largos y cortos (sin estiramiento)
            vec2 wPos = vWcWorldPos.xy + vec2(vWcWorldPos.z * 0.71, vWcWorldPos.z * 0.53);
            vec2 cloudCoord = wPos * 2.2 + vec2(uWcSeed * 3.7, uWcSeed * 1.9);

            float fbmLow = wcFbm(cloudCoord);
            // Ruido asimétrico para romper la simetría del borde (evita aspecto de tubo/dona 3D)
            float fbmEdge = wcFbm(cloudCoord * 1.55 + vec2(vWcUv.y * 1.8, 7.3));
            float paperTooth = wcNoise(wPos * 22.0);

            // 1. Zonas graduales de intensidad:
            //    0..0.20 -> casi plano (±4% máx.), sin borde oscuro
            //    0.20..0.60 -> aguada interior suave + borde orgánico muy sutil
            //    0.60..1.00 -> acuarela más marcada pero manteniendo el matiz puro
            float washAmp = smoothstep(0.0, 1.0, k);
            float edgeAmp = smoothstep(0.20, 1.0, k);
            float grainAmp = smoothstep(0.15, 1.0, k);

            // Pigmento concentrado del MISMO matiz (enriquece saturación sin volver gris ni desaturar)
            vec3 deepPigment = baseCol * mix(vec3(1.0), clamp(baseCol * 1.08, 0.0, 1.0), 0.42) * 0.90;
            // Aguada luminosa hacia blanco papel cálido
            vec3 lightWash = mix(baseCol, vec3(1.0, 0.996, 0.985), 0.28);

            // Variación suave de luminosidad en el interior (0-20: <= ±4%, 50: suave, 100: acuarela clara)
            float centerMask = 1.0 - smoothstep(0.15, 0.85, edgeDist);
            float softBreath = (fbmLow - 0.5) * 0.08 * min(1.0, k / 0.20);
            float washLighten = centerMask * (0.35 + 0.65 * fbmLow) * smoothstep(0.15, 1.0, k) * 0.78;

            vec3 wcColor = baseCol * (1.0 + softBreath);
            wcColor = mix(wcColor, lightWash, washLighten);

            // Acumulación orgánica y discontinua justo dentro del borde (solo > 20, nunca contorno uniforme de tubo)
            float edgeBand = smoothstep(0.66, 0.95, edgeDist);
            float patchyBreakup = smoothstep(0.26, 0.82, fbmEdge);
            float poolWeight = edgeBand * patchyBreakup * edgeAmp * 0.58;
            wcColor = mix(wcColor, deepPigment, clamp(poolWeight, 0.0, 0.55));

            // Grano de papel algodón procedural sutil (casi nulo en 0-20, visible en 60-100)
            float grainMod = 1.0 + (paperTooth - 0.5) * (0.015 * washAmp + 0.095 * grainAmp);
            wcColor *= grainMod;

            // Transparencia orgánica suave en el interior (0-20 casi uniforme, 100 aguada translúcida real)
            float alphaDip = smoothstep(0.20, 1.0, k) * 0.18 * centerMask * fbmLow;
            float pigmentAlpha = clamp(1.0 - alphaDip + poolWeight * 0.12, 0.78, 1.0);

            diffuseColor.rgb = wcColor;
            diffuseColor.a *= edgeAA * pigmentAlpha;
          } else {
            // Intensidad 0: color sólido limpio y plano
            diffuseColor.a *= edgeAA;
          }`
        );
    };
  }

  /**
   * Material de Lápiz 3D estilo Feather:
   * - La curva vive en 3D real (x, y, z), respetando perspectiva y grosor en unidades del mundo.
   * - En el vertex shader la cinta gira suavemente hacia la cámara (nunca desaparece de perfil).
   * - Sin sombreado cilíndrico de tubo: color limpio de lápiz/tinta con borde antialias fino.
   */
  _makePencil3DMaterial(color, opacity) {
    const colorObj = new THREE.Color(color);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: colorObj },
        uOpacity: { value: THREE.MathUtils.clamp(opacity, 0.05, 1.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aTangent;
        attribute float aHalfWidth;
        attribute float aEdge;
        varying float vEdge;

        void main() {
          vEdge = aEdge;
          vec4 worldCenter = modelMatrix * vec4(position, 1.0);
          vec3 worldTan = (modelMatrix * vec4(aTangent, 0.0)).xyz;
          float tanLen = length(worldTan);
          worldTan = tanLen > 1e-5 ? (worldTan / tanLen) : vec3(1.0, 0.0, 0.0);

          // Escala promedio del objeto (respeta escalado del grupo con el Joystick)
          float scaleAvg = (length(modelMatrix[0].xyz) + length(modelMatrix[1].xyz) + length(modelMatrix[2].xyz)) / 3.0;

          // Vector hacia la cámara en espacio mundo
          vec3 toCam = normalize(cameraPosition - worldCenter.xyz + vec3(0.0, 0.0, 1e-6));
          vec3 side = cross(worldTan, toCam);
          float sideLen = length(side);
          if (sideLen < 0.001) {
            side = cross(worldTan, vec3(0.0, 1.0, 0.0));
            if (length(side) < 0.001) side = cross(worldTan, vec3(1.0, 0.0, 0.0));
          }
          side = normalize(side);

          vec3 displacedWorld = worldCenter.xyz + side * (aHalfWidth * scaleAvg);
          gl_Position = projectionMatrix * viewMatrix * vec4(displacedWorld, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vEdge;

        void main() {
          float dist = abs(vEdge);
          float aa = clamp(fwidth(dist) * 1.15, 0.02, 0.35);
          float edgeAlpha = 1.0 - smoothstep(1.0 - aa, 1.0, dist);
          float alpha = uOpacity * edgeAlpha;
          if (alpha < 0.005) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: opacity >= 0.95,
      side: THREE.DoubleSide,
    });
    // Exponer .color para compatibilidad directa con selección, Loft y recolor de grupos
    mat.color = colorObj;
    mat.userData.isPencil3D = true;
    return mat;
  }

  _makeMaterial(color, opacity, materialMode, isFlat, wcSeed = 0, wcIntensity = null, brushType = 'ink') {
    if (brushType === 'ink') {
      return this._makePencil3DMaterial(color, opacity);
    }
    const common = {
      color: new THREE.Color(color),
      transparent: isFlat || opacity < 0.99,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: !isFlat && opacity >= 0.95,
    };
    const mat =
      materialMode === 'shaded'
        ? new THREE.MeshLambertMaterial(common)
        : new THREE.MeshBasicMaterial(common);

    if (isFlat) {
      this._applyWatercolorShader(mat, wcSeed, wcIntensity ?? this.watercolorIntensity);
    }
    return mat;
  }

  /**
   * REGLA DE ANCHO REAL (única fuente de verdad para vista previa Y trazo final):
   * brushSize = ANCHO TOTAL en unidades del mundo. halfW = brushSize / 2. Nada más.
   * Soporta 4 formas de punta/brocha:
   * - 'pointed': extremos afinados en punta fina.
   * - 'round': brocha redonda con semicírculos geométricos suaves en ambos extremos.
   * - 'flat': brocha plana cuadrada (ancho completo de principio a fin, sin puntas).
   * - 'chisel': brocha biselada / marcador expresivo.
   */
  _computeHalfWidth(brushSize, press, t, { calligraphicLine = false, brushTip = 'pointed', totalLen = 1.0 } = {}) {
    const halfW = brushSize * 0.5;
    // Presión centrada en 1.0 cuando press === 0.5 (mouse / apoyo neutro)
    const pressFactor = 0.55 + press * 0.90;

    if (brushTip === 'flat') {
      // Brocha plana cuadrada: ancho lleno de principio a fin, sin afinado en puntas
      return halfW * pressFactor;
    }

    if (brushTip === 'round') {
      // Brocha redonda: semicírculo geométrico real en ambos extremos (cero cápsula shader)
      const capFrac = Math.min(0.24, (halfW * pressFactor) / Math.max(0.01, totalLen));
      const distT = Math.min(t, 1.0 - t);
      if (distT < capFrac && capFrac > 1e-4) {
        const u = 1.0 - distT / capFrac;
        return halfW * pressFactor * Math.sqrt(Math.max(0.0, 1.0 - u * u));
      }
      return halfW * pressFactor;
    }

    if (brushTip === 'chisel') {
      // Brocha biselada / marcador: cuerpo lleno con remate biselado suave
      const distT = Math.min(t, 1.0 - t);
      const bevel = distT < 0.08 ? 0.36 + 0.64 * (distT / 0.08) : 1.0;
      return halfW * pressFactor * bevel;
    }

    // 'pointed': extremos afinados en punta fina
    if (calligraphicLine) {
      const bell = Math.pow(Math.sin(t * Math.PI), 0.55);
      return halfW * pressFactor * (0.12 + 0.88 * bell);
    }

    if (t <= 0.0 || t >= 1.0) return 0.0;
    const endTaper =
      Math.sin(Math.min(1, t * 7) * Math.PI * 0.5) *
      Math.sin(Math.min(1, (1 - t) * 7) * Math.PI * 0.5);
    return halfW * pressFactor * Math.max(0.06, endTaper);
  }

  /**
   * Construye la geometría 3D del trazo (usada UNA SOLA VEZ para previo y conservada intacta al soltar).
   * - Remuestreo por longitud de arco proporcional al ancho del pincel (pincel ancho = puntos más espaciados).
   * - Suavizado de curva y tangentes para evitar escalones y temblores al mover lento el lápiz.
   * - Vector lateral (normal × tangente) con continuidad garantizada (nunca invierte signo).
   * - Prevención de auto-intersección en el borde interior de curvas cerradas o giros en L con pincel ancho:
   *   redondea esquinas cerradas y limita el borde interior para que los quads nunca se doblen ni se encimen.
   */
  _buildStrokeGeometry(points, normals, pressures, tilts, brushSize, brushType, capOpts = {}) {
    if (!points || points.length < 2) return null;

    // 1. Filtrar puntos demasiado juntos según el grosor del pincel (espaciado mínimo >= width * 0.28)
    const minSpacing = Math.max(0.012, brushSize * 0.28);
    const minSpacingSq = minSpacing * minSpacing;
    const decPts = [points[0].clone()];
    const decNorms = [(normals[0] || new THREE.Vector3(0, 0, 1)).clone().normalize()];
    const decPress = [pressures[0] ?? 0.5];

    for (let i = 1; i < points.length - 1; i++) {
      if (points[i].distanceToSquared(decPts[decPts.length - 1]) >= minSpacingSq) {
        decPts.push(points[i].clone());
        decNorms.push((normals[i] || decNorms[decNorms.length - 1]).clone().normalize());
        decPress.push(pressures[i] ?? 0.5);
      }
    }
    const lastIdx = points.length - 1;
    if (points[lastIdx].distanceToSquared(decPts[decPts.length - 1]) > 1e-6) {
      decPts.push(points[lastIdx].clone());
      decNorms.push((normals[lastIdx] || decNorms[decNorms.length - 1]).clone().normalize());
      decPress.push(pressures[lastIdx] ?? 0.5);
    }
    if (decPts.length < 2) return null;

    // 2. Redondeo suave de puntos de control (regla artística: un pincel ancho redondea esquinas agudas)
    // Conserva exactamente el primer y el último punto para no acortar nunca el trazo.
    const smoothPasses = brushSize >= 0.14 ? 3 : (brushSize >= 0.07 ? 2 : 1);
    let ctrlPts = decPts;
    for (let pass = 0; pass < smoothPasses && ctrlPts.length >= 3; pass++) {
      const next = [ctrlPts[0].clone()];
      for (let i = 1; i < ctrlPts.length - 1; i++) {
        next.push(
          new THREE.Vector3()
            .addScaledVector(ctrlPts[i - 1], 0.25)
            .addScaledVector(ctrlPts[i], 0.5)
            .addScaledVector(ctrlPts[i + 1], 0.25)
        );
      }
      next.push(ctrlPts[ctrlPts.length - 1].clone());
      ctrlPts = next;
    }

    // Curva Catmull-Rom centrípeta (nunca crea lazos ni picos con puntos desiguales)
    const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'centripetal', 0.5);

    // Pincel Tubo 3D redondo (radio = brushSize / 2)
    if (brushType === 'tube') {
      const tubularSegs = Math.min(96, Math.max(12, Math.round(curve.getLength() / Math.max(0.015, brushSize * 0.25))));
      const radius = Math.max(0.004, brushSize * 0.5);
      return new THREE.TubeGeometry(curve, tubularSegs, radius, 8, false);
    }

    // 3. Remuestreo uniforme por longitud de arco (espaciado proporcional al ancho del pincel)
    const { calligraphicLine = false, brushTip = 'pointed', startDir = null } = capOpts;
    const totalLen = Math.max(0.005, curve.getLength());
    const targetStep = brushTip === 'round'
      ? Math.max(0.008, brushSize * 0.12)
      : Math.max(0.010, brushSize * 0.20);
    const maxSegs = brushTip === 'round' ? 160 : 140;
    const segs = calligraphicLine
      ? 48
      : Math.min(maxSegs, Math.max(brushTip === 'round' ? 28 : 14, Math.round(totalLen / targetStep)));

    const sampled = curve.getSpacedPoints(segs);
    const count = sampled.length;
    if (count < 2) return null;

    // 4. Calcular tangentes centradas, suavizarlas y estabilizar normales del plano
    const tangents = new Array(count);
    const smoothNorms = new Array(count);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const pPrev = sampled[Math.max(0, i - 1)];
      const pNext = sampled[Math.min(count - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(pNext, pPrev);
      if (tan.lengthSq() < 1e-8) {
        tan.copy(i > 0 ? tangents[i - 1] : new THREE.Vector3(1, 0, 0));
      } else {
        tan.normalize();
      }
      tangents[i] = tan;

      const nIdx = Math.min(decNorms.length - 1, Math.round(t * (decNorms.length - 1)));
      smoothNorms[i] = decNorms[nIdx].clone();
    }

    // Fijar la tangente inicial exacta a la dirección estabilizada (origen -> primer punto confirmado)
    // para que el remate plano inicial sea una sola línea recta perpendicular sin muesca ni pliegue
    if (startDir && startDir.lengthSq() > 1e-6) {
      const lockedTan = startDir.clone().normalize();
      tangents[0].copy(lockedTan);
    }

    // Suavizado ligero de tangentes para eliminar cualquier giro brusco residual
    const smoothTangents = tangents.map((tan, i) => {
      if (i === 0 || i === count - 1) return tan.clone();
      const avg = new THREE.Vector3()
        .addScaledVector(tangents[i - 1], 0.25)
        .addScaledVector(tan, 0.5)
        .addScaledVector(tangents[i + 1], 0.25);
      return avg.lengthSq() > 1e-8 ? avg.normalize() : tan.clone();
    });

    // Lápiz 3D estilo Feather: curva 3D real que gira hacia la cámara en el vertex shader
    // (nunca desaparece de perfil y nunca se ve como un tubo cilíndrico sombreado)
    if (brushType === 'ink') {
      const positions = new Float32Array(count * 2 * 3);
      const aTangents = new Float32Array(count * 2 * 3);
      const aHalfWidths = new Float32Array(count * 2);
      const aEdges = new Float32Array(count * 2);
      const uvs = new Float32Array(count * 2 * 2);
      const indices = new Uint32Array((count - 1) * 6);

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const pIdx = Math.min(decPress.length - 1, Math.floor(t * (decPress.length - 1)));
        const press = decPress[pIdx] ?? 0.5;
        const halfW = this._computeHalfWidth(brushSize, press, t, { calligraphicLine, brushTip, totalLen });
        const pt = sampled[i];
        const tan = smoothTangents[i];
        const v = i * 2;

        // Vértice izquierdo (-halfW)
        positions[v * 3] = pt.x;
        positions[v * 3 + 1] = pt.y;
        positions[v * 3 + 2] = pt.z;
        aTangents[v * 3] = tan.x;
        aTangents[v * 3 + 1] = tan.y;
        aTangents[v * 3 + 2] = tan.z;
        aHalfWidths[v] = -halfW;
        aEdges[v] = -1.0;
        uvs[v * 2] = t;
        uvs[v * 2 + 1] = 0;

        // Vértice derecho (+halfW)
        positions[(v + 1) * 3] = pt.x;
        positions[(v + 1) * 3 + 1] = pt.y;
        positions[(v + 1) * 3 + 2] = pt.z;
        aTangents[(v + 1) * 3] = tan.x;
        aTangents[(v + 1) * 3 + 1] = tan.y;
        aTangents[(v + 1) * 3 + 2] = tan.z;
        aHalfWidths[v + 1] = halfW;
        aEdges[v + 1] = 1.0;
        uvs[(v + 1) * 2] = t;
        uvs[(v + 1) * 2 + 1] = 1;

        if (i < count - 1) {
          const a = v;
          const b = v + 1;
          const c = v + 2;
          const d = v + 3;
          const idx = i * 6;
          indices[idx] = a;
          indices[idx + 1] = c;
          indices[idx + 2] = b;
          indices[idx + 3] = b;
          indices[idx + 4] = c;
          indices[idx + 5] = d;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aTangent', new THREE.BufferAttribute(aTangents, 3));
      geo.setAttribute('aHalfWidth', new THREE.BufferAttribute(aHalfWidths, 1));
      geo.setAttribute('aEdge', new THREE.BufferAttribute(aEdges, 1));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeBoundingBox();
      if (geo.boundingBox) geo.boundingBox.expandByScalar(Math.max(0.05, brushSize));
      geo.computeBoundingSphere();
      if (geo.boundingSphere) geo.boundingSphere.radius += Math.max(0.05, brushSize);
      return geo;
    }

    // 5. Vector lateral (plano normal × tangente) con continuidad de signo garantizada (nunca flip)
    const sides = new Array(count);
    for (let i = 0; i < count; i++) {
      const s = new THREE.Vector3().crossVectors(smoothNorms[i], smoothTangents[i]);
      if (s.lengthSq() < 1e-6) {
        s.set(-smoothTangents[i].z, 0, smoothTangents[i].x);
      }
      s.normalize();
      if (i > 0 && s.dot(sides[i - 1]) < 0) {
        s.negate();
      }
      sides[i] = s;
    }

    // 6. Calcular bordes izquierdo y derecho con límite de radio de curvatura + guarda anti-pliegue
    const leftPts = new Array(count);
    const rightPts = new Array(count);
    const crossTmp = new THREE.Vector3();
    const segDir = new THREE.Vector3();
    const deltaEdge = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const pIdx = Math.min(decPress.length - 1, Math.floor(t * (decPress.length - 1)));
      const press = decPress[pIdx] ?? 0.5;
      const baseHalfW = this._computeHalfWidth(brushSize, press, t, { calligraphicLine, brushTip, totalLen });

      let leftW = baseHalfW;
      let rightW = baseHalfW;

      // Medir curvatura local para evitar que el borde interior se pliegue sobre sí mismo
      if (i > 0 && i < count - 1 && baseHalfW > 0.001) {
        const tIn = smoothTangents[i - 1];
        const tOut = smoothTangents[i + 1];
        const cosA = THREE.MathUtils.clamp(tIn.dot(tOut), -1, 1);
        const turnRad = Math.acos(cosA);
        if (turnRad > 0.05) {
          const ds = 0.5 * (sampled[i].distanceTo(sampled[i - 1]) + sampled[i + 1].distanceTo(sampled[i]));
          const radius = ds / Math.max(0.05, turnRad * 0.5);
          // Determinar qué lado es el interior del giro
          crossTmp.crossVectors(tIn, tOut);
          const turnSign = crossTmp.dot(smoothNorms[i]);
          const maxInnerW = Math.max(baseHalfW * 0.15, radius * 0.82);
          if (turnSign > 0) {
            // Giro hacia +side -> lado derecho (+side) es el interior
            rightW = Math.min(rightW, maxInnerW);
          } else {
            // Giro hacia -side -> lado izquierdo (-side) es el interior
            leftW = Math.min(leftW, maxInnerW);
          }
        }
      }

      const lPt = sampled[i].clone().addScaledVector(sides[i], -leftW);
      const rPt = sampled[i].clone().addScaledVector(sides[i], rightW);

      // Guarda estricta anti-retroceso: ningún borde puede cruzar detrás del segmento anterior
      // (elimina por completo triángulos encimados y pliegues oscuros en acuarela transparente)
      if (i > 0) {
        segDir.subVectors(sampled[i], sampled[i - 1]);
        const segLen = segDir.length();
        if (segLen > 1e-6) {
          segDir.divideScalar(segLen);

          deltaEdge.subVectors(lPt, leftPts[i - 1]);
          const projL = deltaEdge.dot(segDir);
          if (projL < 0.0005) {
            lPt.addScaledVector(segDir, 0.0005 - projL);
          }

          deltaEdge.subVectors(rPt, rightPts[i - 1]);
          const projR = deltaEdge.dot(segDir);
          if (projR < 0.0005) {
            rPt.addScaledVector(segDir, 0.0005 - projR);
          }
        }
      }

      leftPts[i] = lPt;
      rightPts[i] = rPt;
    }

    // 7. Empaquetar malla continua de cinta plana
    const positions = new Float32Array(count * 2 * 3);
    const uvs = new Float32Array(count * 2 * 2);
    const indices = new Uint32Array((count - 1) * 6);

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const v = i * 2;
      const l = leftPts[i];
      const r = rightPts[i];

      positions[v * 3] = l.x;
      positions[v * 3 + 1] = l.y;
      positions[v * 3 + 2] = l.z;
      uvs[v * 2] = t;
      uvs[v * 2 + 1] = 0;

      positions[(v + 1) * 3] = r.x;
      positions[(v + 1) * 3 + 1] = r.y;
      positions[(v + 1) * 3 + 2] = r.z;
      uvs[(v + 1) * 2] = t;
      uvs[(v + 1) * 2 + 1] = 1;

      if (i < count - 1) {
        const a = v;
        const b = v + 1;
        const c = v + 2;
        const d = v + 3;
        const idx = i * 6;
        indices[idx] = a;
        indices[idx + 1] = c;
        indices[idx + 2] = b;
        indices[idx + 3] = b;
        indices[idx + 4] = c;
        indices[idx + 5] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  _buildStrokeMesh(points, normals, pressures, tilts, color, baseWidth, opacity, brushType, materialMode, capOpts = {}) {
    const isFlat = brushType === 'flat';
    const wcSeed = capOpts.wcSeed ?? (Math.random() * 100);
    const wcIntensity = capOpts.wcIntensity ?? this.watercolorIntensity;
    if (isFlat && capOpts.wcSeed === undefined) capOpts.wcSeed = wcSeed;
    if (isFlat && capOpts.wcIntensity === undefined) capOpts.wcIntensity = wcIntensity;

    const geo = this._buildStrokeGeometry(points, normals, pressures, tilts, baseWidth, brushType, capOpts);
    const mat = this._makeMaterial(color, opacity, materialMode, isFlat, wcSeed, wcIntensity, brushType);
    return new THREE.Mesh(geo, mat);
  }

  _createStrokeEntry(cfg) {
    const {
      points, normals, pressures, tilts, groupId, layerId = this._activeLayerId, color,
      baseWidth, opacity, brushType, materialMode, mirrorX, capOpts = {},
    } = cfg;

    const mesh = this._buildStrokeMesh(points, normals, pressures, tilts, color, baseWidth, opacity, brushType, materialMode, capOpts);
    this.group.add(mesh);

    let mirrorMesh = null;
    if (mirrorX) {
      const mPts = points.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
      const mNorms = normals.map((n) => new THREE.Vector3(-n.x, n.y, n.z));
      mirrorMesh = this._buildStrokeMesh(mPts, mNorms, pressures, tilts, color, baseWidth, opacity, brushType, materialMode, capOpts);
      this.group.add(mirrorMesh);
    }

    return {
      id: this._nextId++,
      groupId,
      layerId,
      mesh,
      mirrorMesh,
      points,
      normals,
      pressures,
      tilts,
      color,
      baseWidth,
      opacity,
      brushType,
      materialMode,
      mirrorX,
      capOpts,
      _appliedDepthOffset: new THREE.Vector3(),
      _appliedMirrorDepthOffset: new THREE.Vector3(),
    };
  }

  _getGuideIsolationDistance(raycaster) {
    const guideMesh = this.guideManager?.activeGuide?.surfaceMesh;
    if (!guideMesh) return Infinity;
    this.guideManager.activeGuide.root.updateMatrixWorld(true);
    const hits = raycaster.intersectObject(guideMesh, false);
    return hits.length > 0 ? hits[0].distance : Infinity;
  }

  isGroupLocked(groupId) {
    return Boolean(this.groupMeta.get(groupId)?.locked);
  }

  getGroupName(groupId, fallbackIdx = null) {
    const custom = this.groupMeta.get(groupId)?.name;
    if (custom) return custom;
    return fallbackIdx != null ? `Grupo ${fallbackIdx}` : `Grupo ${groupId}`;
  }

  renameGroup(groupId, name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    const prev = this.groupMeta.get(groupId) || { name: '', locked: false };
    this.groupMeta.set(groupId, { ...prev, name: clean });
  }

  toggleGroupLock(groupId) {
    const prev = this.groupMeta.get(groupId) || { name: '', locked: false };
    const nextLocked = !prev.locked;
    this.groupMeta.set(groupId, { ...prev, locked: nextLocked });
    return nextLocked;
  }

  getGroupAnimation(groupId) {
    return this.groupMeta.get(groupId)?.anim || { type: 'none', angleDeg: 16, speed: 1.5 };
  }

  setGroupAnimation(groupId, anim) {
    const prev = this.groupMeta.get(groupId) || { name: '', locked: false };
    const cleanAnim = anim && anim.type && anim.type !== 'none'
      ? { type: anim.type, angleDeg: Number(anim.angleDeg) || 16, speed: Number(anim.speed) || 1.5 }
      : { type: 'none', angleDeg: 16, speed: 1.5 };
    this.groupMeta.set(groupId, { ...prev, anim: cleanAnim });

    // Guardar en userData.featherAnim para que GLTFExporter lo conserve en studio.html
    for (const s of this.strokes) {
      if (s.groupId !== groupId) continue;
      for (const obj of [s.mesh, s.mirrorMesh]) {
        if (!obj) continue;
        if (cleanAnim.type === 'none') delete obj.userData.featherAnim;
        else obj.userData.featherAnim = { ...cleanAnim };
      }
    }
    this.resetAnimationPose();
  }

  resetAnimationPose() {
    for (const s of this.strokes) {
      for (const obj of [s.mesh, s.mirrorMesh]) {
        if (!obj) continue;
        if (obj.userData._baseRot) {
          obj.rotation.copy(obj.userData._baseRot);
          delete obj.userData._baseRot;
        }
      }
    }
  }

  updateAnimations(elapsed) {
    for (const s of this.strokes) {
      const anim = this.groupMeta.get(s.groupId)?.anim;
      if (!anim || anim.type === 'none') continue;
      const rad = THREE.MathUtils.degToRad(anim.angleDeg || 16);
      const spd = anim.speed || 1.5;

      for (const obj of [s.mesh, s.mirrorMesh]) {
        if (!obj) continue;
        if (!obj.userData._baseRot) {
          obj.userData._baseRot = obj.rotation.clone();
        }
        const base = obj.userData._baseRot;
        if (anim.type === 'hinge') {
          // Vaivén de bisagra (letreros colgantes, puertas, alas, banderas)
          obj.rotation.set(base.x, base.y + Math.sin(elapsed * spd) * rad, base.z);
        } else if (anim.type === 'wind') {
          // Vaivén orgánico de viento (árboles, cortinas, plantas, pelo)
          obj.rotation.set(
            base.x + Math.sin(elapsed * spd * 1.1) * (rad * 0.35),
            base.y,
            base.z + Math.sin(elapsed * spd * 0.85 + 0.7) * (rad * 0.55)
          );
        }
      }
    }
  }

  pickStrokeAtScreen(x, y, viewW, viewH, camera, { fallbackRadiusPx = 28, respectIsolation = true, ignoreLocked = false } = {}) {
    if (this.strokes.length === 0) return null;
    const ndc = new THREE.Vector2((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    // Aislamiento por Guía 3D (fiel a Feather): los trazos detrás de la Guía 3D quedan protegidos
    const maxDist = respectIsolation ? this._getGuideIsolationDistance(raycaster) + 0.05 : Infinity;

    const targets = [];
    for (const s of this.strokes) {
      if (!s.mesh.visible) continue;
      if (ignoreLocked && this.isGroupLocked(s.groupId)) continue;
      targets.push(s.mesh);
    }
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length > 0 && hits[0].distance <= maxDist) {
      return this.strokes.find((s) => s.mesh === hits[0].object) || null;
    }

    // Fallback en espacio de pantalla (28px) respetando aislamiento y bloqueo
    let bestStroke = null;
    let bestDist = fallbackRadiusPx;
    for (const s of this.strokes) {
      if (!s.mesh.visible || s.points.length < 2) continue;
      if (ignoreLocked && this.isGroupLocked(s.groupId)) continue;
      s.mesh.updateMatrixWorld();
      const mat = s.mesh.matrixWorld;
      const step = Math.max(1, Math.floor(s.points.length / 12));
      for (let i = 0; i < s.points.length; i += step) {
        this._worldVec.copy(s.points[i]).applyMatrix4(mat);
        if (respectIsolation && Number.isFinite(maxDist)) {
          if (camera.position.distanceTo(this._worldVec) > maxDist) continue;
        }
        this._projVec.copy(this._worldVec).project(camera);
        if (this._projVec.z < -1 || this._projVec.z > 1) continue;
        const sx = (this._projVec.x * 0.5 + 0.5) * viewW;
        const sy = (-this._projVec.y * 0.5 + 0.5) * viewH;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestDist) {
          bestDist = d;
          bestStroke = s;
        }
      }
    }
    return bestStroke;
  }

  setSelectedGroupHighlight(groupId) {
    for (const s of this.strokes) {
      const isSel = groupId !== null && s.groupId === groupId;
      for (const obj of [s.mesh, s.mirrorMesh]) {
        if (!obj?.material) continue;
        if (obj.material.emissive) {
          obj.material.emissive.setHex(isSel ? 0x2a7a8c : 0x000000);
          obj.material.emissiveIntensity = isSel ? 0.65 : 0;
        } else if (obj.material.color) {
          obj.material.color.set(isSel ? '#38b2c4' : s.color);
        }
      }
    }
  }

  /**
   * Cuentagotas (Eyedropper): devuelve el color hex del trazo tocado en pantalla.
   */
  sampleColorAtScreen(x, y, viewW, viewH, camera) {
    const hit = this.pickStrokeAtScreen(x, y, viewW, viewH, camera, { respectIsolation: false });
    return hit ? hit.color : null;
  }

  transformGroup(groupId, { dx = 0, dy = 0, dz = 0, rotX = 0, rotY = 0, rotZ = 0, scaleFactor = 1, scaleX = 1, scaleY = 1, scaleZ = 1 } = {}) {
    if (this.isGroupLocked(groupId)) return;
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return;

    const box = new THREE.Box3();
    for (const m of members) {
      if (m.mesh.visible) box.expandByObject(m.mesh);
    }
    const center = new THREE.Vector3();
    if (!box.isEmpty()) box.getCenter(center);

    const axisX = new THREE.Vector3(1, 0, 0);
    const axisY = new THREE.Vector3(0, 1, 0);
    const axisZ = new THREE.Vector3(0, 0, 1);

    const sx = scaleFactor * scaleX;
    const sy = scaleFactor * scaleY;
    const sz = scaleFactor * scaleZ;
    const hasScale = sx !== 1 || sy !== 1 || sz !== 1;

    // Si este grupo tiene su Guía 3D vinculada, mover/rotar/escalar la guía pegada al mismo centro
    const linkedGuide = this.guideManager?.getGuideForGroup(groupId);
    if (linkedGuide) {
      this.guideManager.transformGuideAroundPivot(linkedGuide, center, {
        dx, dy, dz, rotX, rotY, rotZ, scaleFactor, scaleX, scaleY, scaleZ,
      });
    }

    for (const m of members) {
      for (const obj of [m.mesh, m.mirrorMesh]) {
        if (!obj) continue;
        if (rotX !== 0) {
          obj.position.sub(center);
          obj.position.applyAxisAngle(axisX, rotX);
          obj.position.add(center);
          obj.rotation.x += rotX;
        }
        if (rotY !== 0) {
          obj.position.sub(center);
          obj.position.applyAxisAngle(axisY, rotY);
          obj.position.add(center);
          obj.rotation.y += rotY;
        }
        if (rotZ !== 0) {
          obj.position.sub(center);
          obj.position.applyAxisAngle(axisZ, rotZ);
          obj.position.add(center);
          obj.rotation.z += rotZ;
        }
        if (hasScale) {
          const nextX = THREE.MathUtils.clamp((obj.scale.x || 1) * sx, 0.08, 12.0);
          const nextY = THREE.MathUtils.clamp((obj.scale.y || 1) * sy, 0.08, 12.0);
          const nextZ = THREE.MathUtils.clamp((obj.scale.z || 1) * sz, 0.08, 12.0);
          const rx = nextX / (obj.scale.x || 1);
          const ry = nextY / (obj.scale.y || 1);
          const rz = nextZ / (obj.scale.z || 1);
          obj.position.x = center.x + (obj.position.x - center.x) * rx;
          obj.position.y = center.y + (obj.position.y - center.y) * ry;
          obj.position.z = center.z + (obj.position.z - center.z) * rz;
          obj.scale.set(nextX, nextY, nextZ);
        }
        obj.position.x += dx;
        obj.position.y += dy;
        obj.position.z += dz;
      }
    }
  }

  recolorGroup(groupId, hexColor) {
    if (this.isGroupLocked(groupId)) return false;
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return false;
    for (const m of members) {
      m.color = hexColor;
      if (m.mesh?.material?.color) m.mesh.material.color.set(hexColor);
      if (m.mirrorMesh?.material?.color) m.mirrorMesh.material.color.set(hexColor);
    }
    this._onChange(this.strokes.length);
    return true;
  }

  setGroupMaterial(groupId, materialMode) {
    if (this.isGroupLocked(groupId)) return false;
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return false;
    for (const m of members) {
      m.materialMode = materialMode;
      const isFlat = m.brushType === 'flat';
      const nextMat = this._makeMaterial(m.color, m.opacity, materialMode, isFlat, m.capOpts?.wcSeed ?? 0, m.capOpts?.wcIntensity ?? null, m.brushType);
      if (m.mesh) {
        m.mesh.material?.dispose?.();
        m.mesh.material = nextMat;
      }
      if (m.mirrorMesh) {
        m.mirrorMesh.material?.dispose?.();
        m.mirrorMesh.material = nextMat.clone();
      }
    }
    return true;
  }

  getGroupsSummary() {
    const map = new Map();
    for (const s of this.strokes) {
      let g = map.get(s.groupId);
      if (!g) {
        const meta = this.groupMeta.get(s.groupId);
        g = {
          groupId: s.groupId,
          name: meta?.name || '',
          locked: Boolean(meta?.locked),
          count: 0,
          color: s.color,
          visible: s.mesh.visible,
        };
        map.set(s.groupId, g);
      }
      g.count++;
      if (s.mesh.visible) g.visible = true;
    }
    return Array.from(map.values()).sort((a, b) => a.groupId - b.groupId);
  }

  toggleGroupVisibility(groupId) {
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return true;
    const nextVis = !members.some((m) => !m._groupHidden);
    for (const m of members) {
      m._groupHidden = !nextVis;
    }
    this.syncLayerDepths();
    return nextVis;
  }

  duplicateGroup(groupId) {
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return null;
    const newGroupId = this.startNewGroup();
    const origName = this.groupMeta.get(groupId)?.name;
    if (origName) this.renameGroup(newGroupId, `${origName} copia`);
    const created = [];

    for (const m of members) {
      // Condición 3: mantener la copia en la MISMA capa que el original, justo encima de él
      const clone = this._createStrokeEntry({
        points: m.points.map((p) => p.clone()),
        normals: (m.normals || []).map((n) => n.clone()),
        pressures: [...(m.pressures || [])],
        tilts: [...(m.tilts || [])],
        groupId: newGroupId,
        layerId: m.layerId,
        color: m.color,
        baseWidth: m.baseWidth,
        opacity: m.opacity,
        brushType: m.brushType,
        materialMode: m.materialMode,
        mirrorX: m.mirrorX,
        capOpts: { ...(m.capOpts || {}) },
      });
      // Copiar posición base (restando micro-offset de profundidad para evitar acumularlo)
      clone.mesh.position.copy(m.mesh.position);
      if (m._appliedDepthOffset) clone.mesh.position.sub(m._appliedDepthOffset);
      clone.mesh.position.x += 0.35;
      clone.mesh.rotation.copy(m.mesh.rotation);
      clone.mesh.scale.copy(m.mesh.scale);
      if (clone.mirrorMesh && m.mirrorMesh) {
        clone.mirrorMesh.position.copy(m.mirrorMesh.position);
        if (m._appliedMirrorDepthOffset) clone.mirrorMesh.position.sub(m._appliedMirrorDepthOffset);
        clone.mirrorMesh.position.x -= 0.35;
        clone.mirrorMesh.rotation.copy(m.mirrorMesh.rotation);
        clone.mirrorMesh.scale.copy(m.mirrorMesh.scale);
      }
      // Insertar justo después del original en this.strokes para quedar encima en la misma capa
      const origIdx = this.strokes.indexOf(m);
      if (origIdx >= 0) this.strokes.splice(origIdx + 1, 0, clone);
      else this.strokes.push(clone);
      created.push(clone);
    }

    this.guideManager?.cloneGuideForGroup(groupId, newGroupId, 0.35);
    this.syncLayerDepths();
    this.undoStack.push({ type: 'add_batch', entries: created });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    this._onLayersChange(this.layers, this._activeLayerId);
    return newGroupId;
  }

  deleteGroup(groupId) {
    if (this.isGroupLocked(groupId)) return false;
    const removed = [];
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (s.groupId === groupId) {
        this.strokes.splice(i, 1);
        this.group.remove(s.mesh);
        if (s.mirrorMesh) this.group.remove(s.mirrorMesh);
        removed.push(s);
      }
    }
    if (removed.length === 0) return false;
    this.undoStack.push({ type: 'remove_batch', entries: removed });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    return true;
  }

  // =========================================================================
  // LIQUIFY (MOLDEAR CURVAS 3D COMO ELÁSTICO, CON UNDO/REDO)
  // =========================================================================
  _rebuildEntryGeometry(entry) {
    const newMesh = this._buildStrokeMesh(
      entry.points, entry.normals, entry.pressures, entry.tilts,
      entry.color, entry.baseWidth, entry.opacity, entry.brushType, entry.materialMode, entry.capOpts
    );
    entry.mesh.geometry?.dispose?.();
    entry.mesh.geometry = newMesh.geometry;
    newMesh.material?.dispose?.();

    if (entry.mirrorMesh) {
      const mPts = entry.points.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
      const mNorms = (entry.normals || []).map((n) => new THREE.Vector3(-n.x, n.y, n.z));
      const newMir = this._buildStrokeMesh(
        mPts, mNorms, entry.pressures, entry.tilts,
        entry.color, entry.baseWidth, entry.opacity, entry.brushType, entry.materialMode, entry.capOpts
      );
      entry.mirrorMesh.geometry?.dispose?.();
      entry.mirrorMesh.geometry = newMir.geometry;
      newMir.material?.dispose?.();
    }
  }

  beginLiquify() {
    this._liquifySnapshots = new Map();
  }

  applyLiquifyDrag(x, y, dx, dy, viewW, viewH, camera, pivot, radiusPx = 58) {
    if (this.strokes.length === 0 || (Math.abs(dx) < 0.2 && Math.abs(dy) < 0.2)) return false;
    const distCam = camera.position.distanceTo(pivot);
    const scale = distCam * 0.0014;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * scale);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(-dy * scale);
    const worldDelta = right.add(up);
    const invMat = new THREE.Matrix4();
    const localDelta = new THREE.Vector3();

    let movedAny = false;
    for (const s of this.strokes) {
      if (!s.mesh.visible || this.isGroupLocked(s.groupId) || s.points.length < 2) continue;
      s.mesh.updateMatrixWorld();
      const mat = s.mesh.matrixWorld;
      invMat.copy(mat).invert();

      let touchedStroke = false;
      for (let i = 0; i < s.points.length; i++) {
        this._worldVec.copy(s.points[i]).applyMatrix4(mat);
        this._projVec.copy(this._worldVec).project(camera);
        if (this._projVec.z < -1 || this._projVec.z > 1) continue;
        const sx = (this._projVec.x * 0.5 + 0.5) * viewW;
        const sy = (-this._projVec.y * 0.5 + 0.5) * viewH;
        const d = Math.hypot(sx - x, sy - y);
        if (d < radiusPx) {
          if (!this._liquifySnapshots.has(s)) {
            this._liquifySnapshots.set(s, s.points.map((p) => p.clone()));
          }
          const falloff = Math.pow(1 - d / radiusPx, 1.6);
          localDelta.copy(worldDelta).multiplyScalar(falloff).transformDirection(invMat).multiplyScalar(worldDelta.length() * falloff / Math.max(1e-5, localDelta.length() || 1));
          // Aplicar desplazamiento en espacio mundo directamente re-proyectado al espacio local del mesh
          this._worldVec.addScaledVector(worldDelta, falloff);
          s.points[i].copy(this._worldVec.applyMatrix4(invMat));
          touchedStroke = true;
        }
      }
      if (touchedStroke) {
        this._rebuildEntryGeometry(s);
        movedAny = true;
      }
    }
    return movedAny;
  }

  endLiquify() {
    if (!this._liquifySnapshots || this._liquifySnapshots.size === 0) {
      this._liquifySnapshots = null;
      return false;
    }
    const items = [];
    for (const [entry, beforePts] of this._liquifySnapshots.entries()) {
      items.push({
        entry,
        before: beforePts,
        after: entry.points.map((p) => p.clone()),
      });
    }
    this._liquifySnapshots = null;
    this.undoStack.push({ type: 'liquify', items });
    this.redoStack.length = 0;
    return true;
  }

  // =========================================================================
  // AFINAR BOCETO (IA GEMINI + FALLBACK GEOMÉTRICO LOCAL CON UNDO/REDO)
  // =========================================================================
  getCompactStrokesForAI(maxStrokes = 40) {
    const out = [];
    const list = this.strokes.filter((s) => s.mesh.visible && !this.isGroupLocked(s.groupId)).slice(-maxStrokes);
    for (const s of list) {
      s.mesh.updateMatrixWorld();
      const mat = s.mesh.matrixWorld;
      const pts = [];
      const n = s.points.length;
      const sampleCount = Math.min(8, n);
      for (let i = 0; i < sampleCount; i++) {
        const idx = sampleCount === 1 ? 0 : Math.round((i / (sampleCount - 1)) * (n - 1));
        const wp = s.points[idx].clone().applyMatrix4(mat);
        pts.push([Number(wp.x.toFixed(3)), Number(wp.y.toFixed(3)), Number(wp.z.toFixed(3))]);
      }
      out.push({ id: s.id, groupId: s.groupId, color: s.color, brush: s.brushType, points: pts });
    }
    return out;
  }

  applyRefinedStrokes(refinedList) {
    if (!Array.isArray(refinedList) || refinedList.length === 0) return 0;
    const undoItems = [];
    const invMat = new THREE.Matrix4();

    for (const item of refinedList) {
      const entry = this.strokes.find((s) => s.id === item.id);
      if (!entry || !Array.isArray(item.points) || item.points.length < 2) continue;
      if (this.isGroupLocked(entry.groupId)) continue;

      entry.mesh.updateMatrixWorld();
      invMat.copy(entry.mesh.matrixWorld).invert();

      const before = entry.points.map((p) => p.clone());
      const nextPts = item.points.map((a) =>
        new THREE.Vector3(Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0).applyMatrix4(invMat)
      );

      // Mantener normales/presiones/inclinaciones ajustadas a la nueva cantidad de puntos
      const baseNormal = entry.normals?.[0]?.clone() || new THREE.Vector3(0, 0, 1);
      entry.points = nextPts;
      entry.normals = nextPts.map(() => baseNormal.clone());
      entry.pressures = nextPts.map(() => 0.55);
      entry.tilts = nextPts.map(() => 0);

      this._rebuildEntryGeometry(entry);
      undoItems.push({
        entry,
        before,
        after: entry.points.map((p) => p.clone()),
      });
    }

    if (undoItems.length > 0) {
      this.undoStack.push({ type: 'liquify', items: undoItems });
      this.redoStack.length = 0;
    }
    return undoItems.length;
  }

  /**
   * Fallback geométrico instantáneo (offline): suelda extremos cercanos en 3D y endereza líneas casi rectas.
   */
  refineLocalCorners(weldRadius = 0.24) {
    const editable = this.strokes.filter((s) => s.mesh.visible && !this.isGroupLocked(s.groupId) && s.points.length >= 2);
    if (editable.length === 0) return 0;

    // Recolectar extremos en mundo y promediar clusters cercanos (< weldRadius)
    const endpoints = [];
    for (const s of editable) {
      s.mesh.updateMatrixWorld();
      const mat = s.mesh.matrixWorld;
      const p0 = s.points[0].clone().applyMatrix4(mat);
      const p1 = s.points[s.points.length - 1].clone().applyMatrix4(mat);
      endpoints.push({ stroke: s, isEnd: false, pt: p0, welded: p0.clone() });
      endpoints.push({ stroke: s, isEnd: true, pt: p1, welded: p1.clone() });
    }

    for (let i = 0; i < endpoints.length; i++) {
      const cluster = [endpoints[i]];
      for (let j = 0; j < endpoints.length; j++) {
        if (i !== j && endpoints[i].pt.distanceTo(endpoints[j].pt) <= weldRadius) {
          cluster.push(endpoints[j]);
        }
      }
      if (cluster.length > 1) {
        const avg = new THREE.Vector3();
        for (const c of cluster) avg.add(c.pt);
        avg.divideScalar(cluster.length);
        endpoints[i].welded.copy(avg);
      }
    }

    const undoItems = [];
    const invMat = new THREE.Matrix4();

    for (const s of editable) {
      s.mesh.updateMatrixWorld();
      invMat.copy(s.mesh.matrixWorld).invert();
      const ep0 = endpoints.find((e) => e.stroke === s && !e.isEnd);
      const ep1 = endpoints.find((e) => e.stroke === s && e.isEnd);
      const before = s.points.map((p) => p.clone());

      const newStart = ep0.welded.clone().applyMatrix4(invMat);
      const newEnd = ep1.welded.clone().applyMatrix4(invMat);
      const dStart = newStart.clone().sub(s.points[0]);
      const dEnd = newEnd.clone().sub(s.points[s.points.length - 1]);

      const n = s.points.length;
      for (let i = 0; i < n; i++) {
        const f = i / Math.max(1, n - 1);
        s.points[i].addScaledVector(dStart, 1 - f).addScaledVector(dEnd, f);
      }

      // Si el trazo es casi una línea recta (> 0.94 de linealidad), limpiarlo a recta perfecta
      let pathLen = 0;
      for (let i = 1; i < n; i++) pathLen += s.points[i].distanceTo(s.points[i - 1]);
      const directLen = s.points[0].distanceTo(s.points[n - 1]);
      if (pathLen > 0.1 && directLen / pathLen > 0.94) {
        const p0 = s.points[0].clone();
        const p1 = s.points[n - 1].clone();
        for (let i = 1; i < n - 1; i++) {
          s.points[i].lerpVectors(p0, p1, i / (n - 1));
        }
      }

      this._rebuildEntryGeometry(s);
      undoItems.push({ entry: s, before, after: s.points.map((p) => p.clone()) });
    }

    if (undoItems.length > 0) {
      this.undoStack.push({ type: 'liquify', items: undoItems });
      this.redoStack.length = 0;
    }
    return undoItems.length;
  }

  // =========================================================================
  // GUARDAR Y CARGAR PROYECTO EDITABLE (.feather.json)
  // =========================================================================
  serializeProject() {
    return {
      version: 1,
      app: 'FeatherWeb',
      activeGroupId: this._activeGroupId,
      groupMeta: Array.from(this.groupMeta.entries()),
      strokes: this.strokes.map((s) => ({
        groupId: s.groupId,
        color: s.color,
        baseWidth: s.baseWidth,
        opacity: s.opacity,
        brushType: s.brushType,
        materialMode: s.materialMode,
        mirrorX: s.mirrorX,
        capOpts: s.capOpts || {},
        visible: s.mesh.visible,
        position: [s.mesh.position.x, s.mesh.position.y, s.mesh.position.z],
        rotation: [s.mesh.rotation.x, s.mesh.rotation.y, s.mesh.rotation.z],
        scale: [s.mesh.scale.x, s.mesh.scale.y, s.mesh.scale.z],
        points: s.points.map((p) => [p.x, p.y, p.z]),
        normals: (s.normals || []).map((n) => [n.x, n.y, n.z]),
        pressures: s.pressures || [],
        tilts: s.tilts || [],
      })),
    };
  }

  loadProject(data) {
    if (!data || !Array.isArray(data.strokes)) return false;
    this.clearAll();
    this.groupMeta = new Map(Array.isArray(data.groupMeta) ? data.groupMeta : []);
    this._activeGroupId = Number(data.activeGroupId) || 1;

    for (const raw of data.strokes) {
      if (!Array.isArray(raw.points) || raw.points.length < 2) continue;
      const points = raw.points.map((a) => new THREE.Vector3(a[0], a[1], a[2]));
      const normals = Array.isArray(raw.normals) && raw.normals.length === points.length
        ? raw.normals.map((a) => new THREE.Vector3(a[0], a[1], a[2]))
        : points.map(() => new THREE.Vector3(0, 0, 1));
      const entry = this._createStrokeEntry({
        points,
        normals,
        pressures: raw.pressures || points.map(() => 0.5),
        tilts: raw.tilts || points.map(() => 0),
        groupId: raw.groupId || 1,
        color: raw.color || '#2b241d',
        baseWidth: raw.baseWidth || 0.032,
        opacity: raw.opacity ?? 1,
        brushType: raw.brushType || 'ink',
        materialMode: raw.materialMode || 'shaded',
        mirrorX: Boolean(raw.mirrorX),
        capOpts: raw.capOpts || {},
      });
      if (Array.isArray(raw.position)) entry.mesh.position.set(...raw.position);
      if (Array.isArray(raw.rotation)) entry.mesh.rotation.set(...raw.rotation);
      if (Array.isArray(raw.scale)) entry.mesh.scale.set(...raw.scale);
      if (raw.visible === false) {
        entry.mesh.visible = false;
        if (entry.mirrorMesh) entry.mirrorMesh.visible = false;
      }
      this.strokes.push(entry);
    }
    this._onChange(this.strokes.length);
    return true;
  }

  /**
   * Borrador parcial (Erase de Feather): elimina puntos de la curva dentro del radio
   * y divide el trazo en segmentos sobrevivientes (respeta aislamiento por Guía 3D y bloqueos).
   */
  erasePartialAtScreen(x, y, viewW, viewH, camera, radiusPx = 22) {
    const target = this.pickStrokeAtScreen(x, y, viewW, viewH, camera, { respectIsolation: true, ignoreLocked: true });
    if (!target) return false;

    target.mesh.updateMatrixWorld();
    const mat = target.mesh.matrixWorld;
    const keepMask = new Array(target.points.length).fill(true);
    let erasedAny = false;

    for (let i = 0; i < target.points.length; i++) {
      this._worldVec.copy(target.points[i]).applyMatrix4(mat);
      this._projVec.copy(this._worldVec).project(camera);
      const sx = (this._projVec.x * 0.5 + 0.5) * viewW;
      const sy = (-this._projVec.y * 0.5 + 0.5) * viewH;
      if (Math.hypot(sx - x, sy - y) <= radiusPx) {
        keepMask[i] = false;
        erasedAny = true;
      }
    }

    if (!erasedAny) {
      // Si el rayo tocó el trazo ancho pero ningún vértice cayó en el radio, borrar completo
      return this.vacuumAtScreen(x, y, viewW, viewH, camera);
    }

    // Extraer sub-segmentos contiguos de al menos 2 puntos
    const segments = [];
    let cur = [];
    for (let i = 0; i < keepMask.length; i++) {
      if (keepMask[i]) {
        cur.push(i);
      } else if (cur.length >= 2) {
        segments.push(cur);
        cur = [];
      } else {
        cur = [];
      }
    }
    if (cur.length >= 2) segments.push(cur);

    // Remover el trazo original
    const idx = this.strokes.indexOf(target);
    if (idx >= 0) this.strokes.splice(idx, 1);
    this.group.remove(target.mesh);
    if (target.mirrorMesh) this.group.remove(target.mirrorMesh);

    const created = [];
    for (const seg of segments) {
      const subEntry = this._createStrokeEntry({
        points: seg.map((k) => target.points[k].clone()),
        normals: seg.map((k) => (target.normals?.[k] || new THREE.Vector3(0, 0, 1)).clone()),
        pressures: seg.map((k) => target.pressures?.[k] ?? 0.5),
        tilts: seg.map((k) => target.tilts?.[k] ?? 0),
        groupId: target.groupId,
        color: target.color,
        baseWidth: target.baseWidth,
        opacity: target.opacity,
        brushType: target.brushType,
        materialMode: target.materialMode,
        mirrorX: target.mirrorX,
        capOpts: target.capOpts,
      });
      subEntry.mesh.position.copy(target.mesh.position);
      subEntry.mesh.rotation.copy(target.mesh.rotation);
      subEntry.mesh.scale.copy(target.mesh.scale);
      this.strokes.push(subEntry);
      created.push(subEntry);
    }

    this.undoStack.push({ type: 'split', removed: target, created });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    return true;
  }

  /**
   * Aspiradora (Vacuum de Feather): borra trazos completos al tocarlos (respeta aislamiento y bloqueos).
   */
  vacuumAtScreen(x, y, viewW, viewH, camera) {
    const target = this.pickStrokeAtScreen(x, y, viewW, viewH, camera, {
      fallbackRadiusPx: 18,
      respectIsolation: true,
      ignoreLocked: true,
    });
    if (!target) return false;
    const idx = this.strokes.indexOf(target);
    if (idx < 0) return false;

    const [removed] = this.strokes.splice(idx, 1);
    this.group.remove(removed.mesh);
    if (removed.mirrorMesh) this.group.remove(removed.mirrorMesh);
    this.undoStack.push({ type: 'remove', entry: removed });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    return true;
  }

  undo() {
    const action = this.undoStack.pop();
    if (!action) return false;
    if (action.type === 'add') {
      const idx = this.strokes.indexOf(action.entry);
      if (idx >= 0) this.strokes.splice(idx, 1);
      this.group.remove(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.remove(action.entry.mirrorMesh);
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove') {
      this.strokes.push(action.entry);
      this.group.add(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.add(action.entry.mirrorMesh);
      this._onChange(this.strokes.length);
    } else if (action.type === 'split') {
      for (const c of action.created) {
        const idx = this.strokes.indexOf(c);
        if (idx >= 0) this.strokes.splice(idx, 1);
        this.group.remove(c.mesh);
        if (c.mirrorMesh) this.group.remove(c.mirrorMesh);
      }
      this.strokes.push(action.removed);
      this.group.add(action.removed.mesh);
      if (action.removed.mirrorMesh) this.group.add(action.removed.mirrorMesh);
      this._onChange(this.strokes.length);
    } else if (action.type === 'liquify') {
      for (const it of action.items) {
        it.entry.points = it.before.map((p) => p.clone());
        this._rebuildEntryGeometry(it.entry);
      }
    } else if (action.type === 'add_batch') {
      for (const e of action.entries) {
        const idx = this.strokes.indexOf(e);
        if (idx >= 0) this.strokes.splice(idx, 1);
        this.group.remove(e.mesh);
        if (e.mirrorMesh) this.group.remove(e.mirrorMesh);
      }
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove_batch') {
      for (const e of action.entries) {
        this.strokes.push(e);
        this.group.add(e.mesh);
        if (e.mirrorMesh) this.group.add(e.mirrorMesh);
      }
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'replace_batch') {
      // Un solo Deshacer quita los detalles IA nuevos y restaura exactamente los anteriores
      for (const e of (action.added || [])) {
        const idx = this.strokes.indexOf(e);
        if (idx >= 0) this.strokes.splice(idx, 1);
        this.group.remove(e.mesh);
        if (e.mirrorMesh) this.group.remove(e.mirrorMesh);
      }
      for (const e of (action.removed || [])) {
        this.strokes.push(e);
        this.group.add(e.mesh);
        if (e.mirrorMesh) this.group.add(e.mirrorMesh);
      }
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'guide_create') {
      this.guideManager.closeGuide();
      this._onGuideStateChange(false);
    } else if (action.type === 'guide_close') {
      this.guideManager.restoreGuide(action.guide);
      this._onGuideStateChange(true);
    }
    this.redoStack.push(action);
    return true;
  }

  redo() {
    const action = this.redoStack.pop();
    if (!action) return false;
    if (action.type === 'add') {
      this.strokes.push(action.entry);
      this.group.add(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.add(action.entry.mirrorMesh);
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove') {
      const idx = this.strokes.indexOf(action.entry);
      if (idx >= 0) this.strokes.splice(idx, 1);
      this.group.remove(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.remove(action.entry.mirrorMesh);
      this._onChange(this.strokes.length);
    } else if (action.type === 'split') {
      const idx = this.strokes.indexOf(action.removed);
      if (idx >= 0) this.strokes.splice(idx, 1);
      this.group.remove(action.removed.mesh);
      if (action.removed.mirrorMesh) this.group.remove(action.removed.mirrorMesh);
      for (const c of action.created) {
        this.strokes.push(c);
        this.group.add(c.mesh);
        if (c.mirrorMesh) this.group.add(c.mirrorMesh);
      }
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'liquify') {
      for (const it of action.items) {
        it.entry.points = it.after.map((p) => p.clone());
        this._rebuildEntryGeometry(it.entry);
      }
    } else if (action.type === 'add_batch') {
      for (const e of action.entries) {
        this.strokes.push(e);
        this.group.add(e.mesh);
        if (e.mirrorMesh) this.group.add(e.mirrorMesh);
      }
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove_batch') {
      for (const e of action.entries) {
        const idx = this.strokes.indexOf(e);
        if (idx >= 0) this.strokes.splice(idx, 1);
        this.group.remove(e.mesh);
        if (e.mirrorMesh) this.group.remove(e.mirrorMesh);
      }
      this._onChange(this.strokes.length);
    } else if (action.type === 'replace_batch') {
      for (const e of (action.removed || [])) {
        const idx = this.strokes.indexOf(e);
        if (idx >= 0) this.strokes.splice(idx, 1);
        this.group.remove(e.mesh);
        if (e.mirrorMesh) this.group.remove(e.mirrorMesh);
      }
      for (const e of (action.added || [])) {
        this.strokes.push(e);
        this.group.add(e.mesh);
        if (e.mirrorMesh) this.group.add(e.mirrorMesh);
      }
      this.syncLayerDepths();
      this._onChange(this.strokes.length);
    } else if (action.type === 'guide_create') {
      this.guideManager.restoreGuide(action.guide);
      this._onGuideStateChange(true);
    } else if (action.type === 'guide_close') {
      this.guideManager.closeGuide();
      this._onGuideStateChange(false);
    }
    this.undoStack.push(action);
    return true;
  }

  clearAll() {
    for (const s of this.strokes) {
      this.group.remove(s.mesh);
      s.mesh.geometry?.dispose?.();
      s.mesh.material?.dispose?.();
      if (s.mirrorMesh) {
        this.group.remove(s.mirrorMesh);
        s.mirrorMesh.geometry?.dispose?.();
        s.mirrorMesh.material?.dispose?.();
      }
    }
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.groupMeta.clear();
    this._activeGroupId = 1;
    this._onChange(0);
  }
}
