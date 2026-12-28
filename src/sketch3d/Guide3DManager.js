import * as THREE from 'three';

/**
 * Gestor de "3D Guide" (estilo Feather 3D) con soporte de múltiples guías:
 * - Guía extruida desde trazo: proyecta sobre un plano perpendicular a la cámara
 *   (o sobre el piso solo si miras desde arriba) para que jamás se estire hacia el horizonte.
 * - Múltiples guías coexistentes: la guía activa se resalta en turquesa y las demás quedan tenues.
 * - Selección, visibilidad individual, rotación, escala y borrado por guía.
 */

function createGuideGridTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(72, 168, 178, 0.14)';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(42, 134, 146, 0.48)';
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

    this.guides = []; // { id, name, kind, mesh, visible }
    this.activeGuideId = null;
    this.visible = true;
    this._nextId = 1;
    this._onChange = () => {};

    this._gridTex = createGuideGridTexture();
    this._activeMat = new THREE.MeshBasicMaterial({
      map: this._gridTex,
      color: 0x4b9aa6,
      transparent: true,
      opacity: 0.20,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._inactiveMat = new THREE.MeshBasicMaterial({
      map: this._gridTex,
      color: 0x8f9a9e,
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._fallbackPlane = new THREE.Plane();
    this._planeNormal = new THREE.Vector3();
    this._hitOut = new THREE.Vector3();
    this._normalOut = new THREE.Vector3(0, 0, 1);

    // Iniciar con 1 plano frontal limpio
    this.addPrimitiveGuide('plane_front');
  }

  setDarkMode(isDark) {
    this._activeMat.color.setHex(isDark ? 0x6ec7d4 : 0x4b9aa6);
    this._activeMat.opacity = isDark ? 0.24 : 0.20;
    this._inactiveMat.opacity = isDark ? 0.08 : 0.06;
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

  _refreshMaterials() {
    for (const g of this.guides) {
      g.mesh.material = g.id === this.activeGuideId ? this._activeMat : this._inactiveMat;
      g.mesh.visible = this.visible && g.visible;
    }
  }

  selectGuide(id) {
    if (!this.guides.some((g) => g.id === id)) return;
    this.activeGuideId = id;
    const g = this.getActiveGuide();
    if (g && !g.visible) g.visible = true;
    this._refreshMaterials();
    this._emit();
  }

  toggleGuideVisible(id) {
    const g = this.guides.find((x) => x.id === id);
    if (!g) return;
    g.visible = !g.visible;
    this._refreshMaterials();
    this._emit();
  }

  removeGuide(id) {
    const idx = this.guides.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const [removed] = this.guides.splice(idx, 1);
    this.group.remove(removed.mesh);
    removed.mesh.geometry?.dispose?.();

    if (this.activeGuideId === id) {
      this.activeGuideId = this.guides[this.guides.length - 1]?.id ?? null;
    }
    this._refreshMaterials();
    this._emit();
  }

  clearAllGuides() {
    for (const g of this.guides) {
      this.group.remove(g.mesh);
      g.mesh.geometry?.dispose?.();
    }
    this.guides = [];
    this.activeGuideId = null;
    this._emit();
  }

  setVisible(vis) {
    this.visible = Boolean(vis);
    this.group.visible = this.visible;
    this._refreshMaterials();
    this._emit();
  }

  toggleVisible() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /**
   * Proyecta un trazo de nueva Guía 3D sin jamás dispararlo al horizonte:
   * - Si la cámara mira desde arriba (|viewDir.y| > 0.72): proyecta sobre el piso (y = 0.02)
   *   y extruye verticalmente (+Y) como muros/planta.
   * - En cualquier otra vista (frente/lado/3/4): proyecta sobre un plano limpio perpendicular
   *   a la cámara pasando por `pivot`, y extruye en la dirección de profundidad de la cámara.
   */
  getGuideDrawPlaneAndExtrudeDir(camera, pivot) {
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir).normalize();

    if (Math.abs(viewDir.y) > 0.72) {
      // Vista cenital / desde arriba -> dibujar planta en el piso y extruir hacia arriba
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.02, 0)
      );
      return { plane, extrudeDir: new THREE.Vector3(0, 1, 0), mode: 'vertical' };
    }

    // Vista frontal / lateral / perspectiva -> dibujar silueta limpia frente a cámara y extruir en profundidad
    const planeNormal = viewDir.clone().negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, pivot);
    return { plane, extrudeDir: viewDir.clone(), mode: 'depth' };
  }

  /**
   * Crea una nueva Guía 3D extruida a partir de una curva 3D dibujada por el usuario.
   */
  createExtrudedGuideFromPoints(points3D, { depth = 3.6, extrudeDir = new THREE.Vector3(0, 0, -1), mode = 'depth' } = {}) {
    if (!points3D || points3D.length < 2) return null;

    // Filtrar puntos demasiado juntos para evitar dobleces raros
    const clean = [points3D[0]];
    for (let i = 1; i < points3D.length; i++) {
      if (points3D[i].distanceTo(clean[clean.length - 1]) >= 0.14) {
        clean.push(points3D[i]);
      }
    }
    if (clean.length < 2) clean.push(points3D[points3D.length - 1]);

    const curve = new THREE.CatmullRomCurve3(clean);
    const segs = Math.min(48, Math.max(12, clean.length * 2));
    const sampled = curve.getPoints(segs);
    const dir = extrudeDir.clone().normalize();
    const startOffset = mode === 'vertical' ? 0 : -depth * 0.5;
    const endOffset = mode === 'vertical' ? depth : depth * 0.5;

    const positions = new Float32Array((segs + 1) * 2 * 3);
    const uvs = new Float32Array((segs + 1) * 2 * 2);
    const indices = [];

    for (let i = 0; i <= segs; i++) {
      const p = sampled[i];
      const u = i / segs;
      const baseV = i * 2;

      positions[baseV * 3] = p.x + dir.x * startOffset;
      positions[baseV * 3 + 1] = p.y + dir.y * startOffset;
      positions[baseV * 3 + 2] = p.z + dir.z * startOffset;
      uvs[baseV * 2] = u * 2.5;
      uvs[baseV * 2 + 1] = 0;

      positions[(baseV + 1) * 3] = p.x + dir.x * endOffset;
      positions[(baseV + 1) * 3 + 1] = p.y + dir.y * endOffset;
      positions[(baseV + 1) * 3 + 2] = p.z + dir.z * endOffset;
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

    const mesh = new THREE.Mesh(geo, this._activeMat);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    const id = this._nextId++;
    const entry = {
      id,
      name: `Guía #${id} (${mode === 'vertical' ? 'Planta' : 'Curva'})`,
      kind: 'extruded',
      mesh,
      visible: true,
    };
    this.guides.push(entry);
    this.activeGuideId = id;
    this.visible = true;
    this.group.visible = true;
    this._refreshMaterials();
    this._emit();
    return entry;
  }

  /**
   * Añade una guía primitiva nueva sin borrar las anteriores.
   */
  addPrimitiveGuide(kind = 'plane_front', center = new THREE.Vector3(0, 1.8, 0)) {
    let geo = null;
    const pos = center.clone();
    const rot = new THREE.Euler();

    if (kind === 'plane_front') {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 1, 1);
    } else if (kind === 'plane_side') {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 1, 1);
      rot.y = Math.PI * 0.5;
    } else if (kind === 'plane_top') {
      geo = new THREE.PlaneGeometry(7.0, 7.0, 1, 1);
      rot.x = -Math.PI * 0.5;
      pos.y = 0.02;
    } else if (kind === 'sphere') {
      geo = new THREE.SphereGeometry(2.0, 28, 20);
    } else if (kind === 'cylinder') {
      geo = new THREE.CylinderGeometry(1.4, 1.4, 4.0, 28, 1, true);
    } else if (kind === 'cone') {
      geo = new THREE.ConeGeometry(2.0, 3.6, 28, 1, true);
    } else if (kind === 'torus') {
      geo = new THREE.TorusGeometry(1.8, 0.6, 16, 36);
    } else {
      geo = new THREE.PlaneGeometry(7.0, 5.2, 1, 1);
    }

    const mesh = new THREE.Mesh(geo, this._activeMat);
    mesh.position.copy(pos);
    mesh.rotation.copy(rot);
    mesh.renderOrder = 2;
    this.group.add(mesh);

    const id = this._nextId++;
    const entry = {
      id,
      name: `Guía #${id} (${PRIMITIVE_LABELS[kind] || kind})`,
      kind,
      mesh,
      visible: true,
    };
    this.guides.push(entry);
    this.activeGuideId = id;
    this.visible = true;
    this.group.visible = true;
    this._refreshMaterials();
    this._emit();
    return entry;
  }

  rotateActiveGuideY(deg = 15) {
    const active = this.getActiveGuide();
    if (!active?.mesh) return;
    active.mesh.rotation.y += THREE.MathUtils.degToRad(deg);
  }

  scaleActiveGuide(factor = 1.1) {
    const active = this.getActiveGuide();
    if (!active?.mesh) return;
    const s = THREE.MathUtils.clamp(active.mesh.scale.x * factor, 0.3, 4.0);
    active.mesh.scale.setScalar(s);
  }

  /**
   * Proyecta un punto de pantalla (x, y) sobre la Guía 3D activa.
   */
  projectScreenToGuide(x, y, viewW, viewH, camera, pivot) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);

    const active = this.getActiveGuide();
    if (this.visible && active?.visible && active.mesh) {
      const hits = this._raycaster.intersectObject(active.mesh, false);
      if (hits.length > 0) {
        const hit = hits[0];
        this._hitOut.copy(hit.point);
        if (hit.face) {
          this._normalOut.copy(hit.face.normal).transformDirection(active.mesh.matrixWorld).normalize();
          this._hitOut.addScaledVector(this._normalOut, 0.008);
        } else {
          camera.getWorldDirection(this._normalOut).negate();
        }
        return { point: this._hitOut.clone(), normal: this._normalOut.clone(), hitGuide: true };
      }
    }

    // Fallback seguro: plano perpendicular a la cámara pasando por pivot
    camera.getWorldDirection(this._planeNormal).negate();
    this._fallbackPlane.setFromNormalAndCoplanarPoint(this._planeNormal, pivot);
    if (this._raycaster.ray.intersectPlane(this._fallbackPlane, this._hitOut)) {
      return { point: this._hitOut.clone(), normal: this._planeNormal.clone(), hitGuide: false };
    }
    return null;
  }

  /**
   * Proyecta un punto de pantalla sobre un plano específico (para dibujar una nueva Guía 3D limpia).
   */
  projectScreenToPlane(x, y, viewW, viewH, camera, plane, pivot) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    if (this._raycaster.ray.intersectPlane(plane, this._hitOut)) {
      // Limitar distancia máxima respecto al pivote para evitar explosiones geométricas
      if (this._hitOut.distanceTo(pivot) <= 14) {
        return this._hitOut.clone();
      }
    }
    return null;
  }
}
