import * as THREE from 'three';

/**
 * Gestor de "3D Guide" (estilo Feather 3D) optimizado para Surface Pro 6 (Intel UHD 620).
 * Nivel v1 implementado:
 * - Guía 3D extruida a partir del primer trazo del usuario (curva -> lienzo curvo en el espacio).
 * - Guías primitivas en 1 toque: Esfera, Cilindro, Cono, Aro (Toro) y Planos auxiliares (Frente/Lado/Arriba).
 * - Raycast sobre la guía activa para que todos los trazos se peguen a la forma sin flotar.
 * - Rotación, escala y visibilidad rápida de la guía.
 * (Nota: doblado/torsión libre de malla guía reservado para v2 tras validar 60 fps en UHD 620.)
 */

function createGuideGridTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(72, 168, 178, 0.14)';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(42, 134, 146, 0.42)';
  ctx.lineWidth = 1.5;
  const step = 32;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

export class Guide3DManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Sketch3D_Guides';
    this.scene.add(this.group);

    this.guides = []; // { id, kind, mesh }
    this.activeGuide = null;
    this.visible = true;
    this._nextId = 1;

    this._gridTex = createGuideGridTexture();
    this._guideMat = new THREE.MeshBasicMaterial({
      map: this._gridTex,
      color: 0x5ab8c4,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._fallbackPlane = new THREE.Plane();
    this._planeNormal = new THREE.Vector3();
    this._hitOut = new THREE.Vector3();
    this._normalOut = new THREE.Vector3(0, 0, 1);

    // Arrancar con un plano frontal suave listo para el primer trazo guía
    this.setPrimitiveGuide('plane_front');
  }

  _clearGuides() {
    for (const g of this.guides) {
      this.group.remove(g.mesh);
      g.mesh.geometry?.dispose?.();
    }
    this.guides = [];
    this.activeGuide = null;
  }

  setVisible(vis) {
    this.visible = Boolean(vis);
    this.group.visible = this.visible;
  }

  toggleVisible() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /**
   * Crea una guía 3D extruida a partir de una curva 3D dibujada por el usuario (flujo core de Feather 3D).
   */
  createExtrudedGuideFromPoints(points3D, { height = 4.2, extrudeDir = new THREE.Vector3(0, 1, 0) } = {}) {
    if (!points3D || points3D.length < 2) return null;

    const curve = new THREE.CatmullRomCurve3(points3D);
    const segs = Math.min(48, Math.max(12, points3D.length * 2));
    const sampled = curve.getPoints(segs);
    const dir = extrudeDir.clone().normalize();
    const halfH = height * 0.5;

    const positions = new Float32Array((segs + 1) * 2 * 3);
    const uvs = new Float32Array((segs + 1) * 2 * 2);
    const indices = [];

    for (let i = 0; i <= segs; i++) {
      const p = sampled[i];
      const u = i / segs;
      const baseV = i * 2;

      // Borde inferior
      positions[baseV * 3] = p.x - dir.x * halfH;
      positions[baseV * 3 + 1] = p.y - dir.y * halfH;
      positions[baseV * 3 + 2] = p.z - dir.z * halfH;
      uvs[baseV * 2] = u * 2.5;
      uvs[baseV * 2 + 1] = 0;

      // Borde superior
      positions[(baseV + 1) * 3] = p.x + dir.x * halfH;
      positions[(baseV + 1) * 3 + 1] = p.y + dir.y * halfH;
      positions[(baseV + 1) * 3 + 2] = p.z + dir.z * halfH;
      uvs[(baseV + 1) * 2] = u * 2.5;
      uvs[(baseV + 1) * 2 + 1] = 1.5;

      if (i < segs) {
        const a = baseV;
        const b = baseV + 1;
        const c = baseV + 2;
        const d = baseV + 3;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    this._clearGuides();
    const mesh = new THREE.Mesh(geo, this._guideMat);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    const entry = { id: this._nextId++, kind: 'extruded', mesh };
    this.guides.push(entry);
    this.activeGuide = entry;
    this.setVisible(true);
    return entry;
  }

  /**
   * Crea una guía primitiva en 1 toque: 'plane_front' | 'plane_side' | 'plane_top' | 'sphere' | 'cylinder' | 'cone' | 'torus'
   */
  setPrimitiveGuide(kind = 'plane_front', center = new THREE.Vector3(0, 1.8, 0)) {
    this._clearGuides();
    let geo = null;
    const pos = center.clone();
    const rot = new THREE.Euler();

    if (kind === 'plane_front') {
      geo = new THREE.PlaneGeometry(7.5, 5.5, 1, 1);
    } else if (kind === 'plane_side') {
      geo = new THREE.PlaneGeometry(7.5, 5.5, 1, 1);
      rot.y = Math.PI * 0.5;
    } else if (kind === 'plane_top') {
      geo = new THREE.PlaneGeometry(7.5, 7.5, 1, 1);
      rot.x = -Math.PI * 0.5;
      pos.y = 0.02;
    } else if (kind === 'sphere') {
      geo = new THREE.SphereGeometry(2.1, 28, 20);
    } else if (kind === 'cylinder') {
      geo = new THREE.CylinderGeometry(1.5, 1.5, 4.2, 28, 1, true);
    } else if (kind === 'cone') {
      geo = new THREE.ConeGeometry(2.2, 3.8, 28, 1, true);
    } else if (kind === 'torus') {
      geo = new THREE.TorusGeometry(1.9, 0.65, 16, 36);
    } else {
      geo = new THREE.PlaneGeometry(7.5, 5.5, 1, 1);
    }

    const mesh = new THREE.Mesh(geo, this._guideMat);
    mesh.position.copy(pos);
    mesh.rotation.copy(rot);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    const entry = { id: this._nextId++, kind, mesh };
    this.guides.push(entry);
    this.activeGuide = entry;
    this.setVisible(true);
    return entry;
  }

  rotateActiveGuideY(deg = 15) {
    if (!this.activeGuide?.mesh) return;
    this.activeGuide.mesh.rotation.y += THREE.MathUtils.degToRad(deg);
  }

  scaleActiveGuide(factor = 1.1) {
    if (!this.activeGuide?.mesh) return;
    const s = THREE.MathUtils.clamp(this.activeGuide.mesh.scale.x * factor, 0.3, 4.0);
    this.activeGuide.mesh.scale.setScalar(s);
  }

  /**
   * Proyecta un punto de pantalla (x, y en CSS px) sobre la Guía 3D activa.
   * Si la guía está oculta o el rayo no la golpea, cae limpiamente a un plano frente a cámara
   * pasando por `pivot`, garantizando que nunca falle el dibujo.
   */
  projectScreenToGuide(x, y, viewW, viewH, camera, pivot, { forceFloorOrView = false } = {}) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    if (!forceFloorOrView && this.visible && this.activeGuide?.mesh) {
      const hits = this._raycaster.intersectObject(this.activeGuide.mesh, false);
      if (hits.length > 0) {
        const hit = hits[0];
        this._hitOut.copy(hit.point);
        if (hit.face) {
          this._normalOut.copy(hit.face.normal).transformDirection(this.activeGuide.mesh.matrixWorld).normalize();
          // Desplazar 0.008m hacia cámara para evitar z-fighting sobre la guía
          this._hitOut.addScaledVector(this._normalOut, 0.008);
        } else {
          camera.getWorldDirection(this._normalOut).negate();
        }
        return { point: this._hitOut.clone(), normal: this._normalOut.clone(), hitGuide: true };
      }
    }

    // Fallback al plano perpendicular a la cámara pasando por pivot (o piso si es trazo guía)
    if (forceFloorOrView) {
      this._fallbackPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0.02, 0));
      const hitFloor = this._raycaster.ray.intersectPlane(this._fallbackPlane, this._hitOut);
      if (hitFloor && this._hitOut.length() < 40) {
        return { point: this._hitOut.clone(), normal: new THREE.Vector3(0, 1, 0), hitGuide: false };
      }
    }

    camera.getWorldDirection(this._planeNormal).negate();
    this._fallbackPlane.setFromNormalAndCoplanarPoint(this._planeNormal, pivot);
    if (this._raycaster.ray.intersectPlane(this._fallbackPlane, this._hitOut)) {
      return { point: this._hitOut.clone(), normal: this._planeNormal.clone(), hitGuide: false };
    }
    return null;
  }
}
