/**
 * Gestor de planos de dibujo 3D ("Hojas") para Acuarela 3D.
 * - Cada hoja es un plano real en el espacio 3D (Frontal, Lateral, Superior o Personalizado).
 * - Genera guías visuales perfectamente rectas y uniformes por sistema (nunca a mano alzada).
 * - Solo muestra la guía sutil del plano activo; las hojas inactivas no estorban la vista.
 * - Soporta desplazamiento en profundidad, inclinación (ej. techos), duplicado, espejado y orden de capas.
 */
import * as THREE from 'three';

const DEFAULT_PLANE_SIZE = 7.0; // metros/unidades visuales de la hoja guía
const GRID_DIVISIONS = 14;

export class DrawingPlaneManager {
  constructor(scene) {
    this.scene = scene;
    this.planes = [];
    this.activePlaneId = null;
    this._nextId = 1;
    this._darkMode = false;

    // Grupo contenedor para todas las hojas y sus dibujos
    this.artworkRoot = new THREE.Group();
    this.artworkRoot.name = 'AcuarelaArtworkRoot';
    this.scene.add(this.artworkRoot);

    // Guía visual del plano activo (única, reutilizada, líneas 100% rectas y uniformes)
    this.guideGroup = new THREE.Group();
    this.guideGroup.name = 'ActivePlaneGuide';
    this.guideVisible = true;
    this._buildGuideVisual();
    this.scene.add(this.guideGroup);

    // Temporales reutilizables (sin alocaciones en pointermove)
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._mathPlane = new THREE.Plane();
    this._hitPoint = new THREE.Vector3();
    this._deltaVec = new THREE.Vector3();
    this._tmpMat = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
  }

