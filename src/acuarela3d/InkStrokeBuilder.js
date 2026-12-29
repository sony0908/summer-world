/**
 * Constructor de trazos de tinta a mano alzada sobre el plano activo.
 * - Suavizado ligero (Chaikin 1 pasada) que conserva el pulso orgánico del artista.
 * - Grosor variable por presión del Surface Pen + puntas afinadas + micro-variación orgánica.
 * - Vive en las coordenadas locales (u, v) del plano 3D: al orbitar 360° permanece pegado
 *   sobre la acuarela desde ambos lados de la hoja.
 * - Detecta automáticamente cuando el artista cierra una forma para rellenarla con acuarela.
 */
import * as THREE from 'three';

/**
 * Suavizado ligero Chaikin (mantiene el carácter a mano alzada sin volverlo vector rígido).
 */
export function smoothPlanePoints(rawPoints, closed = false) {
  if (!rawPoints || rawPoints.length < 3) return rawPoints ? rawPoints.slice() : [];

  // Filtrar puntos demasiado pegados para evitar arrugas en el trazo
  const filtered = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = filtered[filtered.length - 1];
    const cur = rawPoints[i];
    const dist = Math.hypot(cur.u - prev.u, cur.v - prev.v);
    if (dist >= 0.012 || i === rawPoints.length - 1) {
      filtered.push(cur);
    }
  }
  if (filtered.length < 3) return filtered;

  // 1 pasada suave de Chaikin (0.24 / 0.76)
  const out = [];
  if (!closed) {
    out.push({ ...filtered[0] });
    for (let i = 0; i < filtered.length - 1; i++) {
      const a = filtered[i];
      const b = filtered[i + 1];
      out.push({
        u: a.u * 0.76 + b.u * 0.24,
        v: a.v * 0.76 + b.v * 0.24,
        pressure: a.pressure * 0.76 + b.pressure * 0.24,
      });
      out.push({
        u: a.u * 0.24 + b.u * 0.76,
        v: a.v * 0.24 + b.v * 0.76,
        pressure: a.pressure * 0.24 + b.pressure * 0.76,
      });
    }
    out.push({ ...filtered[filtered.length - 1] });
  } else {
    const n = filtered.length;
    for (let i = 0; i < n; i++) {
      const a = filtered[i];
      const b = filtered[(i + 1) % n];
      out.push({
        u: a.u * 0.76 + b.u * 0.24,
        v: a.v * 0.76 + b.v * 0.24,
        pressure: a.pressure * 0.76 + b.pressure * 0.24,
      });
      out.push({
        u: a.u * 0.24 + b.u * 0.76,
        v: a.v * 0.24 + b.v * 0.76,
        pressure: a.pressure * 0.24 + b.pressure * 0.76,
      });
    }
    // Repetir el primer punto al final para cerrar visualmente la cinta de tinta
    out.push({ ...out[0] });
  }

  return out;
}

/**
 * Detecta si un trazo dibujado a mano alzada forma un contorno cerrado apto para acuarela.
 */
export function isClosedContour(points) {
  if (!points || points.length < 8) return false;

  let arcLen = 0;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
    if (p.v < minV) minV = p.v;
    if (p.v > maxV) maxV = p.v;
    if (i > 0) {
      arcLen += Math.hypot(p.u - points[i - 1].u, p.v - points[i - 1].v);
    }
  }

  const bboxW = maxU - minU;
  const bboxH = maxV - minV;
  const bboxArea = bboxW * bboxH;
  if (arcLen < 0.26 || bboxArea < 0.012) return false;

  const first = points[0];
  const last = points[points.length - 1];
  const endGap = Math.hypot(last.u - first.u, last.v - first.v);

  // Umbral generoso y natural: si los extremos quedan cerca respecto al tamaño del dibujo
  const threshold = Math.max(0.24, Math.min(0.68, arcLen * 0.14));
  return endGap <= threshold;
}

/**
 * Construye una malla de cinta de tinta en el plano local (u, v) con grosor orgánico.
 * @param {Array<{u:number, v:number, pressure?:number}>} rawPoints
 * @param {object} opts { color, width, opacity, closed, seed }
 */
export function buildInkStrokeMesh(rawPoints, opts = {}) {
  const closed = Boolean(opts.closed);
  const points = smoothPlanePoints(rawPoints, closed);
  if (points.length < 2) return null;

  const colorHex = opts.color || '#231f20';
  const baseWidth = Math.max(0.008, Number(opts.width) || 0.028);
  const opacity = typeof opts.opacity === 'number' ? opts.opacity : 0.92;
  const seed = typeof opts.seed === 'number' ? opts.seed : 17;

  const n = points.length;
  const positions = new Float32Array(n * 2 * 3);
  const indices = new Uint32Array((n - 1) * 6);

  for (let i = 0; i < n; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];

    let tx = next.u - prev.u;
    let ty = next.v - prev.v;
    const len = Math.hypot(tx, ty);
    if (len > 1e-6) {
      tx /= len;
      ty /= len;
    } else {
      tx = 1;
      ty = 0;
    }

    // Perpendicular en el plano 2D de la hoja
    const nx = -ty;
    const ny = tx;

    // Perfil de grosor orgánico: presión del lápiz + puntas afinadas + pulso sutil a mano
    const t = i / (n - 1);
    const pressure = typeof p.pressure === 'number' ? p.pressure : 0.5;
    let taper = 1.0;
    if (!closed) {
      if (t < 0.08) taper = 0.32 + (t / 0.08) * 0.68;
      else if (t > 0.92) taper = 0.32 + ((1 - t) / 0.08) * 0.68;
    }
    const wobble = 1.0 + Math.sin(i * 0.9 + seed) * 0.07;
    const halfW = baseWidth * (0.45 + 0.95 * pressure) * taper * wobble * 0.5;

    const vIdx = i * 6;
    positions[vIdx] = p.u + nx * halfW;
    positions[vIdx + 1] = p.v + ny * halfW;
    positions[vIdx + 2] = 0;

    positions[vIdx + 3] = p.u - nx * halfW;
    positions[vIdx + 4] = p.v - ny * halfW;
    positions[vIdx + 5] = 0;

    if (i < n - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      const iIdx = i * 6;
      indices[iIdx] = a;
      indices[iIdx + 1] = b;
      indices[iIdx + 2] = c;
      indices[iIdx + 3] = b;
      indices[iIdx + 4] = d;
      indices[iIdx + 5] = c;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colorHex),
    transparent: opacity < 0.99,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'InkStroke';

  return { mesh, smoothedPoints: points };
}

/**
 * Calcula la distancia mínima entre un punto (u, v) y una polilínea en el plano (para borrar con precisión).
 */
export function distancePointToPolyline(u, v, points) {
  if (!points || points.length === 0) return Infinity;
  let minSq = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = i < points.length - 1 ? points[i + 1] : a;
    const dx = b.u - a.u;
    const dy = b.v - a.v;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-8) {
      t = Math.max(0, Math.min(1, ((u - a.u) * dx + (v - a.v) * dy) / lenSq));
    }
    const px = a.u + dx * t;
    const py = a.v + dy * t;
    const dSq = (u - px) * (u - px) + (v - py) * (v - py);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}
