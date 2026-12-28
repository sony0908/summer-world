import * as THREE from 'three';

/**
 * Gestor de trazos 3D en cinta (ribbon BufferGeometry) con truco de baja latencia para Surface Pro 6:
 * - Durante pointermove: almacena puntos en buffers Float32Array pre-alocados (CERO alocaciones)
 *   y dibuja instantáneamente en un canvas 2D overlay pegado al puntero.
 * - En pointerup: proyecta los puntos sobre la Guía 3D, suaviza con CatmullRomCurve3 y construye
 *   la cinta 3D con ancho real dependiente de presión (extremos afinados), más espejo X opcional.
 * - Incluye goma 3D (extremo goma del Surface Pen o herramienta Goma) y pila Undo / Redo.
 */

const MAX_ACTIVE_POINTS = 2048;

export class Stroke3DManager {
  constructor(scene, overlayCanvas, guideManager) {
    this.scene = scene;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas?.getContext('2d');
    this.guideManager = guideManager;

    this.group = new THREE.Group();
    this.group.name = 'Sketch3D_Strokes';
    this.scene.add(this.group);

    this.strokes = []; // { id, mesh, mirrorMesh, points, pressures, color, baseWidth }
    this.undoStack = []; // acciones para deshacer/rehacer
    this.redoStack = [];
    this._nextId = 1;

    // Configuración activa de dibujo
    this.color = '#2b241d';
    this.baseWidth = 0.032; // lápiz fino por defecto (estilo Feather)
    this.opacity = 1.0;     // 0.1 .. 1.0
    this.mirrorX = false;
    this.darkMode = false;

    // Buffers pre-alocados para pointermove (sin GC / sin alocaciones)
    this._bufX = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufY = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufP = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufT = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufCount = 0;
    this._isDrawing = false;
    this._activeMode = 'ink'; // 'ink' | 'paint' | 'guide'

    this._onChange = () => {};
  }

  onChange(cb) {
    this._onChange = cb;
  }

  resizeOverlay(w, h) {
    if (!this.overlayCanvas) return;
    // Escala 1x en overlay 2D para latencia mínima en Surface Pro 6 (UHD 620)
    this.overlayCanvas.width = Math.max(1, Math.round(w));
    this.overlayCanvas.height = Math.max(1, Math.round(h));
  }