  /**
   * Construye la guía visual del plano activo:
   * - Lámina translúcida ultra sutil (4% opacidad) para percibir la hoja en el espacio.
   * - Borde limpio y uniforme.
   * - Cuadrícula interna perfectamente recta generada por sistema.
   */
  _buildGuideVisual() {
    const half = DEFAULT_PLANE_SIZE * 0.5;

    // 1. Papel translúcido muy sutil
    const sheetGeo = new THREE.PlaneGeometry(DEFAULT_PLANE_SIZE, DEFAULT_PLANE_SIZE);
    this._sheetMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.045,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._sheetMesh = new THREE.Mesh(sheetGeo, this._sheetMat);
    this._sheetMesh.renderOrder = -20;
    this.guideGroup.add(this._sheetMesh);

    // 2. Cuadrícula recta uniforme sobre el plano (XY local)
    const gridPos = [];
    const step = DEFAULT_PLANE_SIZE / GRID_DIVISIONS;
    for (let i = 0; i <= GRID_DIVISIONS; i++) {
      const p = -half + i * step;
      // Saltar el borde exterior porque va con color propio más marcado
      if (i === 0 || i === GRID_DIVISIONS) continue;
      // Línea vertical
      gridPos.push(p, -half, 0, p, half, 0);
      // Línea horizontal
      gridPos.push(-half, p, 0, half, p, 0);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
    this._gridMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this._gridLines = new THREE.LineSegments(gridGeo, this._gridMat);
    this._gridLines.renderOrder = -19;
    this.guideGroup.add(this._gridLines);

    // 3. Ejes centrales sutiles (cruz guía al centro de la hoja)
    const crossGeo = new THREE.BufferGeometry();
    crossGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -half, 0, 0, half, 0, 0,
      0, -half, 0, 0, half, 0,
    ], 3));
    this._crossMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this._crossLines = new THREE.LineSegments(crossGeo, this._crossMat);
    this._crossLines.renderOrder = -18;
    this.guideGroup.add(this._crossLines);

    // 4. Marco exterior nítido
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -half, -half, 0, half, -half, 0,
      half, -half, 0, half, half, 0,
      half, half, 0, -half, half, 0,
      -half, half, 0, -half, -half, 0,
    ], 3));
    this._borderMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this._borderLines = new THREE.LineSegments(borderGeo, this._borderMat);
    this._borderLines.renderOrder = -17;
    this.guideGroup.add(this._borderLines);
  }

  setDarkMode(isDark) {
    this._darkMode = Boolean(isDark);
    const col = this._darkMode ? 0x60a5fa : 0x2563eb;
    this._sheetMat.color.setHex(col);
    this._gridMat.color.setHex(col);
    this._crossMat.color.setHex(col);
    this._borderMat.color.setHex(col);
  }

  setGuideVisible(visible) {
    this.guideVisible = Boolean(visible);
    this.guideGroup.visible = this.guideVisible && Boolean(this.getActivePlane());
  }

  /**
   * Crea una nueva hoja 3D con la orientación pedida.
   * @param {'front'|'side'|'top'|'custom'} orientation
   * @param {object} opts
   */
  createPlane(orientation = 'front', opts = {}) {
    const id = this._nextId++;
    const baseRight = new THREE.Vector3(1, 0, 0);
    const baseUp = new THREE.Vector3(0, 1, 0);
    const baseNormal = new THREE.Vector3(0, 0, 1);
    const baseOrigin = new THREE.Vector3(0, 1.8, 0);
    let labelPrefix = 'Frontal';

    if (orientation === 'side') {
      baseRight.set(0, 0, -1);
      baseUp.set(0, 1, 0);
      baseNormal.set(1, 0, 0);
      baseOrigin.set(0, 1.8, 0);
      labelPrefix = 'Lateral';
    } else if (orientation === 'top') {
      baseRight.set(1, 0, 0);
      baseUp.set(0, 0, -1);
      baseNormal.set(0, 1, 0);
      baseOrigin.set(0, 0.04, 0);
      labelPrefix = 'Superior';
    } else if (orientation === 'custom' && opts.camera) {
      // Crear hoja mirando de frente a la cámara actual, pasando por el objetivo
      const camDir = new THREE.Vector3();
      opts.camera.getWorldDirection(camDir);
      baseNormal.copy(camDir).negate().normalize();
      baseUp.copy(opts.camera.up).normalize();
      baseRight.crossVectors(baseUp, baseNormal).normalize();
      if (baseRight.lengthSq() < 1e-4) {
        baseRight.set(1, 0, 0);
      }
      baseUp.crossVectors(baseNormal, baseRight).normalize();
      if (opts.target) {
        baseOrigin.copy(opts.target);
      }
      labelPrefix = 'Libre';
    }

    if (opts.right) baseRight.copy(opts.right).normalize();
    if (opts.up) baseUp.copy(opts.up).normalize();
    if (opts.normal) baseNormal.copy(opts.normal).normalize();
    if (opts.baseOrigin) baseOrigin.copy(opts.baseOrigin);

    const sameKindCount = this.planes.filter((p) => p.orientation === orientation).length + 1;
    const name = opts.name || `${labelPrefix} ${sameKindCount}`;
    const offset = typeof opts.offset === 'number' ? opts.offset : 0;
    const tiltDeg = typeof opts.tiltDeg === 'number' ? opts.tiltDeg : 0;

    const group = new THREE.Group();
    group.name = `Hoja_${id}_${name}`;
    this.artworkRoot.add(group);

    const plane = {
      id,
      name,
      orientation,
      baseOrigin,
      baseRight,
      baseUp,
      baseNormal,
      // Vectores efectivos (incluyen inclinación tiltDeg)
      origin: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      offset,
      tiltDeg,
      layerOrder: this.planes.length,
      visible: true,
      group,
      items: [], // { id, type: 'stroke'|'wash', mesh, data }
    };

    this._recomputePlaneBasis(plane);
    this.planes.push(plane);
    this.setActivePlane(plane.id);
    this._syncLayerOrders();
    return plane;
  }

  /**
   * Recalcula posición y orientación de la hoja a partir de su base + desplazamiento + inclinación.
   */
  _recomputePlaneBasis(plane) {
    plane.right.copy(plane.baseRight);
    plane.up.copy(plane.baseUp);
    plane.normal.copy(plane.baseNormal);

    // Aplicar inclinación alrededor del eje horizontal de la hoja (ideal para techos o parabrisas)
    if (Math.abs(plane.tiltDeg) > 0.01) {
      const rad = THREE.MathUtils.degToRad(plane.tiltDeg);
      this._tmpQuat.setFromAxisAngle(plane.right, rad);
      plane.up.applyQuaternion(this._tmpQuat).normalize();
      plane.normal.applyQuaternion(this._tmpQuat).normalize();
    }

    plane.origin.copy(plane.baseOrigin).addScaledVector(plane.baseNormal, plane.offset);

    // Actualizar transformación del grupo 3D de la hoja para que todos sus trazos se muevan juntos
    this._tmpMat.makeBasis(plane.right, plane.up, plane.normal);
    plane.group.position.copy(plane.origin);
    plane.group.quaternion.setFromRotationMatrix(this._tmpMat);
    plane.group.visible = plane.visible;

    if (plane.id === this.activePlaneId) {
      this._syncGuideTransform(plane);
    }
  }

  _syncGuideTransform(plane) {
    if (!plane) {
      this.guideGroup.visible = false;
      return;
    }
    this._tmpMat.makeBasis(plane.right, plane.up, plane.normal);
    this.guideGroup.position.copy(plane.origin);
    this.guideGroup.quaternion.setFromRotationMatrix(this._tmpMat);
    this.guideGroup.visible = this.guideVisible && plane.visible;
  }

  getActivePlane() {
    return this.planes.find((p) => p.id === this.activePlaneId) || null;
  }

  getPlaneById(id) {
    return this.planes.find((p) => p.id === id) || null;
  }

  setActivePlane(id) {
    const target = this.getPlaneById(id);
    if (!target) return null;
    this.activePlaneId = target.id;
    this._syncGuideTransform(target);
    return target;
  }

  /**
   * Cambia rápido a un plano de orientación dada: si ya existe uno con esa orientación
   * y no se pide crear nuevo, lo activa; si no existe, lo crea automáticamente.
   */
  switchOrCreateOrientation(orientation, opts = {}) {
    if (!opts.forceNew && orientation !== 'custom') {
      const existing = [...this.planes].reverse().find((p) => p.orientation === orientation);
      if (existing) {
        return this.setActivePlane(existing.id);
      }
    }
    return this.createPlane(orientation, opts);
  }

  setPlaneOffset(id, offset) {
    const plane = this.getPlaneById(id);
    if (!plane) return;
    plane.offset = Math.max(-5, Math.min(5, Number(offset) || 0));
    this._recomputePlaneBasis(plane);
  }

  setPlaneTilt(id, tiltDeg) {
    const plane = this.getPlaneById(id);
    if (!plane) return;
    plane.tiltDeg = Math.max(-75, Math.min(75, Number(tiltDeg) || 0));
    this._recomputePlaneBasis(plane);
  }

  setPlaneVisible(id, visible) {
    const plane = this.getPlaneById(id);
    if (!plane) return;
    plane.visible = Boolean(visible);
    plane.group.visible = plane.visible;
    if (plane.id === this.activePlaneId) {
      this._syncGuideTransform(plane);
    }
  }

  renamePlane(id, newName) {
    const plane = this.getPlaneById(id);
    if (!plane) return;
    const clean = String(newName || '').trim();
    if (clean) plane.name = clean;
  }

  /**
   * Mueve una hoja arriba o abajo en el orden de pintado (atrás -> adelante).
   * @param {number} id
   * @param {-1|1} delta  +1 sube (pinta más adelante), -1 baja (pinta más atrás)
   */
  movePlaneOrder(id, delta) {
    const idx = this.planes.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= this.planes.length) return false;
    const [moved] = this.planes.splice(idx, 1);
    this.planes.splice(nextIdx, 0, moved);
    this._syncLayerOrders();
    return true;
  }

  /**
   * Sincroniza renderOrder de todas las hojas y sus elementos para que
   * la superposición de acuarelas respete el orden de atrás hacia adelante.
   */
  _syncLayerOrders() {
    this.planes.forEach((plane, index) => {
      plane.layerOrder = index;
      const baseOrder = index * 100;
      plane.items.forEach((item, itemIdx) => {
        if (!item.mesh) return;
        // Las manchas de acuarela van primero y la tinta siempre por encima
        const isInk = item.type === 'stroke';
        item.mesh.renderOrder = baseOrder + (isInk ? 50 : 10) + (itemIdx % 35);
      });
    });
  }

  /**
   * Proyecta un punto de pantalla (x, y en píxeles relativos al canvas)
   * exactamente sobre el plano activo. Devuelve coordenadas locales (u, v) y punto 3D.
   */
  projectScreenToActivePlane(clientX, clientY, canvasRect, camera, out = null) {
    const plane = this.getActivePlane();
    if (!plane || !canvasRect.width || !canvasRect.height) return null;

    this._ndc.x = (clientX / canvasRect.width) * 2 - 1;
    this._ndc.y = -(clientY / canvasRect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, camera);

    this._mathPlane.setFromNormalAndCoplanarPoint(plane.normal, plane.origin);
    const hit = this._raycaster.ray.intersectPlane(this._mathPlane, this._hitPoint);
    if (!hit) return null;

    // Limitar a un radio razonable para evitar proyecciones al infinito en ángulos rasantes
    this._deltaVec.subVectors(this._hitPoint, plane.origin);
    if (this._deltaVec.lengthSq() > 1600) return null;

    const u = this._deltaVec.dot(plane.right);
    const v = this._deltaVec.dot(plane.up);

    const res = out || { u: 0, v: 0, world: new THREE.Vector3() };
    res.u = u;
    res.v = v;
    if (res.world) res.world.copy(this._hitPoint);
    return res;
  }

  /**
   * Convierte coordenadas locales (u, v) de una hoja a punto 3D del mundo.
   */
  uvToWorld(plane, u, v, normalLift = 0, out = new THREE.Vector3()) {
    return out
      .copy(plane.origin)
      .addScaledVector(plane.right, u)
      .addScaledVector(plane.up, v)
      .addScaledVector(plane.normal, normalLift);
  }

  /**
   * Elimina una hoja completa y libera sus geometrías/texturas GPU.
   */
  deletePlane(id) {
    if (this.planes.length <= 1) return false; // Siempre mantener al menos 1 hoja
    const idx = this.planes.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const [removed] = this.planes.splice(idx, 1);

    removed.items.forEach((item) => this._disposeItem(item));
    this.artworkRoot.remove(removed.group);

    if (this.activePlaneId === id) {
      const fallback = this.planes[Math.max(0, idx - 1)] || this.planes[0];
      this.setActivePlane(fallback.id);
    }
    this._syncLayerOrders();
    return true;
  }

  _disposeItem(item) {
    if (!item?.mesh) return;
    if (item.mesh.geometry) item.mesh.geometry.dispose();
    const mat = item.mesh.material;
    if (mat) {
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  }
}
