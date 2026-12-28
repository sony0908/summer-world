import * as THREE from 'three';

/**
 * Gestor de trazos 3D (estilo Feather 3D) con:
 * - Overlay 2D de baja latencia en pointermove (buffers Float32Array pre-alocados, cero GC).
 * - Hold-to-clean (~400ms): mantener quieto el lápiz al final del trazo endereza líneas
 *   (con snap 0°/45°/90°) o limpia círculos/óvalos cerrados sin ningún modo previo.
 * - Anclaje automático de nuevas caras al dibujo existente al orbitar (sin botones).
 * - Grupos (no capas) + selección de grupo para el Joystick remoto.
 * - Pincel Lápiz (tinta fina) y Color/Acuarela (trazos anchos planos con opacidad).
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
    this.group.name = 'Sketch3D_Drawing';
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
    this._activeMode = 'ink'; // 'ink' | 'paint'

    // Estado de Hold-to-clean (~400ms quieto al final del trazo)
    this._holdTimer = null;
    this._holdAnchorX = 0;
    this._holdAnchorY = 0;
    this._cleaned2D = null; // null | { kind: 'line'|'circle', pts: [{x,y,p,t}] }

    // Buffers pre-alocados para imán magnético de esquinas/líneas (cero GC en pointermove)
    this._snapProj = new THREE.Vector3();
    this._snapWorldA = new THREE.Vector3();
    this._snapWorldB = new THREE.Vector3();
    this._snapBestPt = new THREE.Vector3();
    this._snapResult = { kind: 'endpoint', point3D: this._snapBestPt, sx: 0, sy: 0, dist: 0 };

    this._hasStartSnap = false;
    this._startSnapPt = new THREE.Vector3();
    this._startSnapX = 0;
    this._startSnapY = 0;
    this._hasActiveStart3D = false;
    this._activeStart3D = new THREE.Vector3();

    this._hasEndSnap = false;
    this._endSnapPt = new THREE.Vector3();
    this._endSnapX = 0;
    this._endSnapY = 0;

    this._onChange = () => {};
    this._onHoldClean = () => {};
  }

  onChange(cb) {
    this._onChange = cb;
  }

  onHoldClean(cb) {
    this._onHoldClean = cb;
  }

  startNewGroup() {
    this._activeGroupId++;
    return this._activeGroupId;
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

  /**
   * Busca un punto 3D de anclaje sobre trazos existentes cerca de (x, y) en pantalla
   * para que al orbitar y empezar una nueva cara, quede pegada al dibujo existente.
   */
  findAnchorPointOnExistingStrokes(x, y, viewW, viewH, camera, fallbackPivot) {
    if (this.strokes.length === 0) return fallbackPivot.clone();

    // 1) Raycast directo a los trazos existentes
    const ndc = new THREE.Vector2((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, camera);
    const meshes = [];
    for (const s of this.strokes) {
      if (s.mesh.visible) meshes.push(s.mesh);
      if (s.mirrorMesh?.visible) meshes.push(s.mirrorMesh);
    }
    const hits = rc.intersectObjects(meshes, false);
    if (hits.length > 0) {
      return hits[0].point.clone();
    }

    // 2) Punto de vértice más cercano en pantalla dentro de 48px
    const proj = new THREE.Vector3();
    let bestDist = 48;
    let bestPt = null;
    for (const s of this.strokes) {
      const pts = s.points;
      const step = Math.max(1, Math.floor(pts.length / 10));
      for (let i = 0; i < pts.length; i += step) {
        proj.copy(pts[i]).project(camera);
        const sx = (proj.x * 0.5 + 0.5) * viewW;
        const sy = (-proj.y * 0.5 + 0.5) * viewH;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestDist) {
          bestDist = d;
          bestPt = pts[i].clone();
        }
      }
    }
    if (bestPt) return bestPt;

    // 3) Centroide del dibujo actual para mantener coherencia espacial
    const box = new THREE.Box3();
    for (const s of this.strokes) {
      if (s.mesh.visible) box.expandByObject(s.mesh);
    }
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      box.getCenter(center);
      return center;
    }
    return fallbackPivot.clone();
  }

  /**
   * Busca el punto magnético más cercano (prioridad 1: extremos/esquinas; prioridad 2: cuerpo de una línea).
   * Cero alocaciones por llamada para sostener 60 FPS en Intel UHD 620.
   */
  findMagneticSnap(
    x,
    y,
    viewW,
    viewH,
    camera,
    { endpointRadiusPx = 22, edgeRadiusPx = 15, includeActiveStart = false } = {}
  ) {
    let bestKind = null;
    let bestDist = Infinity;
    let bestSx = 0;
    let bestSy = 0;

    const proj = this._snapProj;
    const wA = this._snapWorldA;
    const wB = this._snapWorldB;
    const bestPt = this._snapBestPt;

    // 1) Prioridad máxima: extremos y esquinas de trazos de tinta existentes
    let bestEpDist = endpointRadiusPx;
    for (let si = 0; si < this.strokes.length; si++) {
      const s = this.strokes[si];
      if (s.isPaint || !s.mesh.visible || s.points.length < 2) continue;
      s.mesh.updateMatrixWorld();
      const mat = s.mesh.matrixWorld;
      const pts = s.points;
      const lastIdx = pts.length - 1;

      for (let k = 0; k < 2; k++) {
        wA.copy(pts[k === 0 ? 0 : lastIdx]).applyMatrix4(mat);
        proj.copy(wA).project(camera);
        if (proj.z < -1 || proj.z > 1) continue;
        const sx = (proj.x * 0.5 + 0.5) * viewW;
        const sy = (-proj.y * 0.5 + 0.5) * viewH;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestEpDist) {
          bestEpDist = d;
          bestKind = 'endpoint';
          bestDist = d;
          bestSx = sx;
          bestSy = sy;
          bestPt.copy(wA);
        }
      }

      if (s.mirrorMesh?.visible) {
        s.mirrorMesh.updateMatrixWorld();
        const mMat = s.mirrorMesh.matrixWorld;
        for (let k = 0; k < 2; k++) {
          const src = pts[k === 0 ? 0 : lastIdx];
          wA.set(-src.x, src.y, src.z).applyMatrix4(mMat);
          proj.copy(wA).project(camera);
          if (proj.z < -1 || proj.z > 1) continue;
          const sx = (proj.x * 0.5 + 0.5) * viewW;
          const sy = (-proj.y * 0.5 + 0.5) * viewH;
          const d = Math.hypot(sx - x, sy - y);
          if (d < bestEpDist) {
            bestEpDist = d;
            bestKind = 'endpoint';
            bestDist = d;
            bestSx = sx;
            bestSy = sy;
            bestPt.copy(wA);
          }
        }
      }
    }

    // Permitir cerrar un trazo actual pegando su final con su propio inicio (si ya recorrió >32px)
    if (includeActiveStart && this._isDrawing && this._hasActiveStart3D && this._bufCount > 8) {
      const startX = this._bufX[0];
      const startY = this._bufY[0];
      const d = Math.hypot(startX - x, startY - y);
      if (d < bestEpDist) {
        // Verificar que realmente se alejó del inicio antes de volver a cerrar
        let maxAway = 0;
        for (let i = 1; i < this._bufCount; i += 2) {
          const dd = Math.hypot(this._bufX[i] - startX, this._bufY[i] - startY);
          if (dd > maxAway) maxAway = dd;
        }
        if (maxAway > 32) {
          bestEpDist = d;
          bestKind = 'endpoint';
          bestDist = d;
          bestSx = startX;
          bestSy = startY;
          bestPt.copy(this._activeStart3D);
        }
      }
    }

    if (bestKind === 'endpoint') {
      this._snapResult.kind = 'endpoint';
      this._snapResult.sx = bestSx;
      this._snapResult.sy = bestSy;
      this._snapResult.dist = bestDist;
      return this._snapResult;
    }

    // 2) Prioridad secundaria: cuerpo de cualquier línea de tinta existente
    let bestEdgeDist = edgeRadiusPx;
    for (let si = 0; si < this.strokes.length; si++) {
      const s = this.strokes[si];
      if (s.isPaint || !s.mesh.visible || s.points.length < 2) continue;
      const mat = s.mesh.matrixWorld;
      const pts = s.points;
      const step = Math.max(1, Math.floor(pts.length / 16));

      for (let i = 0; i < pts.length - 1; i += step) {
        const j = Math.min(pts.length - 1, i + step);
        wA.copy(pts[i]).applyMatrix4(mat);
        wB.copy(pts[j]).applyMatrix4(mat);

        proj.copy(wA).project(camera);
        if (proj.z < -1 || proj.z > 1) continue;
        const ax = (proj.x * 0.5 + 0.5) * viewW;
        const ay = (-proj.y * 0.5 + 0.5) * viewH;

        proj.copy(wB).project(camera);
        if (proj.z < -1 || proj.z > 1) continue;
        const bx = (proj.x * 0.5 + 0.5) * viewW;
        const by = (-proj.y * 0.5 + 0.5) * viewH;

        const abx = bx - ax;
        const aby = by - ay;
        const abLenSq = abx * abx + aby * aby;
        if (abLenSq < 1e-4) continue;
        const t = THREE.MathUtils.clamp(((x - ax) * abx + (y - ay) * aby) / abLenSq, 0, 1);
        const cx = ax + abx * t;
        const cy = ay + aby * t;
        const d = Math.hypot(cx - x, cy - y);

        if (d < bestEdgeDist) {
          bestEdgeDist = d;
          bestKind = 'edge';
          bestDist = d;
          bestSx = cx;
          bestSy = cy;
          bestPt.lerpVectors(wA, wB, t);
        }
      }
    }

    if (bestKind === 'edge') {
      this._snapResult.kind = 'edge';
      this._snapResult.sx = bestSx;
      this._snapResult.sy = bestSy;
      this._snapResult.dist = bestDist;
      return this._snapResult;
    }

    return null;
  }

  setLiveEndSnap(snap) {
    if (snap) {
      this._hasEndSnap = true;
      this._endSnapPt.copy(snap.point3D);
      this._endSnapX = snap.sx;
      this._endSnapY = snap.sy;
    } else {
      this._hasEndSnap = false;
    }
  }

  beginStroke(pt, mode = 'ink', startSnap = null, activeStart3D = null) {
    this._clearHoldTimer();
    this._cleaned2D = null;
    this._bufCount = 0;
    this._isDrawing = true;
    this._activeMode = mode;
    this._hasEndSnap = false;

    if (startSnap && mode === 'ink') {
      this._hasStartSnap = true;
      this._startSnapPt.copy(startSnap.point3D);
      this._startSnapX = startSnap.sx;
      this._startSnapY = startSnap.sy;
      this._hasActiveStart3D = true;
      this._activeStart3D.copy(startSnap.point3D);
    } else {
      this._hasStartSnap = false;
      if (activeStart3D) {
        this._hasActiveStart3D = true;
        this._activeStart3D.copy(activeStart3D);
      } else {
        this._hasActiveStart3D = false;
      }
    }

    this.clearOverlay();
    this.guideManager.setDrawingActive(true);
    if (this._hasStartSnap) {
      this.appendPoint({ ...pt, x: this._startSnapX, y: this._startSnapY });
    } else {
      this.appendPoint(pt);
    }
  }

  appendPoint(pt) {
    if (!this._isDrawing || this._bufCount >= MAX_ACTIVE_POINTS) return;
    const idx = this._bufCount;

    // Si ya se había limpiado por Hold-to-clean y el usuario sigue moviendo > 10px, volver a trazo libre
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

    // Dibujo inmediato en overlay 2D (cero latencia en Intel UHD 620)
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

    // Reiniciar temporizador Hold-to-clean (~400ms quieto al final del trazo)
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
    if (this._activeMode === 'paint') {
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

    // Caso A: Trazo cerrado -> limpiar a círculo / óvalo suave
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
      this._onHoldClean(isAlmostCircle ? 'Círculo limpio ✓' : 'Óvalo limpio ✓');
      return;
    }

    // Caso B: Línea recta (si el extremo está imantado a una esquina, ir directo a ella; si no, snap 0°/45°/90°)
    let nx1;
    let ny1;
    if (this._hasEndSnap) {
      nx1 = this._endSnapX;
      ny1 = this._endSnapY;
    } else {
      const rawRad = Math.atan2(y1 - y0, x1 - x0);
      const snappedRad = snapAngleRad(rawRad, 7);
      const len = Math.max(8, endDist);
      nx1 = x0 + Math.cos(snappedRad) * len;
      ny1 = y0 + Math.sin(snappedRad) * len;
    }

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
    this._onHoldClean(this._hasEndSnap ? 'Unión recta ✓' : 'Línea recta ✓');
  }

  _redrawCleanOverlay(pts) {
    this.clearOverlay();
    for (let i = 1; i < pts.length; i++) {
      this._drawOverlaySegment(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, pts[i].p, pts[i].t);
    }
  }

  endStroke(viewW, viewH, camera, pivot) {
    this._clearHoldTimer();
    this.guideManager.setDrawingActive(false);
    if (!this._isDrawing) return null;
    this._isDrawing = false;
    this.clearOverlay();

    const wasCleanLine = this._cleaned2D?.kind === 'line';
    const wasCleanCircle = this._cleaned2D?.kind === 'circle';
    const hasStartSnap = this._hasStartSnap && this._activeMode === 'ink';
    const hasEndSnap = this._hasEndSnap && this._activeMode === 'ink' && !wasCleanCircle;

    // Elegir puntos (limpios por Hold-to-clean o crudos del buffer)
    const srcPts = [];
    if (this._cleaned2D?.pts?.length >= 2) {
      for (const p of this._cleaned2D.pts) srcPts.push(p);
    } else {
      for (let i = 0; i < this._bufCount; i++) {
        srcPts.push({ x: this._bufX[i], y: this._bufY[i], p: this._bufP[i], t: this._bufT[i] });
      }
    }
    this._cleaned2D = null;
    this._hasStartSnap = false;
    this._hasEndSnap = false;
    this._hasActiveStart3D = false;
    if (srcPts.length < 2) return null;

    const pts3D = [];
    const normals3D = [];
    const pressures = [];
    const tilts = [];

    for (let i = 0; i < srcPts.length; i++) {
      const hit = this.guideManager.projectScreenToActiveFace(
        srcPts[i].x, srcPts[i].y, viewW, viewH, camera, pivot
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

    // Soldado magnético exacto en 3D para inicio y fin (sin huecos ni saltos)
    if (hasStartSnap) {
      const deltaStart = this._startSnapPt.clone().sub(pts3D[0]);
      pts3D[0].copy(this._startSnapPt);
      if (!wasCleanLine) {
        const blendCount = Math.min(4, pts3D.length - 1);
        for (let i = 1; i < blendCount; i++) {
          const w = 1 - i / blendCount;
          pts3D[i].addScaledVector(deltaStart, w * w);
        }
      }
    }

    if (hasEndSnap) {
      const lastIdx = pts3D.length - 1;
      const deltaEnd = this._endSnapPt.clone().sub(pts3D[lastIdx]);
      pts3D[lastIdx].copy(this._endSnapPt);
      if (!wasCleanLine) {
        const blendCount = Math.min(4, pts3D.length - 1);
        for (let i = 1; i < blendCount; i++) {
          const w = 1 - i / blendCount;
          pts3D[lastIdx - i].addScaledVector(deltaEnd, w * w);
        }
      }
    }

    // Si fue una línea recta limpia, interpolar linealmente entre los extremos 3D exactos (cero quiebre)
    if (wasCleanLine && pts3D.length > 2) {
      const p0 = pts3D[0].clone();
      const p1 = pts3D[pts3D.length - 1].clone();
      for (let i = 1; i < pts3D.length - 1; i++) {
        pts3D[i].lerpVectors(p0, p1, i / (pts3D.length - 1));
      }
    }

    const isPaint = this._activeMode === 'paint';
    const effWidth = isPaint ? Math.max(0.12, this.baseWidth * 3.8) : this.baseWidth;
    const effOpacity = isPaint ? Math.min(0.86, this.opacity) : this.opacity;
    const capOpts = {
      noStartTaper: !isPaint && (hasStartSnap || wasCleanLine),
      noEndTaper: !isPaint && (hasEndSnap || wasCleanLine),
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

      // En extremos soldados/rectos, extender 45% del ancho a lo largo de la tangente para cerrar la esquina sin grieta
      if (i === 0 && noStartTaper) {
        pWork.addScaledVector(tangent, -halfW * 0.45);
      } else if (i === segs && noEndTaper) {
        pWork.addScaledVector(tangent, halfW * 0.45);
      }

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
    mesh.renderOrder = isPaint ? 2 : 3;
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

  getLastStrokePoints() {
    const last = this.strokes[this.strokes.length - 1];
    return last ? last.points : null;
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

  /**
   * Transforma un trazo (o todos los trazos de su grupo) desde el Joystick remoto.
   */
  transformGroup(groupId, { dx = 0, dy = 0, dz = 0, rotY = 0, scaleFactor = 1 } = {}) {
    const members = this.strokes.filter((s) => s.groupId === groupId);
    if (members.length === 0) return;

    const box = new THREE.Box3();
    for (const m of members) box.expandByObject(m.mesh);
    const pivot = new THREE.Vector3();
    box.getCenter(pivot);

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
    this._activeGroupId = 1;
    this._onChange(0);
  }
}
