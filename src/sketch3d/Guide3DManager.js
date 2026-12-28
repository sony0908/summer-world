import * as THREE from 'three';

/**
 * Gestor de "3D Guide" con rieles de extrusión punteados (estilo Feather 3D):
 * - Al dibujar el primer trazo (sin guía activa), se extruye automáticamente a lo largo
 *   de la dirección de mirada (hacia el fondo) creando una superficie guía subdividida
 *   (N×M segmentos, lista para doblado/bend en v2) con relleno muy sutil (6-8% alpha).
 * - Borde de origen resaltado en NARANJA (#f08a3c) sobre el trazo original.
 * - Rieles punteados (LineDashedMaterial, depthTest: false) en extremos + esquinas clave,
 *   con puntas de flecha arrastrables para extender o acortar la profundidad en vivo.
 * - Solo la guía ACTIVA muestra rieles; las inactivas muestran contorno tenue o se ocultan.
 * - Snap magnético a rieles y esquinas para cerrar paredes y techos sin adivinar profundidad.
 */

const DEPTH_SEGMENTS = 6; // Subdivisión en profundidad para soportar bend en v2

/**
 * Detecta índices clave de una polilínea (extremos + esquinas donde el ángulo cambia > 28°).
 * Así un cuadrado genera rieles exactamente en sus 4 esquinas.
 */
function findKeyCornerIndices(pts) {
  if (pts.length <= 2) return pts.map((_, i) => i);
  const keys = [0];
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    v1.subVectors(pts[i], pts[i - 1]);
    v2.subVectors(pts[i + 1], pts[i]);
    if (v1.lengthSq() < 1e-5 || v2.lengthSq() < 1e-5) continue;
    v1.normalize();
    v2.normalize();
    const dot = THREE.MathUtils.clamp(v1.dot(v2), -1, 1);
    const angleDeg = THREE.MathUtils.radToDeg(Math.acos(dot));
    if (angleDeg > 28 && i - keys[keys.length - 1] >= 1) {
      keys.push(i);
    }
  }
  const last = pts.length - 1;
  if (keys[keys.length - 1] !== last) keys.push(last);

  // Si es una curva suave sin esquinas marcadas, añadir punto medio para referencia visual
  if (keys.length === 2 && pts.length >= 5) {
    keys.splice(1, 0, Math.floor(pts.length / 2));
  }
  // Limitar a máximo 8 rieles para mantener la vista ultra limpia
  if (keys.length > 8) {
    const reduced = [keys[0]];
    const step = (keys.length - 1) / 6;
    for (let k = 1; k < 6; k++) reduced.push(keys[Math.round(k * step)]);
    reduced.push(keys[keys.length - 1]);
    return reduced;
  }
  return keys;
}

const PRIMITIVE_LABELS = {
  plane_front: 'Plano Frente',
  plane_side: 'Plano Lado',
  plane_top: 'Plano Piso',
  sphere: 'Esfera',
  cylinder: 'Cilindro',
  cone: 'Cono',
  torus: 'Aro',
};

