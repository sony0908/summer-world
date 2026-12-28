import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * Gestor de "3D Guide" con rieles 100% procedurales (geometría de máquina, nunca trazos a mano):
 * - Superficie reglada pura: P(u, t) = Pi + D * (t * L), t en [0, 1], subdividida para bend en v2.
 * - Rieles: LineSegments2 con grosor constante en píxeles de pantalla (2px), exactamente 2 puntos
 *   por riel (Pi -> Pi + D*L), patrón punteado fijo idéntico (dash 0.08m, gap 0.05m) y color plano.
 * - Limpieza de perfil de guía:
 *   - 'recto' (default arquitectura): Ramer-Douglas-Peucker + snap de ángulos a 0°/45°/90° (±7°).
 *   - 'suave': remuestreo uniforme + CatmullRomCurve3.
 *   - 'libre': trazo crudo sin modificar.
 * - Puntas de flecha cónicas idénticas orientadas exactamente a lo largo de D.
 */

const DEPTH_SEGMENTS = 6;
const RAIL_DASH_SIZE = 0.08;
const RAIL_GAP_SIZE = 0.05;
const RAIL_LINEWIDTH_PX = 2.0;
const ORIGIN_LINEWIDTH_PX = 2.6;
const MAX_RAILS = 8;

// =========================================================================
// UTILIDADES DE LIMPIEZA DE PERFIL (RDP + SNAP 0/45/90° + ARCO UNIFORME)
// =========================================================================

