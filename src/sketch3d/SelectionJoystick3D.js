import * as THREE from 'three';

/**
 * Joystick / Gizmo 3D liviano (X rojo, Y verde, Z azul) para mover trazos/superficies ya dibujados.
 * Totalmente separado de los Rieles de Guía:
 * - Rieles = dónde dibujar la siguiente cara.
 * - Joystick 3D = mover lo que ya dibujé.
 */
export class SelectionJoystick3D {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.scene.add(this.group);

    this.targetObject = null;
    this.handles = [];
    this.draggingAxis = null;
    this._dragPlane = new THREE.Plane();
    this._dragPrev = new THREE.Vector3();
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();

    this._buildAxes();
  }

  _buildAxes() {
    const axes = [
      { key: 'x', dir: new THREE.Vector3(1, 0, 0), color: 0xe05252 },
      { key: 'y', dir: new THREE.Vector3(0, 1, 0), color: 0x4db56b },
      { key: 'z', dir: new THREE.Vector3(0, 0, 1), color: 0x4b8fe0 },
    ];
    const len = 1.25;
    const up = new THREE.Vector3(0, 1, 0);

    for (const ax of axes) {
      const mat = new THREE.MeshBasicMaterial({ color: ax.color, depthTest: false });
      const shaftGeo = new THREE.CylinderGeometry(0.025, 0.025, len, 8);
      const tipGeo = new THREE.ConeGeometry(0.09, 0.24, 10);

      const quat = new THREE.Quaternion().setFromUnitVectors(up, ax.dir);

      const shaft = new THREE.Mesh(shaftGeo, mat);
      shaft.position.copy(ax.dir).multiplyScalar(len * 0.5);
      shaft.quaternion.copy(quat);
      shaft.renderOrder = 10;
      shaft.userData = { axis: ax.key, dir: ax.dir };
      this.group.add(shaft);

      const tip = new THREE.Mesh(tipGeo, mat);
      tip.position.copy(ax.dir).multiplyScalar(len + 0.1);
      tip.quaternion.copy(quat);
      tip.renderOrder = 10;
      tip.userData = { axis: ax.key, dir: ax.dir };
      this.group.add(tip);

      this.handles.push(shaft, tip);
    }
  }

  attach(object3D) {
    this.targetObject = object3D;
    if (!object3D) {
      this.group.visible = false;
      return;
    }
    const box = new THREE.Box3().setFromObject(object3D);
    const center = new THREE.Vector3();
    box.getCenter(center);
    this.group.position.copy(center);
    this.group.visible = true;
  }

  detach() {
    this.targetObject = null;
    this.draggingAxis = null;
    this.group.visible = false;
  }

  tryBeginDrag(x, y, viewW, viewH, camera) {
    if (!this.group.visible || !this.targetObject) return false;
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    const hits = this._raycaster.intersectObjects(this.handles, false);
    if (hits.length === 0) return false;

    const dir = hits[0].object.userData.dir.clone();
    this.draggingAxis = dir;

    // Plano que contiene el eje y mira lo más posible hacia la cámara
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const planeNorm = new THREE.Vector3().crossVectors(dir, camDir).cross(dir).normalize();
    if (planeNorm.lengthSq() < 1e-4) planeNorm.copy(camDir).negate();
    this._dragPlane.setFromNormalAndCoplanarPoint(planeNorm, this.group.position);
    this._raycaster.ray.intersectPlane(this._dragPlane, this._dragPrev);
    return true;
  }

  updateDrag(x, y, viewW, viewH, camera, onDelta) {
    if (!this.draggingAxis || !this.targetObject) return false;
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    const cur = new THREE.Vector3();
    if (!this._raycaster.ray.intersectPlane(this._dragPlane, cur)) return true;

    const rawDelta = cur.sub(this._dragPrev);
    const amount = rawDelta.dot(this.draggingAxis);
    const move = this.draggingAxis.clone().multiplyScalar(amount);
    this.targetObject.position.add(move);
    this.group.position.add(move);
    this._dragPrev.add(move);
    if (onDelta) onDelta(move);
    return true;
  }

  endDrag() {
    this.draggingAxis = null;
  }
}
