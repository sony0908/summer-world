import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * Guía 3D interna minimalista (estilo Feather 3D):
 * - El artista piensa en CARAS, nunca en guías: "Dibuja de frente. Orbita. Dibuja de frente otra vez."
 * - En dibujo normal, la guía es casi invisible: solo bordes muy tenues mientras apoyas el lápiz
 *   que se desvanecen al soltarlo (fade out).
 * - Los rieles punteados y la línea de origen naranja SOLO aparecen en modo "Doblar" (bend)
 *   para formas redondas (pez, farol, copa de árbol).
 * - Malla subdividida (uCount × vCount) para soportar doblado real desde el borde naranja.
 */

const DEPTH_SEGMENTS = 8;

export class Guide3DManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Sketch3D_SilentGuide';
    this.scene.add(this.group);

    this.activeFacePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.activeFaceNormal = new THREE.Vector3(0, 0, 1);
    this.activeAnchor = new THREE.Vector3(0, 1.6, 0);
    this.hasFace = false;

    // Guía curva opcional (solo visible/activa si el usuario entra en modo Doblar / Bend)
    this.bendMode = false;
    this.bendGuide = null; // { root, surfaceMesh, originLine, railsGroup, originPoints, extrudeDir, depth, bendCurve }

    // Feedback visual mínimo de cara activa (se desvanece al soltar el lápiz)
    this._faceFadeAlpha = 0;
    this._drawingNow = false;
    this._isDark = false;
    this._resolution = new THREE.Vector2(window.innerWidth || 1280, window.innerHeight || 720);

    // Materiales ultra sutiles
    this._faceBorderMat = new LineMaterial({
      color: 0x6a7885,
      linewidth: 1.2,
      worldUnits: false,
      transparent: true,
      opacity: 0.0,
      depthTest: false,
      resolution: this._resolution,
    });

    this._bendSurfaceMat = new THREE.MeshBasicMaterial({
      color: 0x5caab8,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._originOrangeMat = new LineMaterial({
      color: 0xf08a3c,
      linewidth: 2.5,
      worldUnits: false,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      resolution: this._resolution,
    });

    this._railDashedMat = new LineMaterial({
      color: 0x353c45,
      linewidth: 2.0,
      worldUnits: false,
      dashed: true,
      dashScale: 1.0,
      dashSize: 0.08,
      gapSize: 0.05,
      transparent: true,
      opacity: 0.82,
      depthTest: false,
      resolution: this._resolution,
    });

    this._faceFrame = this._createFaceFrameMesh();
    this.group.add(this._faceFrame);

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._hitOut = new THREE.Vector3();
    this._normalOut = new THREE.Vector3(0, 0, 1);
  }

  _createFaceFrameMesh() {
    // Marco fino casi invisible de 4 lados que solo aparece tenue mientras el lápiz dibuja
    const w = 3.2;
    const h = 2.4;
    const coords = [
      -w, -h, 0,  w, -h, 0,
       w, -h, 0,  w,  h, 0,
       w,  h, 0, -w,  h, 0,
      -w,  h, 0, -w, -h, 0,
    ];
    const geo = new LineSegmentsGeometry();
    geo.setPositions(coords);
    const frame = new LineSegments2(geo, this._faceBorderMat);
    frame.visible = false;
    frame.renderOrder = 1;
    return frame;
  }

  setResolution(w, h) {
    this._resolution.set(Math.max(1, w), Math.max(1, h));
    this._faceBorderMat.resolution.copy(this._resolution);
    this._originOrangeMat.resolution.copy(this._resolution);
    this._railDashedMat.resolution.copy(this._resolution);
  }

  setDarkMode(isDark) {
    this._isDark = Boolean(isDark);
    this._faceBorderMat.color.setHex(this._isDark ? 0xaab4c0 : 0x6a7885);
    this._railDashedMat.color.setHex(this._isDark ? 0xdde5ee : 0x353c45);
  }

  /**
   * Crea o actualiza silenciosamente la cara activa mirando a la cámara actual,
   * anclada en `anchorPoint3D` (por ejemplo, una esquina del dibujo existente).
   */
  alignFaceToView(camera, anchorPoint3D) {
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir).normalize();
    this.activeFaceNormal.copy(viewDir).negate();
    this.activeAnchor.copy(anchorPoint3D);
    this.activeFacePlane.setFromNormalAndCoplanarPoint(this.activeFaceNormal, this.activeAnchor);
    this.hasFace = true;

    // Orientar el marco tenue de referencia al plano de la cara
    this._faceFrame.position.copy(this.activeAnchor);
    this._faceFrame.lookAt(this.activeAnchor.clone().add(this.activeFaceNormal));
  }

  setDrawingActive(active) {
    this._drawingNow = Boolean(active);
    if (this._drawingNow && this.hasFace && !this.bendGuide) {
      this._faceFrame.visible = true;
      this._faceFadeAlpha = 0.24;
      this._faceBorderMat.opacity = this._faceFadeAlpha;
    }
  }

  /**
   * Desvanece suavemente los bordes tenues de la guía cuando se levanta el lápiz.
   */
  update(dt) {
    if (!this._drawingNow && this._faceFadeAlpha > 0.001) {
      this._faceFadeAlpha = Math.max(0, this._faceFadeAlpha - dt * 0.75);
      this._faceBorderMat.opacity = this._faceFadeAlpha;
      if (this._faceFadeAlpha <= 0.002) {
        this._faceFrame.visible = false;
      }
    }
  }

  // =========================================================================
  // MODO DOBLAR (BEND) BAJO DEMANDA — SOLO PARA FORMAS REDONDAS (PEZ/ÁRBOL/FAROL)
  // =========================================================================

  clearBendGuide() {
    if (this.bendGuide?.root) {
      this.bendGuide.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.group.remove(this.bendGuide.root);
    }
    this.bendGuide = null;
    this.bendMode = false;
  }

  setBendMode(active, originPoints = null, camera = null) {
    this.bendMode = Boolean(active);
    if (!this.bendMode) {
      // Al salir de doblar, ocultar rieles y línea naranja pero mantener la superficie si el usuario va a pintar encima
      if (this.bendGuide) {
        if (this.bendGuide.railsGroup) this.bendGuide.railsGroup.visible = false;
        if (this.bendGuide.originLine) this.bendGuide.originLine.visible = false;
      }
      return;
    }

    if (!this.bendGuide && originPoints && originPoints.length >= 2 && camera) {
      const extrudeDir = new THREE.Vector3();
      camera.getWorldDirection(extrudeDir).normalize();
      this._createBendableGuide(originPoints, extrudeDir, 3.2);
    } else if (this.bendGuide) {
      if (this.bendGuide.railsGroup) this.bendGuide.railsGroup.visible = true;
      if (this.bendGuide.originLine) this.bendGuide.originLine.visible = true;
    }
  }

  _createBendableGuide(rawPoints, extrudeDir, depth = 3.2) {
    this.clearBendGuide();
    this.bendMode = true;

    // Remuestrear curva base de origen limpia
    const curve = new THREE.CatmullRomCurve3(rawPoints);
    const pts = curve.getPoints(Math.min(24, Math.max(8, rawPoints.length)));
    const root = new THREE.Group();
    this.group.add(root);

    this.bendGuide = {
      root,
      surfaceMesh: null,
      originLine: null,
      railsGroup: null,
      originPoints: pts,
      extrudeDir: extrudeDir.clone().normalize(),
      depth,
      bendAmount: 0,
      bendAxis: new THREE.Vector3(0, 1, 0),
    };
    this._rebuildBendMesh();
  }

  /**
   * Dobla la guía activa a lo largo de la curva trazada por el usuario desde el borde naranja.
   */
  applyBendFromDrag(deltaYNorm) {
    if (!this.bendGuide) return;
    this.bendGuide.bendAmount = THREE.MathUtils.clamp(this.bendGuide.bendAmount + deltaYNorm * 2.2, -1.6, 1.6);
    this._rebuildBendMesh();
  }

  _evalBendOffset(v, depth, extrudeDir, bendAmount, bendNormal) {
    // Extrusión reglada cuando bendAmount == 0, y arco suave cuadrático al doblar desde v=0 (borde naranja)
    const dist = v * depth;
    const bendDisp = v * v * bendAmount * depth * 0.45;
    return new THREE.Vector3()
      .addScaledVector(extrudeDir, dist)
      .addScaledVector(bendNormal, bendDisp);
  }

  _rebuildBendMesh() {
    const bg = this.bendGuide;
    if (!bg) return;
    while (bg.root.children.length > 0) {
      const c = bg.root.children[0];
      c.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      bg.root.remove(c);
    }

    const pts = bg.originPoints;
    const uCount = pts.length;
    const vCount = DEPTH_SEGMENTS + 1;
    const bendNormal = new THREE.Vector3(0, 1, 0);
    if (Math.abs(bg.extrudeDir.y) > 0.9) bendNormal.set(1, 0, 0);
    const side = new THREE.Vector3().crossVectors(bg.extrudeDir, bendNormal).normalize();
    bendNormal.crossVectors(side, bg.extrudeDir).normalize();

    const positions = new Float32Array(uCount * vCount * 3);
    const uvs = new Float32Array(uCount * vCount * 2);
    const indices = [];

    for (let iu = 0; iu < uCount; iu++) {
      const p0 = pts[iu];
      const u = iu / Math.max(1, uCount - 1);
      for (let iv = 0; iv < vCount; iv++) {
        const v = iv / DEPTH_SEGMENTS;
        const off = this._evalBendOffset(v, bg.depth, bg.extrudeDir, bg.bendAmount, bendNormal);
        const idx = iu * vCount + iv;
        positions[idx * 3] = p0.x + off.x;
        positions[idx * 3 + 1] = p0.y + off.y;
        positions[idx * 3 + 2] = p0.z + off.z;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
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

    const surfaceMesh = new THREE.Mesh(surfGeo, this._bendSurfaceMat);
    surfaceMesh.renderOrder = 1;
    bg.root.add(surfaceMesh);
    bg.surfaceMesh = surfaceMesh;

    // Borde de origen naranja (solo visible en modo Doblar)
    const originCoords = [];
    for (const p of pts) originCoords.push(p.x, p.y, p.z);
    const originGeo = new LineGeometry();
    originGeo.setPositions(originCoords);
    const originLine = new Line2(originGeo, this._originOrangeMat);
    originLine.computeLineDistances();
    originLine.renderOrder = 4;
    originLine.visible = this.bendMode;
    bg.root.add(originLine);
    bg.originLine = originLine;

    // Rieles punteados que se curvan con la guía (solo visibles en modo Doblar)
    const railsGroup = new THREE.Group();
    const railCoords = [];
    const railIndices = [0, Math.floor((uCount - 1) * 0.5), uCount - 1];
    for (const iu of railIndices) {
      const p0 = pts[iu];
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        const oA = this._evalBendOffset(iv / DEPTH_SEGMENTS, bg.depth, bg.extrudeDir, bg.bendAmount, bendNormal);
        const oB = this._evalBendOffset((iv + 1) / DEPTH_SEGMENTS, bg.depth, bg.extrudeDir, bg.bendAmount, bendNormal);
        railCoords.push(p0.x + oA.x, p0.y + oA.y, p0.z + oA.z, p0.x + oB.x, p0.y + oB.y, p0.z + oB.z);
      }
    }
    const segGeo = new LineSegmentsGeometry();
    segGeo.setPositions(railCoords);
    const railLines = new LineSegments2(segGeo, this._railDashedMat);
    railLines.computeLineDistances();
    railLines.renderOrder = 5;
    railsGroup.add(railLines);
    railsGroup.visible = this.bendMode;
    bg.root.add(railsGroup);
    bg.railsGroup = railsGroup;
  }

  /**
   * Proyecta el puntero sobre la guía doblada (si existe) o sobre la cara activa invisible.
   */
  projectScreenToActiveFace(x, y, viewW, viewH, camera, fallbackPivot) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    // 1) Si hay guía doblada activa, proyectar sobre su superficie curva
    if (this.bendGuide?.surfaceMesh) {
      const hits = this._raycaster.intersectObject(this.bendGuide.surfaceMesh, false);
      if (hits.length > 0) {
        const hit = hits[0];
        this._hitOut.copy(hit.point);
        if (hit.face) {
          this._normalOut.copy(hit.face.normal).transformDirection(this.bendGuide.surfaceMesh.matrixWorld).normalize();
          this._hitOut.addScaledVector(this._normalOut, 0.008);
        } else {
          camera.getWorldDirection(this._normalOut).negate();
        }
        return { point: this._hitOut.clone(), normal: this._normalOut.clone(), onBendGuide: true };
      }
    }

    // 2) Proyectar sobre el plano de la cara activa (si no hay cara aún, crearla frente a vista)
    if (!this.hasFace) {
      this.alignFaceToView(camera, fallbackPivot);
    }
    if (this._raycaster.ray.intersectPlane(this.activeFacePlane, this._hitOut)) {
      return { point: this._hitOut.clone(), normal: this.activeFaceNormal.clone(), onBendGuide: false };
    }
    return null;
  }
}
