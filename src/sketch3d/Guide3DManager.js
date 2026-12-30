import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * Guía 3D fiel a Feather 3D (Bloque 1 + Bloque 2):
 * - Draw: extruye un trazo 2D perpendicular a la cámara (hoja plana o curva con borde naranja).
 * - Loft: conecta 2 o más curvas ya dibujadas en secuencia con slider de Tensión (0..1).
 * - Primitivas: Esfera, Cilindro, Cono y Anillo (Torus) como Guías 3D para dibujar encima.
 * - Doblar (Bend) desde la línea naranja, opacidad ajustable (× ←→) y guardado (× ↑).
 * - La Guía 3D permanece 100% FIJA en el espacio al orbitar.
 */

const DEPTH_SEGMENTS = 10;
const GUIDE_DEPTH = 9.0;

export class Guide3DManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Feather_3DGuide';
    this.scene.add(this.group);

    this.activeGuide = null;
    this.previewGuide = null; // Preview temporal para Loft o Primitivas antes de confirmar "Listo"
    this.savedGuides = [];
    this.groupGuides = new Map(); // groupId -> guía vinculada que se mueve/escala pegada al grupo
    this._nextGuideId = 1;
    this.guideOpacity = 0.22;

    this._isDark = false;
    this._resolution = new THREE.Vector2(window.innerWidth || 1280, window.innerHeight || 720);

    this._surfaceMat = new THREE.MeshBasicMaterial({
      color: 0x56a3b8,
      transparent: true,
      opacity: this.guideOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._previewMat = new THREE.MeshBasicMaterial({
      color: 0xf27d26,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._gridMat = new LineMaterial({
      color: 0x45606e,
      linewidth: 1.15,
      worldUnits: false,
      transparent: true,
      opacity: 0.34,
      depthTest: true,
      resolution: this._resolution,
    });

    this._wireMat = new THREE.MeshBasicMaterial({
      color: 0x45606e,
      wireframe: true,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });

    this._originOrangeMat = new LineMaterial({
      color: 0xf27d26,
      linewidth: 2.6,
      worldUnits: false,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      resolution: this._resolution,
    });

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._tempPlane = new THREE.Plane();
    this._tempNormal = new THREE.Vector3();
  }

  get hasGuide() {
    return this.activeGuide !== null;
  }

  setResolution(w, h) {
    this._resolution.set(Math.max(1, w), Math.max(1, h));
    this._gridMat.resolution.copy(this._resolution);
    this._originOrangeMat.resolution.copy(this._resolution);
  }

  setDarkMode(isDark) {
    this._isDark = Boolean(isDark);
    this._surfaceMat.color.setHex(this._isDark ? 0x5fb8cf : 0x56a3b8);
    this._gridMat.color.setHex(this._isDark ? 0x9ac6d4 : 0x45606e);
    this._wireMat.color.setHex(this._isDark ? 0x9ac6d4 : 0x45606e);
  }

  setOpacity(alpha) {
    this.guideOpacity = THREE.MathUtils.clamp(alpha, 0, 0.68);
    this._surfaceMat.opacity = this.guideOpacity;
    this._gridMat.opacity = this.guideOpacity <= 0.01 ? 0.08 : Math.min(0.6, this.guideOpacity * 1.55);
    this._wireMat.opacity = this.guideOpacity <= 0.01 ? 0.08 : Math.min(0.48, this.guideOpacity * 1.3);
    this._originOrangeMat.opacity = this.guideOpacity <= 0.01 ? 0.35 : 0.95;
  }

  // =========================================================================
  // 1. CREAR GUÍA 3D POR TRAZO (DRAW)
  // =========================================================================
  createGuideFromScreenPoints(pts2D, viewW, viewH, camera, anchor3D) {
    if (!pts2D || pts2D.length < 2) return null;

    const camForward = new THREE.Vector3();
    camera.getWorldDirection(camForward).normalize();
    this._tempNormal.copy(camForward).negate();
    this._tempPlane.setFromNormalAndCoplanarPoint(this._tempNormal, anchor3D);

    const pts3D = [];
    for (let i = 0; i < pts2D.length; i++) {
      this._ndc.set((pts2D[i].x / Math.max(1, viewW)) * 2 - 1, -(pts2D[i].y / Math.max(1, viewH)) * 2 + 1);
      this._raycaster.setFromCamera(this._ndc, camera);
      const hit = new THREE.Vector3();
      if (this._raycaster.ray.intersectPlane(this._tempPlane, hit)) {
        if (pts3D.length === 0 || hit.distanceToSquared(pts3D[pts3D.length - 1]) > 0.002) {
          pts3D.push(hit);
        }
      }
    }
    if (pts3D.length < 2) return null;

    const curve = new THREE.CatmullRomCurve3(pts3D);
    const uSamples = Math.min(28, Math.max(6, pts3D.length));
    const sampled = curve.getPoints(uSamples);

    const guide = {
      id: this._nextGuideId++,
      kind: 'extrude',
      root: new THREE.Group(),
      surfaceMesh: null,
      gridLines: null,
      originLine: null,
      originPoints: sampled,
      extrudeDir: camForward.clone(),
      depth: GUIDE_DEPTH,
      bendAmount: 0,
    };

    this.clearPreview();
    this._setActiveGuideObject(guide);
    this._rebuildExtrudeGuideMesh(guide);
    return guide;
  }

  // =========================================================================
  // 2. CREAR GUÍA 3D POR LOFT (CONECTAR 2+ CURVAS EN SECUENCIA + TENSIÓN)
  // =========================================================================
  buildLoftPreview(curvesWorldPoints, tension = 0.5, isPreview = true) {
    if (!curvesWorldPoints || curvesWorldPoints.length < 2) {
      if (isPreview) this.clearPreview();
      return null;
    }

    const uCount = 24;
    const resampled = curvesWorldPoints.map((pts) => {
      const c = new THREE.CatmullRomCurve3(pts);
      return c.getPoints(uCount - 1);
    });

    // Alinear orientación entre curvas consecutivas para evitar que el Loft se retuerza
    for (let k = 1; k < resampled.length; k++) {
      const prev = resampled[k - 1];
      const cur = resampled[k];
      const dSame = prev[0].distanceToSquared(cur[0]) + prev[uCount - 1].distanceToSquared(cur[uCount - 1]);
      const dFlip = prev[0].distanceToSquared(cur[uCount - 1]) + prev[uCount - 1].distanceToSquared(cur[0]);
      if (dFlip < dSame) cur.reverse();
    }

    const vSegs = Math.max(8, (resampled.length - 1) * 8);
    const vCount = vSegs + 1;
    const positions = new Float32Array(uCount * vCount * 3);
    const uvs = new Float32Array(uCount * vCount * 2);
    const indices = [];

    // Por cada columna u, interpolar a través de las curvas seleccionadas usando tensión (Catmull-Rom vs lineal)
    const smoothWeight = THREE.MathUtils.clamp(tension, 0, 1);
    for (let iu = 0; iu < uCount; iu++) {
      const colPts = resampled.map((c) => c[iu]);
      const smoothCurve = colPts.length >= 3 ? new THREE.CatmullRomCurve3(colPts, false, 'centripetal', 0.5) : null;

      for (let iv = 0; iv < vCount; iv++) {
        const v = iv / vSegs;
        // Interpolación lineal por tramos
        const segFloat = v * (colPts.length - 1);
        const sIdx = Math.min(colPts.length - 2, Math.floor(segFloat));
        const sFrac = segFloat - sIdx;
        const pLin = new THREE.Vector3().lerpVectors(colPts[sIdx], colPts[sIdx + 1], sFrac);

        let pFinal = pLin;
        if (smoothCurve && smoothWeight > 0.01) {
          const pCat = smoothCurve.getPoint(v);
          pFinal = pLin.lerp(pCat, smoothWeight);
        }

        const idx = iu * vCount + iv;
        positions[idx * 3] = pFinal.x;
        positions[idx * 3 + 1] = pFinal.y;
        positions[idx * 3 + 2] = pFinal.z;
        uvs[idx * 2] = iu / (uCount - 1);
        uvs[idx * 2 + 1] = v;
      }
    }

    for (let iu = 0; iu < uCount - 1; iu++) {
      for (let iv = 0; iv < vSegs; iv++) {
        const a = iu * vCount + iv;
        const b = a + 1;
        const c = (iu + 1) * vCount + iv;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const root = new THREE.Group();
    const surfaceMesh = new THREE.Mesh(geo, isPreview ? this._previewMat : this._surfaceMat);
    surfaceMesh.renderOrder = 1;
    root.add(surfaceMesh);

    // Cuadrícula de secciones
    const gridCoords = [];
    const ptAt = (iu, iv) => {
      const k = (iu * vCount + iv) * 3;
      return [positions[k], positions[k + 1], positions[k + 2]];
    };
    for (let iu = 0; iu < uCount; iu += 4) {
      for (let iv = 0; iv < vSegs; iv++) gridCoords.push(...ptAt(iu, iv), ...ptAt(iu, iv + 1));
    }
    for (let iv = 0; iv <= vSegs; iv += 2) {
      for (let iu = 0; iu < uCount - 1; iu++) gridCoords.push(...ptAt(iu, iv), ...ptAt(iu + 1, iv));
    }
    const gridGeo = new LineSegmentsGeometry();
    gridGeo.setPositions(gridCoords);
    const gridLines = new LineSegments2(gridGeo, this._gridMat);
    gridLines.renderOrder = 2;
    root.add(gridLines);

    // Borde naranja en la primera curva
    const originCoords = [];
    for (const p of resampled[0]) originCoords.push(p.x, p.y, p.z);
    const originGeo = new LineGeometry();
    originGeo.setPositions(originCoords);
    const originLine = new Line2(originGeo, this._originOrangeMat);
    originLine.renderOrder = 4;
    root.add(originLine);

    const guide = {
      id: this._nextGuideId++,
      kind: 'loft',
      root,
      surfaceMesh,
      gridLines,
      originLine,
    };

    if (isPreview) {
      this._setPreviewGuideObject(guide);
    } else {
      this.clearPreview();
      this._setActiveGuideObject(guide);
    }
    return guide;
  }

  // =========================================================================
  // 3. CREAR GUÍA 3D PRIMITIVA (PLANO, CUBO, PIRÁMIDE, ESFERA, CILINDRO, CONO, ANILLO)
  // =========================================================================
  buildPrimitiveGuide(type, center3D, size = 1.6, isPreview = true) {
    let geo;
    const s = Math.max(0.35, size);
    if (type === 'plane') {
      geo = new THREE.PlaneGeometry(s * 2.4, s * 2.4, 8, 8);
    } else if (type === 'cube') {
      geo = new THREE.BoxGeometry(s * 1.8, s * 1.8, s * 1.8, 4, 4, 4);
    } else if (type === 'pyramid') {
      geo = new THREE.ConeGeometry(s * 1.15, s * 1.8, 4, 4, false);
      geo.rotateY(Math.PI * 0.25);
    } else if (type === 'cylinder') {
      geo = new THREE.CylinderGeometry(s * 0.65, s * 0.65, s * 2.1, 24, 8, false);
    } else if (type === 'cone') {
      geo = new THREE.ConeGeometry(s * 0.85, s * 2.1, 24, 8, false);
    } else if (type === 'ring') {
      geo = new THREE.TorusGeometry(s * 0.85, s * 0.3, 14, 28);
    } else {
      // sphere por defecto
      geo = new THREE.SphereGeometry(s, 22, 16);
    }

    const root = new THREE.Group();
    if (isPreview && this.previewGuide?.kind === 'primitive' && this.previewGuide.root) {
      // Conservar posición, rotación y escala actual al cambiar de forma o tamaño
      root.position.copy(this.previewGuide.root.position);
      root.quaternion.copy(this.previewGuide.root.quaternion);
      root.scale.copy(this.previewGuide.root.scale);
    } else {
      root.position.copy(center3D);
    }

    const surfaceMesh = new THREE.Mesh(geo, isPreview ? this._previewMat : this._surfaceMat);
    surfaceMesh.renderOrder = 1;
    root.add(surfaceMesh);

    const wireMesh = new THREE.Mesh(geo, this._wireMat);
    wireMesh.renderOrder = 2;
    root.add(wireMesh);

    const guide = {
      id: this._nextGuideId++,
      kind: 'primitive',
      primitiveType: type,
      root,
      surfaceMesh,
      wireMesh,
    };

    if (isPreview) {
      this._setPreviewGuideObject(guide);
    } else {
      this.clearPreview();
      this._setActiveGuideObject(guide);
    }
    return guide;
  }

  /**
   * Mueve, rota (X/Y/Z) o escala CUALQUIER Guía 3D (extruida libre, Loft o Primitiva)
   * pivotando siempre alrededor de su propio centro geométrico en el mundo.
   */
  transformGuide(guide, { dx = 0, dy = 0, dz = 0, rotX = 0, rotY = 0, rotZ = 0, scaleFactor = 1, scaleX = 1, scaleY = 1, scaleZ = 1 } = {}) {
    const g = guide || this.previewGuide || this.activeGuide;
    if (!g?.root) return false;

    if (dx || dy || dz) {
      g.root.position.x += dx;
      g.root.position.y += dy;
      g.root.position.z += dz;
    }

    const sx = scaleFactor * scaleX;
    const sy = scaleFactor * scaleY;
    const sz = scaleFactor * scaleZ;
    const hasScale = sx !== 1 || sy !== 1 || sz !== 1;
    const needsPivot = Boolean(rotX || rotY || rotZ || hasScale);
    if (needsPivot) {
      g.root.updateMatrixWorld(true);
      const center = new THREE.Box3().setFromObject(g.surfaceMesh || g.root).getCenter(new THREE.Vector3());

      if (rotX || rotY || rotZ) {
        const q = new THREE.Quaternion();
        if (rotX) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rotX));
        if (rotY) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY));
        if (rotZ) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZ));
        g.root.position.sub(center).applyQuaternion(q).add(center);
        g.root.quaternion.premultiply(q);
      }

      if (hasScale) {
        const nextX = THREE.MathUtils.clamp((g.root.scale.x || 1) * sx, 0.15, 6.0);
        const nextY = THREE.MathUtils.clamp((g.root.scale.y || 1) * sy, 0.15, 6.0);
        const nextZ = THREE.MathUtils.clamp((g.root.scale.z || 1) * sz, 0.15, 6.0);
        const rx = nextX / (g.root.scale.x || 1);
        const ry = nextY / (g.root.scale.y || 1);
        const rz = nextZ / (g.root.scale.z || 1);
        g.root.position.x = center.x + (g.root.position.x - center.x) * rx;
        g.root.position.y = center.y + (g.root.position.y - center.y) * ry;
        g.root.position.z = center.z + (g.root.position.z - center.z) * rz;
        g.root.scale.set(nextX, nextY, nextZ);
      }
    }

    g.root.updateMatrixWorld(true);
    return true;
  }

  /**
   * Restablece rotación, escala y opcionalmente posición de una Guía 3D.
   */
  resetGuideTransform(guide, center3D = null) {
    const g = guide || this.previewGuide || this.activeGuide;
    if (!g?.root) return false;
    if (g.kind === 'primitive' && center3D) {
      g.root.position.copy(center3D);
    } else {
      g.root.position.set(0, 0, 0);
    }
    g.root.rotation.set(0, 0, 0);
    g.root.scale.set(1, 1, 1);
    g.root.updateMatrixWorld(true);
    return true;
  }

  /**
   * Calcula posición de cámara y pivote exactamente PERPENDICULARES a la Guía 3D activa
   * (al hacer doble toque con el dedo o pulsar Encuadrar).
   */
  getPerpendicularView(camera) {
    const g = this.activeGuide || this.previewGuide;
    if (!g?.surfaceMesh) return null;

    g.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g.surfaceMesh);
    if (box.isEmpty()) return null;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const radius = Math.max(1.2, size.length() * 0.5);
    const toCam = camera.position.clone().sub(center);
    if (toCam.lengthSq() < 1e-4) toCam.set(0, 0, 1);
    const toCamDir = toCam.clone().normalize();

    const normal = new THREE.Vector3(0, 0, 1);

    if (g.kind === 'extrude' && g.originPoints?.length >= 2) {
      // Normal de la hoja extruida = producto cruz entre la dirección del perfil y extrudeDir
      const pFirst = g.originPoints[0];
      const pLast = g.originPoints[g.originPoints.length - 1];
      const uVec = pLast.clone().sub(pFirst);
      if (uVec.lengthSq() < 0.01 && g.originPoints.length >= 3) {
        uVec.copy(g.originPoints[Math.floor(g.originPoints.length / 2)]).sub(pFirst);
      }
      normal.crossVectors(uVec, g.extrudeDir);
      if (normal.lengthSq() < 1e-4) normal.copy(toCamDir);
      else normal.normalize();
      if (normal.dot(toCamDir) < 0) normal.negate();
    } else if (g.kind === 'primitive') {
      if (g.primitiveType === 'plane') {
        normal.set(0, 0, 1).transformDirection(g.surfaceMesh.matrixWorld).normalize();
        if (normal.dot(toCamDir) < 0) normal.negate();
      } else if (g.primitiveType === 'cube') {
        // Encuadrar perpendicular a la cara del cubo más cercana a la cámara actual
        const axes = [
          new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
          new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
          new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
        ];
        let bestDot = -Infinity;
        for (const ax of axes) {
          const d = ax.dot(toCamDir);
          if (d > bestDot) {
            bestDot = d;
            normal.copy(ax);
          }
        }
      } else {
        // Esfera, cilindro, cono, pirámide, anillo: nivelar horizonte manteniendo el ángulo horizontal actual
        normal.set(toCamDir.x, 0, toCamDir.z);
        if (normal.lengthSq() < 1e-4) normal.set(0, 0, 1);
        else normal.normalize();
      }
    } else {
      // Loft: promedio de normales de la malla orientado hacia la cámara
      const nAttr = g.surfaceMesh.geometry?.getAttribute('normal');
      if (nAttr && nAttr.count > 0) {
        normal.set(0, 0, 0);
        const tmp = new THREE.Vector3();
        const step = Math.max(1, Math.floor(nAttr.count / 32));
        for (let i = 0; i < nAttr.count; i += step) {
          tmp.fromBufferAttribute(nAttr, i);
          normal.add(tmp);
        }
        if (normal.lengthSq() < 1e-4) normal.copy(toCamDir);
        else normal.normalize();
        if (normal.dot(toCamDir) < 0) normal.negate();
      } else {
        normal.copy(toCamDir);
      }
    }

    // Evitar gimbal lock exactamente en los polos (+Y / -Y) al usar camera.lookAt
    if (Math.abs(normal.y) > 0.985) {
      normal.x += 0.001;
      normal.z += 0.08;
      normal.normalize();
    }

    const dist = THREE.MathUtils.clamp(radius * 2.15, 4.2, 18.0);
    const camPos = center.clone().addScaledVector(normal, dist);
    return { pivot: center, camPos };
  }

  confirmPreviewAsActive() {
    if (!this.previewGuide) return null;
    const g = this.previewGuide;
    this.previewGuide = null;
    if (g.root.parent === this.group) this.group.remove(g.root);
    if (g.surfaceMesh) g.surfaceMesh.material = this._surfaceMat;
    this._setActiveGuideObject(g);
    return g;
  }

  _setPreviewGuideObject(guide) {
    this.clearPreview();
    this.previewGuide = guide;
    if (guide?.root) this.group.add(guide.root);
  }

  clearPreview() {
    if (this.previewGuide?.root) {
      this.previewGuide.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.group.remove(this.previewGuide.root);
    }
    this.previewGuide = null;
  }

  _setActiveGuideObject(guide) {
    if (this.activeGuide?.root && this.activeGuide.root.parent === this.group) {
      this.group.remove(this.activeGuide.root);
    }
    this.activeGuide = guide;
    if (guide?.root) {
      this.group.add(guide.root);
    }
  }

  restoreGuide(guide) {
    this.clearPreview();
    if (!guide) {
      this._setActiveGuideObject(null);
      return;
    }
    this._setActiveGuideObject(guide);
  }

  closeGuide() {
    if (!this.activeGuide) return null;
    const prev = this.activeGuide;
    if (prev.root.parent === this.group) {
      this.group.remove(prev.root);
    }
    this.activeGuide = null;
    return prev;
  }

  saveCurrentGuide() {
    if (!this.activeGuide) return null;
    this.savedGuides.push(this.activeGuide);
    return this.activeGuide;
  }

  /**
   * Vincula una Guía 3D a un grupo de trazos para que permanezca pegada a ese dibujo
   * incluso después de cerrarla o mover el grupo.
   */
  bindGuideToGroup(groupId, guide = this.activeGuide) {
    if (groupId == null || !guide) return;
    this.groupGuides.set(groupId, guide);
  }

  getGuideForGroup(groupId) {
    if (groupId == null) return null;
    return this.groupGuides.get(groupId) || null;
  }

  /**
   * Clona la guía de un grupo cuando el usuario duplica ese grupo, para que la copia
   * tenga su propia guía independiente ya desplazada.
   */
  cloneGuideForGroup(srcGroupId, dstGroupId, shiftX = 0.35) {
    const src = this.getGuideForGroup(srcGroupId);
    if (!src?.root || dstGroupId == null) return null;
    const clonedRoot = src.root.clone(true);
    clonedRoot.position.x += shiftX;

    let surfaceMesh = null;
    clonedRoot.traverse((o) => {
      if (o.isMesh && !surfaceMesh) surfaceMesh = o;
    });

    const clonedGuide = {
      ...src,
      id: this._nextGuideId++,
      root: clonedRoot,
      surfaceMesh: surfaceMesh || src.surfaceMesh,
      originPoints: src.originPoints ? src.originPoints.map((p) => p.clone()) : undefined,
      extrudeDir: src.extrudeDir ? src.extrudeDir.clone() : undefined,
    };
    this.groupGuides.set(dstGroupId, clonedGuide);
    return clonedGuide;
  }

  /**
   * Transforma una guía alrededor del mismo centro geométrico (pivotCenter) que su grupo de trazos,
   * garantizando que la guía quede siempre pegada a sus trazos al mover, rotar o escalar.
   */
  transformGuideAroundPivot(
    guide,
    pivotCenter,
    { dx = 0, dy = 0, dz = 0, rotX = 0, rotY = 0, rotZ = 0, scaleFactor = 1, scaleX = 1, scaleY = 1, scaleZ = 1 } = {},
  ) {
    if (!guide?.root || !pivotCenter) return false;
    const root = guide.root;

    if (rotX || rotY || rotZ) {
      const q = new THREE.Quaternion();
      if (rotX) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rotX));
      if (rotY) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY));
      if (rotZ) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZ));
      root.position.sub(pivotCenter).applyQuaternion(q).add(pivotCenter);
      root.quaternion.premultiply(q);
    }

    const sx = scaleFactor * scaleX;
    const sy = scaleFactor * scaleY;
    const sz = scaleFactor * scaleZ;
    if (sx !== 1 || sy !== 1 || sz !== 1) {
      const nextX = THREE.MathUtils.clamp((root.scale.x || 1) * sx, 0.08, 12.0);
      const nextY = THREE.MathUtils.clamp((root.scale.y || 1) * sy, 0.08, 12.0);
      const nextZ = THREE.MathUtils.clamp((root.scale.z || 1) * sz, 0.08, 12.0);
      const rx = nextX / (root.scale.x || 1);
      const ry = nextY / (root.scale.y || 1);
      const rz = nextZ / (root.scale.z || 1);
      root.position.x = pivotCenter.x + (root.position.x - pivotCenter.x) * rx;
      root.position.y = pivotCenter.y + (root.position.y - pivotCenter.y) * ry;
      root.position.z = pivotCenter.z + (root.position.z - pivotCenter.z) * rz;
      root.scale.set(nextX, nextY, nextZ);
    }

    if (dx || dy || dz) {
      root.position.x += dx;
      root.position.y += dy;
      root.position.z += dz;
    }

    root.updateMatrixWorld(true);
    return true;
  }

  applyBendFromDrag(deltaYNorm) {
    if (!this.activeGuide || this.activeGuide.kind !== 'extrude') return;
    this.activeGuide.bendAmount = THREE.MathUtils.clamp(
      this.activeGuide.bendAmount + deltaYNorm * 2.0,
      -1.5,
      1.5
    );
    this._rebuildExtrudeGuideMesh(this.activeGuide);
  }

  _evalSurfaceOffset(vNorm, depth, extrudeDir, bendAmount, bendNormal) {
    const dist = vNorm * depth;
    const bendDisp = vNorm * vNorm * Math.sign(vNorm || 1) * bendAmount * depth * 0.35;
    return new THREE.Vector3()
      .addScaledVector(extrudeDir, dist)
      .addScaledVector(bendNormal, bendDisp);
  }

  _rebuildExtrudeGuideMesh(guide) {
    while (guide.root.children.length > 0) {
      const c = guide.root.children[0];
      c.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      guide.root.remove(c);
    }

    const pts = guide.originPoints;
    const uCount = pts.length;
    const vCount = DEPTH_SEGMENTS + 1;

    const bendNormal = new THREE.Vector3(0, 1, 0);
    if (Math.abs(guide.extrudeDir.y) > 0.9) bendNormal.set(1, 0, 0);
    const side = new THREE.Vector3().crossVectors(guide.extrudeDir, bendNormal).normalize();
    bendNormal.crossVectors(side, guide.extrudeDir).normalize();

    const positions = new Float32Array(uCount * vCount * 3);
    const uvs = new Float32Array(uCount * vCount * 2);
    const indices = [];

    const gridPoint = (iu, iv) => {
      const idx = (iu * vCount + iv) * 3;
      return [positions[idx], positions[idx + 1], positions[idx + 2]];
    };

    for (let iu = 0; iu < uCount; iu++) {
      const p0 = pts[iu];
      const u = iu / Math.max(1, uCount - 1);
      for (let iv = 0; iv < vCount; iv++) {
        const vFrac = iv / DEPTH_SEGMENTS;
        const vNorm = -0.35 + vFrac;
        const off = this._evalSurfaceOffset(vNorm, guide.depth, guide.extrudeDir, guide.bendAmount, bendNormal);
        const idx = iu * vCount + iv;
        positions[idx * 3] = p0.x + off.x;
        positions[idx * 3 + 1] = p0.y + off.y;
        positions[idx * 3 + 2] = p0.z + off.z;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = vFrac;
      }
    }

    for (let iu = 0; iu < uCount - 1; iu++) {
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        const a = iu * vCount + iv;
        const b = a + 1;
        const c = (iu + 1) * vCount + iv;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const surfGeo = new THREE.BufferGeometry();
    surfGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    surfGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    surfGeo.setIndex(indices);
    surfGeo.computeVertexNormals();

    const surfaceMesh = new THREE.Mesh(surfGeo, this._surfaceMat);
    surfaceMesh.renderOrder = 1;
    guide.root.add(surfaceMesh);
    guide.surfaceMesh = surfaceMesh;

    const segCoords = [];
    const uStep = Math.max(1, Math.floor((uCount - 1) / 6));
    for (let iu = 0; iu < uCount; iu += uStep) {
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        segCoords.push(...gridPoint(iu, iv), ...gridPoint(iu, iv + 1));
      }
    }
    if ((uCount - 1) % uStep !== 0) {
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        segCoords.push(...gridPoint(uCount - 1, iv), ...gridPoint(uCount - 1, iv + 1));
      }
    }
    const vStep = Math.max(1, Math.floor(DEPTH_SEGMENTS / 5));
    for (let iv = 0; iv <= DEPTH_SEGMENTS; iv += vStep) {
      for (let iu = 0; iu < uCount - 1; iu++) {
        segCoords.push(...gridPoint(iu, iv), ...gridPoint(iu + 1, iv));
      }
    }

    const gridGeo = new LineSegmentsGeometry();
    gridGeo.setPositions(segCoords);
    const gridLines = new LineSegments2(gridGeo, this._gridMat);
    gridLines.renderOrder = 2;
    guide.root.add(gridLines);
    guide.gridLines = gridLines;

    const originCoords = [];
    for (const p of pts) originCoords.push(p.x, p.y, p.z);
    const originGeo = new LineGeometry();
    originGeo.setPositions(originCoords);
    const originLine = new Line2(originGeo, this._originOrangeMat);
    originLine.renderOrder = 4;
    guide.root.add(originLine);
    guide.originLine = originLine;
  }

  /**
   * Activa un recurso importado (imagen o modelo .glb/.obj) como Guía 3D para dibujar directamente encima.
   */
  activateResourceAsGuide(resource) {
    if (!resource || !resource.meshes?.length) return null;
    this.clearPreview();
    if (this.activeGuide?.root && this.activeGuide.root.parent === this.group) {
      this.group.remove(this.activeGuide.root);
    }
    const guide = {
      id: this._nextGuideId++,
      kind: 'resource',
      resourceId: resource.id,
      root: resource.root,
      surfaceMesh: resource.meshes[0],
      surfaceMeshes: resource.meshes,
    };
    this.activeGuide = guide;
    return guide;
  }

  /**
   * Proyecta un punto 2D de pantalla sobre la Guía 3D activa (extruida, Loft, Primitiva o Recurso importado).
   */
  projectScreenToGuide(x, y, viewW, viewH, camera) {
    if (!this.activeGuide) return null;
    const targets = this.activeGuide.surfaceMeshes || (this.activeGuide.surfaceMesh ? [this.activeGuide.surfaceMesh] : []);
    if (targets.length === 0) return null;

    this.activeGuide.root.updateMatrixWorld(true);
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    const hits = this._raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const normal = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : new THREE.Vector3(0, 0, 1);

    const toCam = camera.position.clone().sub(hit.point);
    if (normal.dot(toCam) < 0) normal.negate();

    const point = hit.point.clone().addScaledVector(normal, 0.006);
    return { point, normal };
  }

  clearAll() {
    this.clearPreview();
    if (this.activeGuide?.root) {
      this.activeGuide.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.group.remove(this.activeGuide.root);
    }
    this.activeGuide = null;
    this.savedGuides = [];
    this.groupGuides.clear();
  }
}