function perpDist2D(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdp2D(pts, epsilon) {
  if (pts.length <= 2) return pts.slice();
  let maxDist = 0;
  let splitIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist2D(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdp2D(pts.slice(0, splitIdx + 1), epsilon);
    const right = rdp2D(pts.slice(splitIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function snapAngleDeg(angleDeg, toleranceDeg = 7) {
  // Snap a múltiplos de 45° (0, 45, 90, 135, 180, -45, -90, -135, -180) si cae dentro de ±toleranceDeg
  const snapped = Math.round(angleDeg / 45) * 45;
  if (Math.abs(angleDeg - snapped) <= toleranceDeg) {
    return snapped;
  }
  return angleDeg;
}

/**
 * Intersección de dos rectas 2D dadas por (p1, dir1) y (p2, dir2).
 */
function intersectLines2D(p1, d1, p2, d2) {
  const cross = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(cross) < 1e-4) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const t = (dx * d2.y - dy * d2.x) / cross;
  return { x: p1.x + d1.x * t, y: p1.y + d1.y * t };
}

/**
 * Construye una base 2D ortonormal (origin, axisU, axisV) alineada al plano perpendicular a extrudeDir.
 */
function buildPlaneBasis(points3D, extrudeDir) {
  const n = extrudeDir.clone().normalize();
  const worldUp = Math.abs(n.y) > 0.92 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const axisU = new THREE.Vector3().crossVectors(worldUp, n).normalize();
  const axisV = new THREE.Vector3().crossVectors(n, axisU).normalize();
  const origin = points3D[0].clone();
  return { origin, axisU, axisV };
}

/**
 * Limpia el perfil 3D según el modo elegido: 'recto' | 'suave' | 'libre'.
 * Devuelve { points: Vector3[], closed: boolean, cornerIndices: number[], cornerAnglesDeg: number[] }.
 */
export function cleanGuideProfile(points3D, extrudeDir, mode = 'recto') {
  if (!points3D || points3D.length < 2) {
    return { points: points3D || [], closed: false, cornerIndices: [0], cornerAnglesDeg: [] };
  }

  // Modo LIBRE: trazo crudo tal como se dibujó
  if (mode === 'libre') {
    const raw = points3D.map((p) => p.clone());
    return {
      points: raw,
      closed: raw[0].distanceTo(raw[raw.length - 1]) < 0.35,
      cornerIndices: pickArcSpacedRailIndices(raw, MAX_RAILS),
      cornerAnglesDeg: [],
    };
  }

  // Modo SUAVE: remuestreo uniforme + CatmullRomCurve3
  if (mode === 'suave') {
    const clean = [points3D[0].clone()];
    for (let i = 1; i < points3D.length; i++) {
      if (points3D[i].distanceTo(clean[clean.length - 1]) >= 0.08) clean.push(points3D[i].clone());
    }
    if (clean.length < 2) clean.push(points3D[points3D.length - 1].clone());
    const curve = new THREE.CatmullRomCurve3(clean);
    const segs = Math.min(36, Math.max(10, clean.length * 2));
    const sampled = curve.getPoints(segs);
    const closed = sampled[0].distanceTo(sampled[sampled.length - 1]) < 0.35;
    return {
      points: sampled,
      closed,
      cornerIndices: pickArcSpacedRailIndices(sampled, MAX_RAILS),
      cornerAnglesDeg: [],
    };
  }

  // Modo RECTO (default arquitectura): RDP + snap de ángulos a 0°/45°/90° (±7°)
  const { origin, axisU, axisV } = buildPlaneBasis(points3D, extrudeDir);
  const tmp = new THREE.Vector3();
  const pts2D = points3D.map((p) => {
    tmp.subVectors(p, origin);
    return { x: tmp.dot(axisU), y: tmp.dot(axisV) };
  });

  // Medir tamaño de la figura para tolerancia adaptativa
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts2D) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY) || 1;
  const closed = Math.hypot(pts2D[0].x - pts2D[pts2D.length - 1].x, pts2D[0].y - pts2D[pts2D.length - 1].y) < Math.max(0.45, diag * 0.18);

  // Si es cerrado, simplificar el contorno abierto y cerrar limpiamente
  const eps = Math.max(0.16, diag * 0.055);
  let simp = rdp2D(pts2D, eps);
  if (closed && simp.length >= 3) {
    // Quitar el último punto si duplica el primero
    if (Math.hypot(simp[0].x - simp[simp.length - 1].x, simp[0].y - simp[simp.length - 1].y) < eps * 1.5) {
      simp = simp.slice(0, -1);
    }
  }

  // Fusionar segmentos colineales (< 14° de cambio)
  const merged = [];
  const nRaw = simp.length;
  for (let i = 0; i < nRaw; i++) {
    const prev = simp[(i - 1 + nRaw) % nRaw];
    const cur = simp[i];
    const next = simp[(i + 1) % nRaw];
    if (!closed && (i === 0 || i === nRaw - 1)) {
      merged.push(cur);
      continue;
    }
    const a1 = Math.atan2(cur.y - prev.y, cur.x - prev.x);
    const a2 = Math.atan2(next.y - cur.y, next.x - cur.x);
    let diff = Math.abs(THREE.MathUtils.radToDeg(a2 - a1)) % 360;
    if (diff > 180) diff = 360 - diff;
    if (diff >= 14) merged.push(cur);
  }
  const baseVerts = merged.length >= 2 ? merged : simp;

  // Snap de cada segmento a 0° / 45° / 90° (±7°, o ±14° si es polígono cerrado de 4 lados tipo fachada)
  const snapTol = closed && baseVerts.length === 4 ? 16 : 7;
  const segCount = closed ? baseVerts.length : baseVerts.length - 1;
  const snappedLines = [];

  for (let i = 0; i < segCount; i++) {
    const a = baseVerts[i];
    const b = baseVerts[(i + 1) % baseVerts.length];
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const rawDeg = THREE.MathUtils.radToDeg(Math.atan2(b.y - a.y, b.x - a.x));
    const finalDeg = snapAngleDeg(rawDeg, snapTol);
    const rad = THREE.MathUtils.degToRad(finalDeg);
    snappedLines.push({
      mid,
      dir: { x: Math.cos(rad), y: Math.sin(rad) },
      deg: finalDeg,
      a,
      b,
    });
  }

  // Reconstruir vértices exactos en las intersecciones de los segmentos rectos
  let final2D = [];
  if (closed && snappedLines.length >= 3) {
    for (let i = 0; i < snappedLines.length; i++) {
      const lPrev = snappedLines[(i - 1 + snappedLines.length) % snappedLines.length];
      const lCur = snappedLines[i];
      const inter = intersectLines2D(lPrev.mid, lPrev.dir, lCur.mid, lCur.dir);
      final2D.push(inter || baseVerts[i]);
    }
    // Cerrar el polígono repitiendo el vértice 0 al final
    final2D.push({ ...final2D[0] });
  } else {
    final2D.push(baseVerts[0]);
    for (let i = 1; i < snappedLines.length; i++) {
      const lPrev = snappedLines[i - 1];
      const lCur = snappedLines[i];
      const inter = intersectLines2D(lPrev.mid, lPrev.dir, lCur.mid, lCur.dir);
      final2D.push(inter || baseVerts[i]);
    }
    // Proyectar punto final sobre la dirección del último segmento
    if (snappedLines.length >= 1) {
      const lastL = snappedLines[snappedLines.length - 1];
      const prevV = final2D[final2D.length - 1];
      const origEnd = baseVerts[baseVerts.length - 1];
      const projLen = (origEnd.x - prevV.x) * lastL.dir.x + (origEnd.y - prevV.y) * lastL.dir.y;
      final2D.push({ x: prevV.x + lastL.dir.x * projLen, y: prevV.y + lastL.dir.y * projLen });
    }
  }

  // Reproyectar a 3D exacto en el plano de la guía
  const final3D = final2D.map((p) =>
    origin.clone().addScaledVector(axisU, p.x).addScaledVector(axisV, p.y)
  );

  // Calcular ángulos en las esquinas para auditoría numérica
  const cornerAnglesDeg = [];
  const uniqueVerts = closed ? final2D.slice(0, -1) : final2D;
  for (let i = 0; i < uniqueVerts.length; i++) {
    if (!closed && (i === 0 || i === uniqueVerts.length - 1)) continue;
    const prev = uniqueVerts[(i - 1 + uniqueVerts.length) % uniqueVerts.length];
    const cur = uniqueVerts[i];
    const next = uniqueVerts[(i + 1) % uniqueVerts.length];
    const v1x = prev.x - cur.x, v1y = prev.y - cur.y;
    const v2x = next.x - cur.x, v2y = next.y - cur.y;
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const dot = THREE.MathUtils.clamp((v1x * v2x + v1y * v2y) / (l1 * l2), -1, 1);
    cornerAnglesDeg.push(Number(THREE.MathUtils.radToDeg(Math.acos(dot)).toFixed(1)));
  }

  // En modo Recto, los rieles van exactamente en cada vértice/esquina único (máx MAX_RAILS)
  const railIndices = [];
  const countUnique = closed ? final3D.length - 1 : final3D.length;
  for (let i = 0; i < countUnique && railIndices.length < MAX_RAILS; i++) {
    railIndices.push(i);
  }

  return {
    points: final3D,
    closed,
    cornerIndices: railIndices,
    cornerAnglesDeg,
  };
}

/**
 * Selecciona hasta maxCount índices espaciados uniformemente por longitud de arco (para curvas sin esquinas).
 */
function pickArcSpacedRailIndices(pts, maxCount = MAX_RAILS) {
  if (pts.length <= maxCount) return pts.map((_, i) => i);
  const cumLen = [0];
  for (let i = 1; i < pts.length; i++) {
    cumLen.push(cumLen[i - 1] + pts[i].distanceTo(pts[i - 1]));
  }
  const total = cumLen[cumLen.length - 1] || 1;
  const targetCount = Math.min(maxCount, 6);
  const indices = [0];
  for (let k = 1; k < targetCount - 1; k++) {
    const targetDist = (k / (targetCount - 1)) * total;
    let best = 1;
    for (let i = 1; i < cumLen.length; i++) {
      if (cumLen[i] >= targetDist) {
        best = i;
        break;
      }
    }
    if (best !== indices[indices.length - 1]) indices.push(best);
  }
  const last = pts.length - 1;
  if (indices[indices.length - 1] !== last) indices.push(last);
  return indices;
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

    this.guides = [];
    this.activeGuideId = null;
    this.visible = true;
    this.isDark = false;
    this.profileMode = 'recto'; // 'recto' | 'suave' | 'libre'
    this._nextId = 1;
    this._onChange = () => {};
    this._resolution = new THREE.Vector2(window.innerWidth || 1280, window.innerHeight || 720);

    // Superficie reglada muy sutil (6-8% alpha)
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
      opacity: 0.02,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Borde de origen naranja (LineMaterial en píxeles de pantalla, 100% separado de trazos a mano)
    this._originLineMat = new LineMaterial({
      color: 0xf08a3c,
      linewidth: ORIGIN_LINEWIDTH_PX,
      worldUnits: false,
      dashed: false,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      resolution: this._resolution,
    });
    this._inactiveOriginMat = new LineMaterial({
      color: 0x9aa0a6,
      linewidth: 1.2,
      worldUnits: false,
      dashed: false,
      transparent: true,
      opacity: 0.25,
      depthTest: true,
      resolution: this._resolution,
    });

    // Rieles punteados procedurales: grosor constante 2px en pantalla, dash uniforme fijo
    this._railLineMat = new LineMaterial({
      color: 0x2d343e,
      linewidth: RAIL_LINEWIDTH_PX,
      worldUnits: false,
      dashed: true,
      dashScale: 1.0,
      dashSize: RAIL_DASH_SIZE,
      gapSize: RAIL_GAP_SIZE,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      resolution: this._resolution,
    });

    // Puntas de flecha cónicas idénticas en todos los rieles
    this._arrowMat = new THREE.MeshBasicMaterial({
      color: 0xf08a3c,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._fallbackPlane = new THREE.Plane();
    this._planeNormal = new THREE.Vector3();
    this._hitOut = new THREE.Vector3();
    this._normalOut = new THREE.Vector3(0, 0, 1);
  }

  setResolution(w, h) {
    this._resolution.set(Math.max(1, w), Math.max(1, h));
    this._originLineMat.resolution.copy(this._resolution);
    this._inactiveOriginMat.resolution.copy(this._resolution);
    this._railLineMat.resolution.copy(this._resolution);
  }

  setProfileMode(mode) {
    if (['recto', 'suave', 'libre'].includes(mode)) {
      this.profileMode = mode;
    }
  }

  setDarkMode(isDark) {
    this.isDark = Boolean(isDark);
    this._railLineMat.color.setHex(this.isDark ? 0xdde5ee : 0x2d343e);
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

  getGuideDrawPlaneAndExtrudeDir(camera, pivot) {
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir).normalize();
    const planeNormal = viewDir.clone().negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, pivot);
    return { plane, extrudeDir: viewDir.clone() };
  }

  /**
   * Construye la superficie reglada P(i,t) = Pi + D*(t*L), borde de origen naranja (Line2),
   * rieles rectos procedurales (LineSegments2, 2 puntos exactos por riel) y flechas cónicas idénticas.
   */
  _rebuildExtrudedGeometry(entry) {
    while (entry.root.children.length > 0) {
      const child = entry.root.children[0];
      this._disposeGuideRoot(child);
      entry.root.remove(child);
    }

    const pts = entry.originPoints;
    const dir = entry.extrudeDir; // Vector unitario único D
    const depth = entry.depth;    // Longitud exacta L
    const uCount = pts.length;
    const vCount = DEPTH_SEGMENTS + 1;

    // 1) Superficie reglada subdividida (sin ruido, sin temblor)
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

    // 2) Borde de origen naranja (Line2 uniforme)
    const originCoords = [];
    for (const p of pts) originCoords.push(p.x, p.y, p.z);
    const originGeo = new LineGeometry();
    originGeo.setPositions(originCoords);
    const originLine = new Line2(originGeo, this._originLineMat);
    originLine.computeLineDistances();
    originLine.renderOrder = 4;
    entry.root.add(originLine);
    entry.originLine = originLine;

    // 3) Rieles rectos procedurales (LineSegments2: exactamente 2 puntos por riel)
    const railsGroup = new THREE.Group();
    const arrowheads = [];
    const railSegments = [];
    const railFlatCoords = [];

    const coneGeo = new THREE.ConeGeometry(0.095, 0.25, 10);
    const arrowQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );

    for (const kIdx of entry.keyIndices) {
      const startP = pts[kIdx].clone();
      const endP = startP.clone().addScaledVector(dir, depth);
      railSegments.push({ start: startP, end: endP });
      // Exactamente 2 extremos por segmento (cero puntos intermedios)
      railFlatCoords.push(startP.x, startP.y, startP.z, endP.x, endP.y, endP.z);

      const arrow = new THREE.Mesh(coneGeo.clone(), this._arrowMat);
      arrow.position.copy(endP);
      arrow.quaternion.copy(arrowQuat);
      arrow.userData = { guideId: entry.id, railStart: startP, isRailArrow: true };
      arrow.renderOrder = 6;
      railsGroup.add(arrow);
      arrowheads.push(arrow);
    }

    // Borde lejano uniendo las puntas de los segmentos del perfil para delimitar la hoja
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i].clone().addScaledVector(dir, depth);
      const b = pts[i + 1].clone().addScaledVector(dir, depth);
      railFlatCoords.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }

    const segGeo = new LineSegmentsGeometry();
    segGeo.setPositions(railFlatCoords);
    const railsLines = new LineSegments2(segGeo, this._railLineMat);
    railsLines.computeLineDistances();
    railsLines.renderOrder = 5;
    railsGroup.add(railsLines);

    entry.root.add(railsGroup);
    entry.railsGroup = railsGroup;
    entry.arrowheads = arrowheads;
    entry.railSegments = railSegments;
  }

  /**
   * Crea una nueva Guía 3D extruida desde un trazo, aplicando limpieza de perfil (Recto/Suave/Libre)
   * y emitiendo auditoría numérica exacta en consola.
   */
  createExtrudedGuideFromPoints(rawPoints3D, { depth = 3.8, extrudeDir = new THREE.Vector3(0, 0, -1), mode = null } = {}) {
    if (!rawPoints3D || rawPoints3D.length < 2) return null;

    const useMode = mode || this.profileMode;
    const D = extrudeDir.clone().normalize();
    const cleaned = cleanGuideProfile(rawPoints3D, D, useMode);
    if (!cleaned.points || cleaned.points.length < 2) return null;

    const root = new THREE.Group();
    this.group.add(root);

    const id = this._nextId++;
    const entry = {
      id,
      name: `Guía #${id} (${useMode})`,
      kind: 'extruded',
      profileMode: useMode,
      root,
      surfaceMesh: null,
      originLine: null,
      railsGroup: null,
      arrowheads: [],
      railSegments: [],
      originPoints: cleaned.points,
      extrudeDir: D,
      depth,
      keyIndices: cleaned.cornerIndices,
      cornerAnglesDeg: cleaned.cornerAnglesDeg,
      visible: true,
    };

    this._rebuildExtrudedGeometry(entry);
    this.guides.push(entry);
    this.activeGuideId = id;
    this.visible = true;
    this.group.visible = true;
    this._refreshVisuals();
    this._emit();

    // Auditoría numérica verificable en consola (direcciones == D, longitudes == L, dash uniforme)
    const railDirections = [];
    const railLengths = [];
    let maxDirError = 0;
    let maxLengthError = 0;
    for (const seg of entry.railSegments) {
      const v = seg.end.clone().sub(seg.start);
      const len = v.length();
      const dirN = v.clone().divideScalar(len || 1);
      const dirErr = dirN.distanceTo(D);
      const lenErr = Math.abs(len - depth);
      if (dirErr > maxDirError) maxDirError = dirErr;
      if (lenErr > maxLengthError) maxLengthError = lenErr;
      railDirections.push([Number(dirN.x.toFixed(4)), Number(dirN.y.toFixed(4)), Number(dirN.z.toFixed(4))]);
      railLengths.push(Number(len.toFixed(4)));
    }
    const audit = {
      guideId: id,
      mode: useMode,
      closed: cleaned.closed,
      profileSegments: cleaned.points.length - 1,
      cornerAnglesDeg: cleaned.cornerAnglesDeg,
      railCount: entry.railSegments.length,
      depthL: Number(depth.toFixed(4)),
      extrudeDirD: [Number(D.x.toFixed(4)), Number(D.y.toFixed(4)), Number(D.z.toFixed(4))],
      railDirections,
      maxDirError: Number(maxDirError.toFixed(6)),
      railLengths,
      maxLengthError: Number(maxLengthError.toFixed(6)),
      dashParams: {
        dashSize: RAIL_DASH_SIZE,
        gapSize: RAIL_GAP_SIZE,
        linewidthPx: RAIL_LINEWIDTH_PX,
        worldUnits: false,
      },
    };
    console.info('[Guide3D Rails Audit]', JSON.stringify(audit));

    return entry;
  }

  setActiveGuideDepth(newDepth) {
    const active = this.getActiveGuide();
    if (!active || active.kind !== 'extruded') return null;
    active.depth = THREE.MathUtils.clamp(Number(newDepth) || 3.8, 0.5, 16.0);
    this._rebuildExtrudedGeometry(active);
    this._refreshVisuals();
    return active.depth;
  }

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

  computeDepthFromDrag(x, y, viewW, viewH, camera, railStart, extrudeDir) {
    this._ndc.set((x / Math.max(1, viewW)) * 2 - 1, -(y / Math.max(1, viewH)) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, camera);
    const ray = this._raycaster.ray;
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
    return { point: bestPoint, screenX: bestScr.sx, screenY: bestScr.sy };
  }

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

    const edges = new THREE.EdgesGeometry(geo);
    const edgePos = edges.attributes.position.array;
    const segGeo = new LineSegmentsGeometry();
    segGeo.setPositions(Array.from(edgePos));
    edges.dispose();
    const originLine = new LineSegments2(segGeo, this._originLineMat);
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