  clearOverlay() {
    if (!this.overlayCtx || !this.overlayCanvas) return;
    this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  beginStroke(pt, mode = 'ink') {
    this._bufCount = 0;
    this._isDrawing = true;
    this._activeMode = mode;
    this.clearOverlay();
    this.appendPoint(pt);
  }

  appendPoint(pt) {
    if (!this._isDrawing || this._bufCount >= MAX_ACTIVE_POINTS) return;
    const idx = this._bufCount;
    if (idx > 0) {
      const dx = pt.x - this._bufX[idx - 1];
      const dy = pt.y - this._bufY[idx - 1];
      if (dx * dx + dy * dy < 3.5) return; // Evitar puntos redundantes muy juntos
    }
    const tiltMag = Math.min(60, Math.hypot(pt.tiltX || 0, pt.tiltY || 0)) / 60;
    this._bufX[idx] = pt.x;
    this._bufY[idx] = pt.y;
    this._bufP[idx] = pt.pressure;
    this._bufT[idx] = tiltMag;
    this._bufCount++;

    // Dibujo inmediato en overlay 2D (truco de baja latencia)
    if (this.overlayCtx && idx > 0) {
      const ctx = this.overlayCtx;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (this._activeMode === 'guide') {
        // Línea punteada limpia estilo Feather 3D al crear guía
        ctx.strokeStyle = this.darkMode ? 'rgba(235, 240, 245, 0.85)' : 'rgba(36, 36, 40, 0.82)';
        ctx.lineWidth = 2.0;
        ctx.setLineDash([4, 6]);
      } else if (this._activeMode === 'paint') {
        // Pincel acuarela/color: tamaño por inclinación, opacidad por presión
        ctx.globalAlpha = Math.max(0.12, this.opacity * (0.35 + pt.pressure * 0.65));
        ctx.strokeStyle = this.color;
        ctx.lineWidth = Math.max(6, (10 + tiltMag * 22) * (this.baseWidth / 0.055));
      } else {
        ctx.globalAlpha = this.opacity;
        ctx.strokeStyle = this.color;
        ctx.lineWidth = Math.max(1.0, (1.0 + pt.pressure * 4.5) * (this.baseWidth / 0.035));
      }
      ctx.beginPath();
      ctx.moveTo(this._bufX[idx - 1], this._bufY[idx - 1]);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Al soltar el lápiz: convierte el trazo 2D a guía 3D extruida o cinta 3D real.
   * Si NO hay guía activa al dibujar un trazo de lápiz, crea el trazo Y extruye
   * automáticamente su Guía 3D + rieles punteados sin obligar a abrir ningún menú.
   */
  endStroke(viewW, viewH, camera, pivot) {
    if (!this._isDrawing) return null;
    this._isDrawing = false;
    this.clearOverlay();

    const count = this._bufCount;
    if (count < 2) return null;

    // 1) Modo manual de Guía 3D
    if (this._activeMode === 'guide') {
      const { plane, extrudeDir } = this.guideManager.getGuideDrawPlaneAndExtrudeDir(camera, pivot);
      const pts3D = [];
      for (let i = 0; i < count; i++) {
        const pt3 = this.guideManager.projectScreenToPlane(
          this._bufX[i], this._bufY[i], viewW, viewH, camera, plane, pivot
        );
        if (pt3) pts3D.push(pt3);
      }
      if (pts3D.length >= 2) {
        return {
          kind: 'guide',
          guide: this.guideManager.createExtrudedGuideFromPoints(pts3D, { extrudeDir }),
        };
      }
      return null;
    }

    // 2) Trazo de Lápiz o Color proyectado sobre la Guía 3D activa (o plano de vista si no hay guía)
    const activeGuide = this.guideManager.getActiveGuide();
    const hadActiveGuide = Boolean(activeGuide && this.guideManager.visible && activeGuide.visible);
    const pts3D = [];
    const normals3D = [];
    const pressures = [];
    const tilts = [];
    const guideUVs = [];
    let snappedCount = 0;

    for (let i = 0; i < count; i++) {
      const hit = this.guideManager.projectScreenToGuide(
        this._bufX[i], this._bufY[i], viewW, viewH, camera, pivot
      );
      if (hit) {
        let p = hit.point;
        // Snap magnético en inicio y fin del trazo hacia rieles/esquinas para cerrar paredes limpias
        if (hadActiveGuide && (i === 0 || i === count - 1)) {
          const snapped = this.guideManager.snapPointToActiveRails(p, viewW, viewH, camera, 20);
          if (snapped) {
            p = snapped.point;
            snappedCount++;
          }
        }
        if (pts3D.length === 0 || p.distanceToSquared(pts3D[pts3D.length - 1]) > 0.0004) {
          pts3D.push(p);
          normals3D.push(hit.normal);
          pressures.push(this._bufP[i]);
          tilts.push(this._bufT[i]);
          guideUVs.push(hit.uv);
        }
      }
    }
    if (pts3D.length < 2) return null;

    const isPaint = this._activeMode === 'paint';
    const effWidth = isPaint ? Math.max(0.11, this.baseWidth * 3.4) : this.baseWidth;
    const effOpacity = isPaint ? Math.min(0.88, this.opacity) : this.opacity;
    const entry = this._createRibbonEntry(
      pts3D,
      normals3D,
      pressures,
      tilts,
      guideUVs,
      hadActiveGuide ? activeGuide.id : null,
      this.color,
      effWidth,
      effOpacity,
      isPaint,
      this.mirrorX
    );
    this.strokes.push(entry);
    this.undoStack.push({ type: 'add', entry });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);

    // Regla core de Feather 3D: si no había guía activa, extruir guía + rieles automáticamente
    let autoGuide = null;
    if (!hadActiveGuide && !isPaint) {
      const { extrudeDir } = this.guideManager.getGuideDrawPlaneAndExtrudeDir(camera, pivot);
      autoGuide = this.guideManager.createExtrudedGuideFromPoints(pts3D, { extrudeDir });
      if (autoGuide) entry.guideId = autoGuide.id;
    }

    return { kind: 'stroke', entry, autoGuide, snappedCount };
  }

  _buildRibbonMesh(points, normals, pressures, tilts, color, baseWidth, opacity, isPaint) {
    const curve = new THREE.CatmullRomCurve3(points);
    const segs = Math.min(96, Math.max(8, points.length * 3));
    const sampled = curve.getPoints(segs);

    const positions = new Float32Array((segs + 1) * 2 * 3);
    const indices = [];
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    const nVec = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = sampled[i];
      curve.getTangent(t, tangent).normalize();

      const pIdx = Math.min(pressures.length - 1, Math.floor(t * (pressures.length - 1)));
      const press = pressures[pIdx] ?? 0.5;
      const tilt = tilts?.[pIdx] ?? 0;
      nVec.copy(normals[pIdx] || new THREE.Vector3(0, 0, 1));

      side.crossVectors(tangent, nVec);
      if (side.lengthSq() < 0.0001) {
        side.set(-tangent.z, 0, tangent.x);
      }
      side.normalize();

      const endTaper = Math.sin(Math.min(1, t * 6) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - t) * 6) * Math.PI * 0.5);
      const halfW = isPaint
        ? baseWidth * (0.65 + tilt * 1.15) * Math.max(0.35, endTaper)
        : baseWidth * (0.28 + press * 1.15) * Math.max(0.18, endTaper);

      const v = i * 2;
      positions[v * 3] = p.x - side.x * halfW;
      positions[v * 3 + 1] = p.y - side.y * halfW;
      positions[v * 3 + 2] = p.z - side.z * halfW;

      positions[(v + 1) * 3] = p.x + side.x * halfW;
      positions[(v + 1) * 3 + 1] = p.y + side.y * halfW;
      positions[(v + 1) * 3 + 2] = p.z + side.z * halfW;

      if (i < segs) {
        const a = v;
        const b = v + 1;
        const c = v + 2;
        const d = v + 3;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: opacity < 0.99,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: !isPaint || opacity >= 0.95,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = isPaint ? 2 : 3;
    return mesh;
  }

  _createRibbonEntry(points, normals, pressures, tilts, guideUVs, guideId, color, baseWidth, opacity, isPaint, mirrorX) {
    const mesh = this._buildRibbonMesh(points, normals, pressures, tilts, color, baseWidth, opacity, isPaint);
    this.group.add(mesh);

    let mirrorMesh = null;
    if (mirrorX) {
      const mPts = points.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
      const mNorms = normals.map((n) => new THREE.Vector3(-n.x, n.y, n.z));
      mirrorMesh = this._buildRibbonMesh(mPts, mNorms, pressures, tilts, color, baseWidth, opacity, isPaint);
      this.group.add(mirrorMesh);
    }

    return {
      id: this._nextId++,
      mesh,
      mirrorMesh,
      points,
      guideUVs,
      guideId,
      pressures,
      color,
      baseWidth,
      opacity,
      isPaint,
      mirrorX,
    };
  }

  /**
   * Selecciona el trazo 3D bajo el puntero (para moverlo con SelectionJoystick3D).
   */
  pickStrokeAtScreen(x, y, viewW, viewH, camera) {
    if (this.strokes.length === 0) return null;
    const ndc = new THREE.Vector2((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const targets = [];
    for (const s of this.strokes) {
      if (s.mesh.visible) targets.push(s.mesh);
    }
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    return this.strokes.find((s) => s.mesh === hits[0].object) || null;
  }

  /**
   * Goma 3D: borra el trazo más cercano al rayo del puntero (soporta extremo goma del Surface Pen).
   */
  eraseAtScreen(x, y, viewW, viewH, camera) {
    if (this.strokes.length === 0) return false;
    const ndc = new THREE.Vector2((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    const targets = [];
    for (const s of this.strokes) {
      if (s.mesh.visible) {
        targets.push(s.mesh);
        if (s.mirrorMesh) targets.push(s.mirrorMesh);
      }
    }
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return false;

    const hitObj = hits[0].object;
    const idx = this.strokes.findIndex((s) => s.mesh === hitObj || s.mirrorMesh === hitObj);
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
    } else if (action.type === 'remove') {
      this.strokes.push(action.entry);
      this.group.add(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.add(action.entry.mirrorMesh);
    }
    this.redoStack.push(action);
    this._onChange(this.strokes.length);
    return true;
  }

  redo() {
    const action = this.redoStack.pop();
    if (!action) return false;
    if (action.type === 'add') {
      this.strokes.push(action.entry);
      this.group.add(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.add(action.entry.mirrorMesh);
    } else if (action.type === 'remove') {
      const idx = this.strokes.indexOf(action.entry);
      if (idx >= 0) this.strokes.splice(idx, 1);
      this.group.remove(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.remove(action.entry.mirrorMesh);
    }
    this.undoStack.push(action);
    this._onChange(this.strokes.length);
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
    this._onChange(0);
  }
}
