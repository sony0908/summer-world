/**
 * Objeto Guía 3D real (estilo Feather.art) para el módulo trazo3d.
 * Agrupa en un THREE.Group independiente:
 *  - Malla de superficie (rectangular inicial o forma cerrada dibujada por el usuario)
 *  - Cuadrícula guía generada por sistema + borde exterior
 *  - Línea naranja de inicio en el borde superior-izquierdo
 *  - Grupo hijo con los trazos dibujados sobre esta guía (con soporte de cara frontal y trasera)
 */
import * as THREE from 'three';

export const GUIDE_DEFAULT_OPACITY = 0.8;
export const GUIDE_MAX_OPACITY = 0.8;
export const SIDE_Z_OFFSET = 0.003;

/**
 * Construye una guía rectangular estándar (como el muro vertical azul oscuro inicial).
 */
export function createRectangularGuide({
  id = 1,
  name = 'Guía 1',
  width = 7.6,
  height = 4.8,
  position = new THREE.Vector3(0, 2.4, 0),
  quaternion = new THREE.Quaternion(),
  opacity = GUIDE_DEFAULT_OPACITY,
} = {}) {
  const surfaceGeo = new THREE.PlaneGeometry(width, height);
  const hw = width * 0.5;
  const hh = height * 0.5;

  const outline = [
    { u: -hw, v: -hh },
    { u: hw, v: -hh },
    { u: hw, v: hh },
    { u: -hw, v: hh },
  ];

  return new GuideObject({
    id,
    name,
    surfaceGeometry: surfaceGeo,
    outline2D: outline,
    bounds: { minU: -hw, maxU: hw, minV: -hh, maxV: hh },
    position,
    quaternion,
    opacity,
  });
}

/**
 * Construye una guía a partir de un contorno 2D cerrado ya centrado en su centroide.
 */
export function createShapeGuide({
  id = 1,
  name = 'Guía libre',
  centeredPoints,
  position,
  quaternion,
  opacity = GUIDE_DEFAULT_OPACITY,
} = {}) {
  if (!centeredPoints || centeredPoints.length < 3) return null;

  const shape = new THREE.Shape();
  shape.moveTo(centeredPoints[0].u, centeredPoints[0].v);
  for (let i = 1; i < centeredPoints.length; i++) {
    shape.lineTo(centeredPoints[i].u, centeredPoints[i].v);
  }
  shape.closePath();

  const surfaceGeo = new THREE.ShapeGeometry(shape, 12);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < centeredPoints.length; i++) {
    const p = centeredPoints[i];
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
    if (p.v < minV) minV = p.v;
    if (p.v > maxV) maxV = p.v;
  }

  return new GuideObject({
    id,
    name,
    surfaceGeometry: surfaceGeo,
    outline2D: centeredPoints,
    bounds: { minU, maxU, minV, maxV },
    position,
    quaternion,
    opacity,
  });
}