export class Guide3DManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Sketch3D_Guides';
    this.scene.add(this.group);

    this.guides = []; // { id, name, kind, root, surfaceMesh, railsGroup, originLine, arrowheads, originPoints, extrudeDir, depth, keyIndices, visible }
    this.activeGuideId = null;
    this.visible = true;
    this.isDark = false;
    this._nextId = 1;
    this._onChange = () => {};

    // Superficie guía casi invisible (6-8% alpha) para no estorbar el dibujo
    this._activeSurfaceMat = new THREE.MeshBasicMaterial({
      color: 0x5caab8,
      transparent: true,
      opacity: 0.075,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._inactiveSurfaceMat = new THREE.MeshBasicMaterial({
      color: 0x8c969a,
      transparent: true,
      opacity: 0.025,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Borde de origen naranja (marca desde dónde extruye/dobla la guía)
    this._originLineMat = new THREE.LineBasicMaterial({
      color: 0xf08a3c,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this._inactiveOriginMat = new THREE.LineBasicMaterial({
      color: 0x9aa0a6,
      transparent: true,
      opacity: 0.25,
      depthTest: true,
    });

    // Rieles punteados siempre visibles a través del objeto (solo guía activa)
    this._railLineMat = new THREE.LineDashedMaterial({
      color: 0x3b424c,
      dashSize: 0.16,
      gapSize: 0.11,
      transparent: true,
      opacity: 0.72,
      depthTest: false,
    });

    // Puntas de flecha arrastrables en los extremos de los rieles
    this._arrowMat = new THREE.MeshBasicMaterial({
      color: 0xf08a3c,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._fallbackPlane = new THREE.Plane();
    this._planeNormal = new THREE.Vector3();
    this._hitOut = new THREE.Vector3();
    this._normalOut = new THREE.Vector3(0, 0, 1);
  }

  setDarkMode(isDark) {
    this.isDark = Boolean(isDark);
    this._railLineMat.color.setHex(this.isDark ? 0xd8e0e8 : 0x333942);
    this._activeSurfaceMat.color.setHex(this.isDark ? 0x76cedc : 0x5caab8);
    this._activeSurfaceMat.opacity = this.isDark ? 0.09 : 0.075;
  }

  onChange(cb) {
    this._onChange = cb;
  }

  _emit() {
    this._onChange(this.guides, this.activeGuideId);
  }

  getActiveGuide() {
    return this.guides.find((g) => g.id === this.activeGuideId) || null;
  }

  deactivateGuide() {
    if (this.activeGuideId === null) return;
    this.activeGuideId = null;
    this._refreshVisuals();
    this._emit();
  }

  _refreshVisuals() {
    for (const g of this.guides) {
      const isActive = g.id === this.activeGuideId;
      const show = this.visible && g.visible;
      g.root.visible = show;
      if (g.surfaceMesh) {
        g.surfaceMesh.material = isActive ? this._activeSurfaceMat : this._inactiveSurfaceMat;
      }
      if (g.originLine) {
        g.originLine.material = isActive ? this._originLineMat : this._inactiveOriginMat;
      }
      // Regla estricta: SOLO la guía activa muestra rieles punteados y flechas
      if (g.railsGroup) {
        g.railsGroup.visible = show && isActive;
      }
    }
  }

  selectGuide(id) {
    if (!this.guides.some((g) => g.id === id)) return;
    this.activeGuideId = id;
    const g = this.getActiveGuide();
    if (g && !g.visible) g.visible = true;
    this._refreshVisuals();
    this._emit();
  }

  toggleGuideVisible(id) {
    const g = this.guides.find((x) => x.id === id);
    if (!g) return;
    g.visible = !g.visible;
    this._refreshVisuals();
    this._emit();
  }

  removeGuide(id) {
    const idx = this.guides.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const [removed] = this.guides.splice(idx, 1);
    this._disposeGuideRoot(removed.root);
    this.group.remove(removed.root);
    if (this.activeGuideId === id) {
      this.activeGuideId = this.guides[this.guides.length - 1]?.id ?? null;
    }
    this._refreshVisuals();
    this._emit();
  }

  clearAllGuides() {
    for (const g of this.guides) {
      this._disposeGuideRoot(g.root);
      this.group.remove(g.root);
    }
    this.guides = [];
    this.activeGuideId = null;
    this._emit();
  }

  _disposeGuideRoot(root) {
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
  }

  setVisible(vis) {
    this.visible = Boolean(vis);
    this.group.visible = this.visible;
    this._refreshVisuals();
    this._emit();
  }

  toggleVisible() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /**
   * Plano perpendicular a la cámara pasando por pivot + dirección de extrusión hacia el fondo.
   */
  getGuideDrawPlaneAndExtrudeDir(camera, pivot) {
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir).normalize();
    const planeNormal = viewDir.clone().negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, pivot);
    return { plane, extrudeDir: viewDir.clone() };
  }

  /**
   * Construye la malla subdividida + borde naranja + rieles punteados + puntas de flecha
   * para una guía extruida (reutilizable al cambiar depth arrastrando las flechas).
   */
  _rebuildExtrudedGeometry(entry) {
    // Limpiar hijos anteriores
    while (entry.root.children.length > 0) {
      const child = entry.root.children[0];
      this._disposeGuideRoot(child);
      entry.root.remove(child);
    }

    const pts = entry.originPoints;
    const dir = entry.extrudeDir;
    const depth = entry.depth;
    const uCount = pts.length;
    const vCount = DEPTH_SEGMENTS + 1;

    // 1) Malla subdividida (uCount × vCount) preparada para bend futuro en v2
    const positions = new Float32Array(uCount * vCount * 3);
    const uvs = new Float32Array(uCount * vCount * 2);
    const indices = [];

    for (let iu = 0; iu < uCount; iu++) {
      const baseP = pts[iu];
      const u = iu / Math.max(1, uCount - 1);
      for (let iv = 0; iv < vCount; iv++) {
        const v = iv / DEPTH_SEGMENTS;
        const idx = iu * vCount + iv;
        positions[idx * 3] = baseP.x + dir.x * (v * depth);
        positions[idx * 3 + 1] = baseP.y + dir.y * (v * depth);
        positions[idx * 3 + 2] = baseP.z + dir.z * (v * depth);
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

    const surfaceMesh = new THREE.Mesh(surfGeo, this._activeSurfaceMat);
    surfaceMesh.renderOrder = 1;
    entry.root.add(surfaceMesh);
    entry.surfaceMesh = surfaceMesh;

    // 2) Borde de origen resaltado en NARANJA (trazo inicial)
    const originGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const originLine = new THREE.Line(originGeo, this._originLineMat);
    originLine.renderOrder = 4;
    entry.root.add(originLine);
    entry.originLine = originLine;

    // 3) Rieles punteados + puntas de flecha en extremos y esquinas clave
    const railsGroup = new THREE.Group();
    const arrowheads = [];
    const railSegments = []; // [{ start, end }] para snap magnético

    const coneGeo = new THREE.ConeGeometry(0.11, 0.28, 10);
    const arrowQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );

    for (const kIdx of entry.keyIndices) {
      const startP = pts[kIdx].clone();
      const endP = startP.clone().addScaledVector(dir, depth);
      railSegments.push({ start: startP, end: endP });

      const rGeo = new THREE.BufferGeometry().setFromPoints([startP, endP]);
      const rLine = new THREE.Line(rGeo, this._railLineMat);
      rLine.computeLineDistances();
      rLine.renderOrder = 5;
      railsGroup.add(rLine);

      // Punta de flecha arrastrable en el extremo del riel
      const arrow = new THREE.Mesh(coneGeo.clone(), this._arrowMat);
      arrow.position.copy(endP);
      arrow.quaternion.copy(arrowQuat);
      arrow.userData = { guideId: entry.id, railStart: startP, isRailArrow: true };
      arrow.renderOrder = 6;
      railsGroup.add(arrow);
      arrowheads.push(arrow);
    }

    // Borde lejano punteado conectando los extremos de los rieles para delimitar la hoja
    const farPts = pts.map((p) => p.clone().addScaledVector(dir, depth));
    const farGeo = new THREE.BufferGeometry().setFromPoints(farPts);
    const farLine = new THREE.Line(farGeo, this._railLineMat);
    farLine.computeLineDistances();
    farLine.renderOrder = 5;
    railsGroup.add(farLine);

    entry.root.add(railsGroup);
    entry.railsGroup = railsGroup;
    entry.arrowheads = arrowheads;
    entry.railSegments = railSegments;
    entry.farPoints = farPts;
  }

  /**
   * Crea una nueva Guía 3D extruida desde un trazo del usuario (automático en el 1er trazo).
   */
  createExtrudedGuideFromPoints(points3D, { depth = 3.8, extrudeDir = new THREE.Vector3(0, 0, -1) } = {}) {
    if (!points3D || points3D.length < 2) return null;

    // Simplificar puntos redundantes manteniendo esquinas limpias
    const clean = [points3D[0].clone()];
    for (let i = 1; i < points3D.length; i++) {
      if (points3D[i].distanceTo(clean[clean.length - 1]) >= 0.14) {
        clean.push(points3D[i].clone());
      }
    }
    if (clean.length < 2) clean.push(points3D[points3D.length - 1].clone());

    const keyIndices = findKeyCornerIndices(clean);
    const root = new THREE.Group();
    this.group.add(root);

    const id = this._nextId++;
    const entry = {
      id,
      name: `Guía #${id} (Rieles)`,
      kind: 'extruded',
      root,
      surfaceMesh: null,
      originLine: null,
      railsGroup: null,
      arrowheads: [],
      railSegments: [],
      farPoints: [],
      originPoints: clean,
      extrudeDir: extrudeDir.clone().normalize(),
      depth,
      keyIndices,
      visible: true,
    };

    this._rebuildExtrudedGeometry(entry);
    this.guides.push(entry);
    this.activeGuideId = id;
    this.visible = true;
    this.group.visible = true;
    this._refreshVisuals();
    this._emit();
    return entry;
  }

  /**
   * Actualiza la profundidad de la guía activa en vivo (arrastrando una punta de flecha).
   */
  setActiveGuideDepth(newDepth) {
    const active = this.getActiveGuide();
    if (!active || active.kind !== 'extruded') return null;
    active.depth = THREE.MathUtils.clamp(Number(newDepth) || 3.8, 0.5, 16.0);
    this._rebuildExtrudedGeometry(active);
    this._refreshVisuals();
    return active.depth;
  }

  /**
   * Detecta si el puntero tocó una punta de flecha de un riel de la guía activa.
   */
  pickActiveRailArrow(x, y, viewW, viewH, camera) {
    const active = this.getActiveGuide();
    if (!active || !this.visible || !active.visible || !active.arrowheads?.length) return null;
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    const hits = this._raycaster.intersectObjects(active.arrowheads, false);
    if (hits.length > 0) {
      return {
        guide: active,
        arrow: hits[0].object,
        railStart: hits[0].object.userData.railStart,
        hitPoint: hits[0].point.clone(),
      };
    }
    return null;
  }

  /**
   * Calcula la nueva profundidad proyectando el puntero sobre el eje del riel arrastrado.
   */
  computeDepthFromDrag(x, y, viewW, viewH, camera, railStart, extrudeDir) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    const ray = this._raycaster.ray;
    // Punto más cercano entre el rayo de cámara y la recta (railStart + t * extrudeDir)
    const w0 = ray.origin.clone().sub(railStart);
    const a = ray.direction.dot(ray.direction);
    const b = ray.direction.dot(extrudeDir);
    const c = extrudeDir.dot(extrudeDir);
    const d = ray.direction.dot(w0);
    const e = extrudeDir.dot(w0);
    const denom = a * c - b * b;
    if (Math.abs(denom) < 1e-5) return null;
    const tRail = (a * e - b * d) / denom;
    return THREE.MathUtils.clamp(tRail, 0.5, 16.0);
  }

  /**
   * Snap magnético a esquinas y rieles de la guía activa (para cerrar esquinas limpiamente).
   * Devuelve { point, normal, screenX, screenY } si hay snap dentro del umbral en píxeles.
   */
  snapPointToActiveRails(worldPoint, viewW, viewH, camera, thresholdPx = 18) {
    const active = this.getActiveGuide();
    if (!active || !this.visible || !active.visible || !active.railSegments?.length) return null;

    const proj = new THREE.Vector3();
    const toScreen = (p) => {
      proj.copy(p).project(camera);
      return {
        sx: (proj.x * 0.5 + 0.5) * viewW,
        sy: (-proj.y * 0.5 + 0.5) * viewH,
      };
    };

    const targetScr = toScreen(worldPoint);
    let bestDistPx = thresholdPx;
    let bestPoint = null;
    let bestScr = null;

    const seg = new THREE.Line3();
    const closest = new THREE.Vector3();

    // 1) Prioridad a esquinas exactas (inicio y fin de cada riel)
    for (const r of active.railSegments) {
      for (const corner of [r.start, r.end]) {
        const s = toScreen(corner);
        const d = Math.hypot(s.sx - targetScr.sx, s.sy - targetScr.sy);
        if (d < bestDistPx) {
          bestDistPx = d;
          bestPoint = corner.clone();
          bestScr = s;
        }
      }
    }

    // 2) Si no tocó esquina exacta, probar snap sobre la línea del riel
    if (!bestPoint) {
      for (const r of active.railSegments) {
        seg.set(r.start, r.end);
        seg.closestPointToPoint(worldPoint, true, closest);
        const s = toScreen(closest);
        const d = Math.hypot(s.sx - targetScr.sx, s.sy - targetScr.sy);
        if (d < bestDistPx) {
          bestDistPx = d;
          bestPoint = closest.clone();
          bestScr = s;
        }
      }
    }

    if (!bestPoint) return null;
    return {
      point: bestPoint,
      screenX: bestScr.sx,
      screenY: bestScr.sy,
    };
  }

  /**
   * Añade una guía primitiva (Esfera, Cilindro, Cono, Aro, Planos) como ayuda opcional.
   */
  addPrimitiveGuide(kind = 'plane_front', center = new THREE.Vector3(0, 1.8, 0)) {
    let geo = null;
    const pos = center.clone();
    const rot = new THREE.Euler();

    if (kind === 'plane_front') {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 4, 4);
    } else if (kind === 'plane_side') {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 4, 4);
      rot.y = Math.PI * 0.5;
    } else if (kind === 'plane_top') {
      geo = new THREE.PlaneGeometry(7.0, 7.0, 4, 4);
      rot.x = -Math.PI * 0.5;
      pos.y = 0.02;
    } else if (kind === 'sphere') {
      geo = new THREE.SphereGeometry(2.0, 24, 18);
    } else if (kind === 'cylinder') {
      geo = new THREE.CylinderGeometry(1.4, 1.4, 4.0, 24, 2, true);
    } else if (kind === 'cone') {
      geo = new THREE.ConeGeometry(2.0, 3.6, 24, 2, true);
    } else if (kind === 'torus') {
      geo = new THREE.TorusGeometry(1.8, 0.6, 14, 32);
    } else {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 4, 4);
    }

    const root = new THREE.Group();
    root.position.copy(pos);
    root.rotation.copy(rot);

    const surfaceMesh = new THREE.Mesh(geo, this._activeSurfaceMat);
    surfaceMesh.renderOrder = 1;
    root.add(surfaceMesh);

    const wireGeo = new THREE.EdgesGeometry(geo);
    const originLine = new THREE.LineSegments(wireGeo, this._originLineMat);
    originLine.renderOrder = 4;
    root.add(originLine);

    this.group.add(root);

    const id = this._nextId++;
    const entry = {
      id,
      name: `Guía #${id} (${PRIMITIVE_LABELS[kind] || kind})`,
      kind,
      root,
      surfaceMesh,
      originLine,
      railsGroup: null,
      arrowheads: [],
      railSegments: [],
      visible: true,
    };
    this.guides.push(entry);
    this.activeGuideId = id;
    this.visible = true;
    this.group.visible = true;
    this._refreshVisuals();
    this._emit();
    return entry;
  }

  rotateActiveGuideY(deg = 15) {
    const active = this.getActiveGuide();
    if (!active?.root) return;
    active.root.rotation.y += THREE.MathUtils.degToRad(deg);
  }

  scaleActiveGuide(factor = 1.1) {
    const active = this.getActiveGuide();
    if (!active?.root) return;
    const s = THREE.MathUtils.clamp(active.root.scale.x * factor, 0.3, 4.0);
    active.root.scale.setScalar(s);
  }

  /**
   * Proyecta un punto de pantalla sobre la Guía 3D activa (prioridad absoluta sobre el fondo).
   * Devuelve también UV local de la guía para que trazos puedan seguir futuros bend/movimientos.
   */
  projectScreenToGuide(x, y, viewW, viewH, camera, pivot) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    const active = this.getActiveGuide();
    if (this.visible && active?.visible && active.surfaceMesh) {
      const hits = this._raycaster.intersectObject(active.surfaceMesh, false);
      if (hits.length > 0) {
        const hit = hits[0];
        this._hitOut.copy(hit.point);
        if (hit.face) {
          this._normalOut.copy(hit.face.normal).transformDirection(active.surfaceMesh.matrixWorld).normalize();
          this._hitOut.addScaledVector(this._normalOut, 0.008);
        } else {
          camera.getWorldDirection(this._normalOut).negate();
        }
        return {
          point: this._hitOut.clone(),
          normal: this._normalOut.clone(),
          uv: hit.uv ? [hit.uv.x, hit.uv.y] : null,
          guideId: active.id,
          hitGuide: true,
        };
      }
    }

    // Si no hay guía activa o el rayo está fuera de ella: plano perpendicular a la cámara
    camera.getWorldDirection(this._planeNormal).negate();
    this._fallbackPlane.setFromNormalAndCoplanarPoint(this._planeNormal, pivot);
    if (this._raycaster.ray.intersectPlane(this._fallbackPlane, this._hitOut)) {
      return {
        point: this._hitOut.clone(),
        normal: this._planeNormal.clone(),
        uv: null,
        guideId: null,
        hitGuide: false,
      };
    }
    return null;
  }

  projectScreenToPlane(x, y, viewW, viewH, camera, plane, pivot) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    if (this._raycaster.ray.intersectPlane(plane, this._hitOut)) {
      if (this._hitOut.distanceTo(pivot) <= 14) {
        return this._hitOut.clone();
      }
    }
    return null;
  }
}
