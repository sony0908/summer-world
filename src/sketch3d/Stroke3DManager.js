import * as THREE from 'three';

/**
 * Gestor de trazos 3D fiel a Feather 3D:
 * - Sin imán magnético (trazo puro sobre la Guía 3D fija).
 * - Overlay 2D de baja latencia en pointermove (buffers Float32Array pre-alocados, cero GC).
 * - Modo 'guide' (Paso 1): el trazo crea una Guía 3D extruida (con preview naranja).
 * - Modos 'ink' y 'paint' (Paso 2): los trazos se proyectan sobre ambas caras de la Guía 3D fija.
 * - Hold-to-clean (~400ms quieto): endereza líneas (snap 0°/45°/90°) o limpia círculos/óvalos,
 *   tanto al crear una Guía 3D plana como al dibujar líneas sobre ella.
 * - Deshacer/Rehacer unificado (trazos, borrados, creación y cierre de Guías 3D).
 */

const MAX_ACTIVE_POINTS = 2048;
const HOLD_CLEAN_MS = 400;
const HOLD_MOVE_PX = 8;

function snapAngleRad(rad, tolDeg = 7) {
  const deg = THREE.MathUtils.radToDeg(rad);
  const snapped = Math.round(deg / 45) * 45;
  return Math.abs(deg - snapped) <= tolDeg ? THREE.MathUtils.degToRad(snapped) : rad;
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

    this.strokes = []; // { id, groupId, mesh, mirrorMesh, points, pressures, color, baseWidth, opacity, isPaint }
    this.undoStack = [];
    this.redoStack = [];
    this._nextId = 1;
    this._activeGroupId = 1;

    // Configuración del pincel
    this.color = '#2b241d';
    this.baseWidth = 0.032;
    this.opacity = 1.0;
    this.mirrorX = false;
    this.darkMode = false;

    // Buffers pre-alocados (cero alocaciones por punto en pointermove)
    this._bufX = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufY = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufP = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufT = new Float32Array(MAX_ACTIVE_POINTS);
    this._bufCount = 0;
    this._isDrawing = false;
    this._activeMode = 'ink'; // 'guide' | 'ink' | 'paint'

    // Estado de Hold-to-clean (~400ms quieto al final del trazo)
    this._holdTimer = null;
    this._holdAnchorX = 0;
    this._holdAnchorY = 0;
    this._cleaned2D = null; // null | { kind: 'line'|'circle', pts: [{x,y,p,t}] }

    this._onChange = () => {};
    this._onHoldClean = () => {};
    this._onGuideStateChange = () => {};
  }

  onChange(cb) {
    this._onChange = cb;
  }

  onHoldClean(cb) {
    this._onHoldClean = cb;
  }

  onGuideStateChange(cb) {
    this._onGuideStateChange = cb;
  }

  startNewGroup() {
    this._activeGroupId++;
    return this._activeGroupId;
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

  beginStroke(pt, mode = 'ink') {
    this._clearHoldTimer();
    this._cleaned2D = null;
    this._bufCount = 0;
    this._isDrawing = true;
    this._activeMode = mode;
    this.clearOverlay();
    this.appendPoint(pt);
  }

  appendPoint(pt) {
    if (!this._isDrawing || this._bufCount >= MAX_ACTIVE_POINTS) return;
    const idx = this._bufCount;

    // Si ya se limpió por Hold-to-clean y el lápiz se mueve > 10px, volver a trazo libre
    if (this._cleaned2D) {
      const moveFromHold = Math.hypot(pt.x - this._holdAnchorX, pt.y - this._holdAnchorY);
      if (moveFromHold <= HOLD_MOVE_PX + 2) return;
      this._cleaned2D = null;
    }

    if (idx > 0) {
      const dx = pt.x - this._bufX[idx - 1];
      const dy = pt.y - this._bufY[idx - 1];
      if (dx * dx + dy * dy < 3.0) return;
    }

    const tiltMag = Math.min(60, Math.hypot(pt.tiltX || 0, pt.tiltY || 0)) / 60;
    this._bufX[idx] = pt.x;
    this._bufY[idx] = pt.y;
    this._bufP[idx] = pt.pressure;
    this._bufT[idx] = tiltMag;
    this._bufCount++;

    // Dibujo instantáneo en overlay 2D (cero latencia en Surface Pro 6)
    if (this.overlayCtx && idx > 0) {
      this._drawOverlaySegment(
        this._bufX[idx - 1],
        this._bufY[idx - 1],
        pt.x,
        pt.y,
        pt.pressure,
        tiltMag
      );
    }

    // Temporizador Hold-to-clean (~400ms quieto)
    if (this._bufCount >= 6) {
      const distFromHold = Math.hypot(pt.x - this._holdAnchorX, pt.y - this._holdAnchorY);
      if (distFromHold > HOLD_MOVE_PX || !this._holdTimer) {
        this._holdAnchorX = pt.x;
        this._holdAnchorY = pt.y;
        this._clearHoldTimer();
        this._holdTimer = setTimeout(() => this._triggerHoldToClean(), HOLD_CLEAN_MS);
      }
    }
  }

  _drawOverlaySegment(x0, y0, x1, y1, pressure, tiltMag) {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (this._activeMode === 'guide') {
      // Preview naranja característico de Feather 3D al trazar el perfil de la Guía 3D
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#f27d26';
      ctx.lineWidth = 3.0;
    } else if (this._activeMode === 'paint') {
      ctx.globalAlpha = Math.max(0.14, this.opacity * (0.35 + pressure * 0.65));
      ctx.strokeStyle = this.color;
      ctx.lineWidth = Math.max(7, (11 + tiltMag * 22) * (this.baseWidth / 0.055));
    } else {
      ctx.globalAlpha = this.opacity;
      ctx.strokeStyle = this.color;
      ctx.lineWidth = Math.max(1.0, (1.0 + pressure * 4.5) * (this.baseWidth / 0.035));
    }
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Hold-to-clean (~400ms quieto): endereza a línea recta (snap 0°/45°/90°) o limpia a círculo/elipse.
   */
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

    // Caso A: Trazo cerrado -> círculo / óvalo limpio
    if (totalLen > 60 && endDist < Math.max(36, diag * 0.28)) {
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const rx = Math.max(8, (maxX - minX) * 0.5);
      const ry = Math.max(8, (maxY - minY) * 0.5);
      const isAlmostCircle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.22;
      const finalRx = isAlmostCircle ? (rx + ry) * 0.5 : rx;
      const finalRy = isAlmostCircle ? (rx + ry) * 0.5 : ry;

      const pts = [];
      const steps = 32;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        pts.push({
          x: cx + Math.cos(a) * finalRx,
          y: cy + Math.sin(a) * finalRy,
          p: avgP,
          t: avgT,
        });
      }
      this._cleaned2D = { kind: 'circle', pts };
      this._redrawCleanOverlay(pts);
      this._onHoldClean(this._activeMode === 'guide' ? 'Guía circular ✓' : (isAlmostCircle ? 'Círculo limpio ✓' : 'Óvalo limpio ✓'));
      return;
    }

    // Caso B: Línea recta con snap de ángulo a 0° / 45° / 90° (±7°)
    const rawRad = Math.atan2(y1 - y0, x1 - x0);
    const snappedRad = snapAngleRad(rawRad, 7);
    const len = Math.max(8, endDist);
    const nx1 = x0 + Math.cos(snappedRad) * len;
    const ny1 = y0 + Math.sin(snappedRad) * len;

    const pts = [];
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      pts.push({
        x: x0 + (nx1 - x0) * f,
        y: y0 + (ny1 - y0) * f,
        p: avgP,
        t: avgT,
      });
    }
    this._cleaned2D = { kind: 'line', pts };
    this._redrawCleanOverlay(pts);
    this._onHoldClean(this._activeMode === 'guide' ? 'Guía plana ✓' : 'Línea recta ✓');
  }

  _redrawCleanOverlay(pts) {
    this.clearOverlay();
    for (let i = 1; i < pts.length; i++) {
      this._drawOverlaySegment(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, pts[i].p, pts[i].t);
    }
  }

  /**
   * Registra el cierre de una Guía 3D en el historial para que se pueda deshacer (fiel a Feather).
   */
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

    const wasCleanLine = this._cleaned2D?.kind === 'line';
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

    // PASO 1 FEATHER: Crear Guía 3D extruida desde el trazo 2D
    if (this._activeMode === 'guide') {
      const anchor = this.getDrawingCenter(pivot);
      const guide = this.guideManager.createGuideFromScreenPoints(srcPts, viewW, viewH, camera, anchor);
      if (!guide) return null;
      this.undoStack.push({ type: 'guide_create', guide });
      this.redoStack.length = 0;
      this.startNewGroup();
      this._onGuideStateChange(true);
      return { kind: 'guide', guide };
    }

    // PASO 2 FEATHER: Dibujar / pintar SOBRE la Guía 3D fija
    const pts3D = [];
    const normals3D = [];
    const pressures = [];
    const tilts = [];

    for (let i = 0; i < srcPts.length; i++) {
      const hit = this.guideManager.projectScreenToGuide(
        srcPts[i].x, srcPts[i].y, viewW, viewH, camera
      );
      if (hit) {
        if (pts3D.length === 0 || hit.point.distanceToSquared(pts3D[pts3D.length - 1]) > 0.0003) {
          pts3D.push(hit.point);
          normals3D.push(hit.normal);
          pressures.push(srcPts[i].p);
          tilts.push(srcPts[i].t);
        }
      }
    }
    if (pts3D.length < 2) return null;

    const isPaint = this._activeMode === 'paint';
    const effWidth = isPaint ? Math.max(0.12, this.baseWidth * 3.8) : this.baseWidth;
    const effOpacity = isPaint ? Math.min(0.86, this.opacity) : this.opacity;
    const capOpts = {
      noStartTaper: !isPaint && wasCleanLine,
      noEndTaper: !isPaint && wasCleanLine,
    };
    const entry = this._createRibbonEntry(
      pts3D, normals3D, pressures, tilts, this._activeGroupId,
      this.color, effWidth, effOpacity, isPaint, this.mirrorX, capOpts
    );

    this.strokes.push(entry);
    this.undoStack.push({ type: 'add', entry });
    this.redoStack.length = 0;
    this._onChange(this.strokes.length);
    return { kind: 'stroke', entry };
  }

  _buildRibbonMesh(points, normals, pressures, tilts, color, baseWidth, opacity, isPaint, capOpts = {}) {
    const curve = new THREE.CatmullRomCurve3(points);
    const segs = Math.min(96, Math.max(8, points.length * 3));
    const sampled = curve.getPoints(segs);
    const { noStartTaper = false, noEndTaper = false } = capOpts;

    const positions = new Float32Array((segs + 1) * 2 * 3);
    const indices = [];
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    const nVec = new THREE.Vector3();
    const pWork = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pWork.copy(sampled[i]);
      curve.getTangent(t, tangent).normalize();

      const pIdx = Math.min(pressures.length - 1, Math.floor(t * (pressures.length - 1)));
      const press = pressures[pIdx] ?? 0.5;
      const tilt = tilts?.[pIdx] ?? 0;
      nVec.copy(normals[pIdx] || new THREE.Vector3(0, 0, 1));

      side.crossVectors(tangent, nVec);
      if (side.lengthSq() < 0.0001) side.set(-tangent.z, 0, tangent.x);
      side.normalize();

      const startFactor = noStartTaper ? 1.0 : Math.sin(Math.min(1, t * 6) * Math.PI * 0.5);
      const endFactor = noEndTaper ? 1.0 : Math.sin(Math.min(1, (1 - t) * 6) * Math.PI * 0.5);
      const endTaper = startFactor * endFactor;

      const halfW = isPaint
        ? baseWidth * (0.65 + tilt * 1.15) * Math.max(0.38, endTaper)
        : baseWidth * (0.28 + press * 1.15) * Math.max(noStartTaper || noEndTaper ? 0.88 : 0.18, endTaper);

      const v = i * 2;
      positions[v * 3] = pWork.x - side.x * halfW;
      positions[v * 3 + 1] = pWork.y - side.y * halfW;
      positions[v * 3 + 2] = pWork.z - side.z * halfW;

      positions[(v + 1) * 3] = pWork.x + side.x * halfW;
      positions[(v + 1) * 3 + 1] = pWork.y + side.y * halfW;
      positions[(v + 1) * 3 + 2] = pWork.z + side.z * halfW;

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
    mesh.renderOrder = isPaint ? 3 : 4;
    return mesh;
  }

  _createRibbonEntry(points, normals, pressures, tilts, groupId, color, baseWidth, opacity, isPaint, mirrorX, capOpts = {}) {
    const mesh = this._buildRibbonMesh(points, normals, pressures, tilts, color, baseWidth, opacity, isPaint, capOpts);
    this.group.add(mesh);

    let mirrorMesh = null;
    if (mirrorX) {
      const mPts = points.map((p) => new THREE.Vector3(-p.x, p.y, p.z));
      const mNorms = normals.map((n) => new THREE.Vector3(-n.x, n.y, n.z));
      mirrorMesh = this._buildRibbonMesh(mPts, mNorms, pressures, tilts, color, baseWidth, opacity, isPaint, capOpts);
      this.group.add(mirrorMesh);
    }

    return {
      id: this._nextId++,
      groupId,
      mesh,
      mirrorMesh,
      points,
      pressures,
      color,
      baseWidth,
      opacity,
      isPaint,
      mirrorX,
    };
  }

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

  transformGroup(groupId, { dx = 0, dy = 0, dz = 0, rotY = 0, scaleFactor = 1 } = {}) {
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return;

    for (const m of members) {
      for (const obj of [m.mesh, m.mirrorMesh]) {
        if (!obj) continue;
        obj.position.x += dx;
        obj.position.y += dy;
        obj.position.z += dz;
        if (rotY !== 0) obj.rotation.y += rotY;
        if (scaleFactor !== 1) obj.scale.multiplyScalar(scaleFactor);
      }
    }
  }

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
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove') {
      this.strokes.push(action.entry);
      this.group.add(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.add(action.entry.mirrorMesh);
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
      this._onChange(this.strokes.length);
    } else if (action.type === 'remove') {
      const idx = this.strokes.indexOf(action.entry);
      if (idx >= 0) this.strokes.splice(idx, 1);
      this.group.remove(action.entry.mesh);
      if (action.entry.mirrorMesh) this.group.remove(action.entry.mirrorMesh);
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
    this._activeGroupId = 1;
    this._onChange(0);
  }
}