export class GuideObject {
  constructor({
    id,
    name,
    surfaceGeometry,
    outline2D,
    bounds,
    position,
    quaternion,
    opacity = GUIDE_DEFAULT_OPACITY,
  }) {
    this.id = id;
    this.name = name || `Guía ${id}`;
    this.bounds = bounds || { minU: -3.8, maxU: 3.8, minV: -2.4, maxV: 2.4 };
    this.opacity = THREE.MathUtils.clamp(opacity, 0, GUIDE_MAX_OPACITY);

    // Contenedor raíz de la guía en espacio mundo
    this.group = new THREE.Group();
    this.group.name = `GuideObject_${id}`;
    if (position) this.group.position.copy(position);
    if (quaternion) this.group.quaternion.copy(quaternion);

    // 1. Malla de superficie (con polygonOffset para que los trazos se vean limpios en ambos lados)
    const surfaceMat = new THREE.MeshBasicMaterial({
      color: 0x0f2142,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: this.opacity,
      depthWrite: this.opacity > 0.01,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    this.surfaceMesh = new THREE.Mesh(surfaceGeometry, surfaceMat);
    this.surfaceMesh.name = `GuideSurface_${id}`;
    this.surfaceMesh.renderOrder = -20;
    this.group.add(this.surfaceMesh);

    // 2. Cuadrícula guía + borde + línea naranja de inicio (esquina superior-izquierda, estilo Feather)
    this.gridGroup = new THREE.Group();
    this.gridGroup.name = `GuideGrid_${id}`;
    this._buildGridAndStartLine(outline2D);
    this.group.add(this.gridGroup);

    // 3. Grupo hijo exclusivo para los trazos de esta guía
    this.strokesGroup = new THREE.Group();
    this.strokesGroup.name = `GuideStrokes_${id}`;
    this.group.add(this.strokesGroup);

    this.strokes = [];
  }

  _buildGridAndStartLine(outline2D) {
    const { minU, maxU, minV, maxV } = this.bounds;
    const width = Math.max(0.2, maxU - minU);
    const height = Math.max(0.2, maxV - minV);
    const step = 0.4;

    // Líneas de cuadrícula rectas y uniformes (generadas por el sistema)
    const gridPos = [];
    const startX = Math.ceil((minU + 0.02) / step) * step;
    for (let x = startX; x < maxU - 0.02; x += step) {
      gridPos.push(x, minV, 0, x, maxV, 0);
    }
    const startY = Math.ceil((minV + 0.02) / step) * step;
    for (let y = startY; y < maxV - 0.02; y += step) {
      gridPos.push(minU, y, 0, maxU, y, 0);
    }

    if (gridPos.length > 0) {
      const gridGeo = new THREE.BufferGeometry();
      gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
      const gridMat = new THREE.LineBasicMaterial({
        color: 0x5ea2ff,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      });
      const gridLines = new THREE.LineSegments(gridGeo, gridMat);
      gridLines.renderOrder = -15;
      this.gridGroup.add(gridLines);
    }

    // Borde exterior siguiendo el contorno real de la guía
    const borderPos = [];
    if (outline2D && outline2D.length >= 3) {
      for (let i = 0; i < outline2D.length; i++) {
        const a = outline2D[i];
        const b = outline2D[(i + 1) % outline2D.length];
        borderPos.push(a.u, a.v, 0, b.u, b.v, 0);
      }
    } else {
      borderPos.push(
        minU, minV, 0, maxU, minV, 0,
        maxU, minV, 0, maxU, maxV, 0,
        maxU, maxV, 0, minU, maxV, 0,
        minU, maxV, 0, minU, minV, 0,
      );
    }
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute('position', new THREE.Float32BufferAttribute(borderPos, 3));
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const borderLines = new THREE.LineSegments(borderGeo, borderMat);
    borderLines.renderOrder = -14;
    this.gridGroup.add(borderLines);

    // Línea naranja de inicio en el borde superior-izquierdo (referencia Feather 3D)
    const startSegU = Math.min(width * 0.35, 1.4);
    const startSegV = Math.min(height * 0.35, 1.0);
    const startGeo = new THREE.BufferGeometry();
    startGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      // Segmento superior desde la esquina superior izquierda hacia la derecha
      minU, maxV, 0.001, minU + startSegU, maxV, 0.001,
      // Segmento izquierdo desde la esquina superior izquierda hacia abajo
      minU, maxV, 0.001, minU, maxV - startSegV, 0.001,
    ], 3));
    const startMat = new THREE.LineBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.startLine = new THREE.LineSegments(startGeo, startMat);
    this.startLine.name = `GuideStartLine_${this.id}`;
    this.startLine.renderOrder = -13;
    this.gridGroup.add(this.startLine);
  }

  /**
   * Ajusta la opacidad solo de la superficie de la guía (0 a 0.8). Los trazos permanecen opacos.
   */
  setOpacity(value) {
    const clamped = THREE.MathUtils.clamp(Number(value) || 0, 0, GUIDE_MAX_OPACITY);
    this.opacity = clamped;
    this.surfaceMesh.material.opacity = clamped;
    // Cuando la superficie es visible (>0.01), escribe profundidad para ocluir trazos de la cara opuesta
    this.surfaceMesh.material.depthWrite = clamped > 0.01;
    this.surfaceMesh.material.needsUpdate = true;
  }

  /**
   * Muestra u oculta las líneas de cuadrícula guía (la superficie sigue activa para proyectar).
   */
  setGridVisible(visible) {
    this.gridGroup.visible = Boolean(visible);
  }

  /**
   * Devuelve qué lado ('front' o 'back') de esta guía mira actualmente hacia la cámara.
   * Usa vectores temporales externos para evitar alocaciones.
   */
  getVisibleSide(cameraPosition, tmpNormal, tmpToCam) {
    tmpNormal.set(0, 0, 1).applyQuaternion(this.group.quaternion);
    tmpToCam.subVectors(cameraPosition, this.group.position);
    return tmpNormal.dot(tmpToCam) >= 0 ? 'front' : 'back';
  }

  /**
   * Adjunta un trazo a esta guía en la cara indicada ('front' o 'back').
   */
  attachStroke(stroke) {
    const zOffset = stroke.side === 'back' ? -SIDE_Z_OFFSET : SIDE_Z_OFFSET;
    stroke.mesh.position.set(stroke.offsetU, stroke.offsetV, zOffset);
    stroke.mesh.renderOrder = 10 + this.strokes.length;
    this.strokesGroup.add(stroke.mesh);
    this.strokes.push(stroke);
  }

  /**
   * Desacopla un trazo de esta guía (sin destruir su geometría para permitir Deshacer).
   */
  detachStroke(stroke) {
    const idx = this.strokes.indexOf(stroke);
    if (idx >= 0) this.strokes.splice(idx, 1);
    this.strokesGroup.remove(stroke.mesh);
    stroke.selected = false;
  }
}
