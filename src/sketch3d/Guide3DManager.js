import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * Guía 3D fiel a Feather 3D (Sketchsoft):
 * - Ciclo de 2 pasos:
 *   1) Sin guía activa: el primer trazo del usuario se extruye perpendicular a su vista
 *      formando una hoja 3D translúcida con cuadrícula de secciones y borde de origen naranja.
 *   2) Con guía activa: la hoja queda FIJA en el espacio 3D aunque el usuario orbite o haga zoom.
 *      Todos los trazos se proyectan sobre ambas caras de esa hoja 3D.
 * - Controles fieles a Feather:
 *   - Cerrar guía (×) para crear la siguiente desde otro ángulo (deshacible).
 *   - Ajustar opacidad de la guía (0%–70%) deslizando el botón × a los lados.
 *   - Guardar guía deslizando × hacia arriba.
 *   - Doblar (Bend) desde la línea naranja para formas curvas/orgánicas.
 */

const DEPTH_SEGMENTS = 10;
const GUIDE_DEPTH = 9.0;

export class Guide3DManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Feather_3DGuide';
    this.scene.add(this.group);

    this.activeGuide = null; // { id, root, surfaceMesh, gridLines, originLine, originPoints, extrudeDir, depth, bendAmount, opacity }
    this.savedGuides = [];
    this._nextGuideId = 1;
    this.guideOpacity = 0.22; // Opacidad translúcida por defecto (0 a 0.70)

    this._isDark = false;
    this._resolution = new THREE.Vector2(window.innerWidth || 1280, window.innerHeight || 720);

    // Materiales de la hoja 3D translúcida + líneas de sección + borde naranja de origen
    this._surfaceMat = new THREE.MeshBasicMaterial({
      color: 0x56a3b8,
      transparent: true,
      opacity: this.guideOpacity,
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
    this._tempHit = new THREE.Vector3();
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
  }

  setOpacity(alpha) {
    this.guideOpacity = THREE.MathUtils.clamp(alpha, 0, 0.68);
    this._surfaceMat.opacity = this.guideOpacity;
    this._gridMat.opacity = this.guideOpacity <= 0.01 ? 0.08 : Math.min(0.6, this.guideOpacity * 1.55);
    this._originOrangeMat.opacity = this.guideOpacity <= 0.01 ? 0.35 : 0.95;
  }

  /**
   * Paso 1 de Feather 3D: crea una Guía 3D extruyendo un trazo 2D perpendicular a la cámara.
   * Si el trazo es recto -> hoja plana (pared/techo/piso). Si es curvo -> hoja curva.
   */
  createGuideFromScreenPoints(pts2D, viewW, viewH, camera, anchor3D) {
    if (!pts2D || pts2D.length < 2) return null;

    // Proyectar los puntos 2D sobre un plano perpendicular a la cámara pasando por anchor3D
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

    // Remuestrear limpiamente para obtener una malla subdividida ligera (apta para UHD 620)
    const curve = new THREE.CatmullRomCurve3(pts3D);
    const uSamples = Math.min(28, Math.max(6, pts3D.length));
    const sampled = curve.getPoints(uSamples);

    const guide = {
      id: this._nextGuideId++,
      root: new THREE.Group(),
      surfaceMesh: null,
      gridLines: null,
      originLine: null,
      originPoints: sampled,
      extrudeDir: camForward.clone(),
      depth: GUIDE_DEPTH,
      bendAmount: 0,
    };

    this._setActiveGuideObject(guide);
    this._rebuildGuideMesh(guide);
    return guide;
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

  /**
   * Restaura una guía previa (para Deshacer / Rehacer o cargar guía guardada).
   */
  restoreGuide(guide) {
    if (!guide) {
      this._setActiveGuideObject(null);
      return;
    }
    this._setActiveGuideObject(guide);
  }

  /**
   * Cierra la Guía 3D activa (botón × de Feather) y devuelve el objeto para poder deshacer.
   */
  closeGuide() {
    if (!this.activeGuide) return null;
    const prev = this.activeGuide;
    if (prev.root.parent === this.group) {
      this.group.remove(prev.root);
    }
    this.activeGuide = null;
    return prev;
  }

  /**
   * Guarda una copia de la Guía 3D actual en la lista de guías guardadas (deslizar × hacia arriba).
   */
  saveCurrentGuide() {
    if (!this.activeGuide) return null;
    const g = this.activeGuide;
    const saved = {
      id: this._nextGuideId++,
      originPoints: g.originPoints.map((p) => p.clone()),
      extrudeDir: g.extrudeDir.clone(),
      depth: g.depth,
      bendAmount: g.bendAmount,
    };
    this.savedGuides.push(saved);
    return saved;
  }

  /**
   * Dobla la Guía 3D activa desde la línea naranja de origen.
   */
  applyBendFromDrag(deltaYNorm) {
    if (!this.activeGuide) return;
    this.activeGuide.bendAmount = THREE.MathUtils.clamp(
      this.activeGuide.bendAmount + deltaYNorm * 2.0,
      -1.5,
      1.5
    );
    this._rebuildGuideMesh(this.activeGuide);
  }

  _evalSurfaceOffset(vNorm, depth, extrudeDir, bendAmount, bendNormal) {
    // vNorm en [-0.35, +0.65] -> la línea naranja queda justo donde el usuario trazó (vNorm = 0)
    const dist = vNorm * depth;
    const bendDisp = vNorm * vNorm * Math.sign(vNorm || 1) * bendAmount * depth * 0.35;
    return new THREE.Vector3()
      .addScaledVector(extrudeDir, dist)
      .addScaledVector(bendNormal, bendDisp);
  }

  _rebuildGuideMesh(guide) {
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
        const vNorm = -0.35 + vFrac; // rango [-0.35, +0.65]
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

    // Líneas de sección en cuadrícula suave sobre la hoja 3D (idénticas a Feather 3D)
    const segCoords = [];
    const uStep = Math.max(1, Math.floor((uCount - 1) / 6));
    for (let iu = 0; iu < uCount; iu += uStep) {
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        segCoords.push(...gridPoint(iu, iv), ...gridPoint(iu, iv + 1));
      }
    }
    // Asegurar borde final en u
    if ((uCount - 1) % uStep !== 0) {
      for (let iv = 0; iv < DEPTH_SEGMENTS; iv++) {
        segCoords.push(...gridPoint(uCount - 1, iv), ...gridPoint(uCount - 1, iv + 1));
      }
    }
    // Secciones transversales en v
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

    // Línea de origen NARANJA justo sobre el perfil trazado por el usuario (vNorm = 0)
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
   * Proyecta un punto 2D de pantalla sobre la Guía 3D activa (funciona en ambas caras y en guías curvas).
   */
  projectScreenToGuide(x, y, viewW, viewH, camera) {
    if (!this.activeGuide?.surfaceMesh) return null;
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    const hits = this._raycaster.intersectObject(this.activeGuide.surfaceMesh, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const normal = hit.face
      ? hit.face.normal.clone().transformDirection(this.activeGuide.surfaceMesh.matrixWorld).normalize()
      : new THREE.Vector3(0, 0, 1);

    // Orientar la normal hacia la cámara para que la cinta se vea bien desde ambos lados
    const toCam = camera.position.clone().sub(hit.point);
    if (normal.dot(toCam) < 0) normal.negate();

    // Pequeño offset (0.004m) para evitar z-fighting sobre la hoja translúcida
    const point = hit.point.clone().addScaledVector(normal, 0.004);
    return { point, normal };
  }

  clearAll() {
    if (this.activeGuide?.root) {
      this.activeGuide.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.group.remove(this.activeGuide.root);
    }
    this.activeGuide = null;
    this.savedGuides = [];
  }
}
