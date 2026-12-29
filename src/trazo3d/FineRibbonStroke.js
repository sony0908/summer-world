/**
 * Motor de trazo fino de lápiz/tinta estilo Feather 3D.
 * - Cinta plana en el plano 3D (NO tubo 3D, NO grosor fijo en píxeles de pantalla).
 * - Grosor real en unidades del mundo: se acorta en perspectiva al orbitar 360°.
 * - Ancho dinámico: presión del lápiz + velocidad de la mano + puntas finas afinadas.
 * - Uniones suaves con límite de inglete (miter clamp) para evitar picos en giros cerrados.
 * - Material sólido limpio con borde antialias suave (~90% opacidad), sin grano ni textura ni brillo.
 * - Cada trazo es un objeto independiente que se puede seleccionar, copiar, mover y borrar.
 */
import * as THREE from 'three';

const RIBBON_VERT = /* glsl */ `
  attribute float aEdge;
  varying float vEdge;
  void main() {
    vEdge = aEdge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Color sólido puro con antialiasing suave en el borde de la cinta (sin textura, sin grano, sin glow)
const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vEdge;
  void main() {
    float dist = abs(vEdge);
    float aa = clamp(fwidth(dist) * 1.1, 0.02, 0.45);
    float edgeAlpha = 1.0 - smoothstep(1.0 - aa, 1.0, dist);
    float alpha = uOpacity * edgeAlpha;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Suaviza los puntos capturados para quitar temblor de la mano manteniendo la intención del trazo.
 * Nunca endereza líneas ni fuerza círculos geométricos.
 */
export function smoothHandPoints(rawPoints, baseWidth) {
  if (!rawPoints || rawPoints.length < 2) return rawPoints ? rawPoints.slice() : [];

  // 1. Filtrar micro-temblores según el tamaño actual del pincel (permite micro-detalles al hacer zoom)
  const minDist = Math.max(0.0018, baseWidth * 0.24);
  const filtered = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = filtered[filtered.length - 1];
    const cur = rawPoints[i];
    const d = Math.hypot(cur.u - prev.u, cur.v - prev.v);
    if (d >= minDist || i === rawPoints.length - 1) {
      filtered.push(cur);
    }
  }
  if (filtered.length < 3) return filtered;

  // 2. Suavizado suave de 1 paso Chaikin (0.25 / 0.75) preservando exactamente inicio y fin
  const pass1 = [{ ...filtered[0] }];
  for (let i = 0; i < filtered.length - 1; i++) {
    const a = filtered[i];
    const b = filtered[i + 1];
    pass1.push({
      u: a.u * 0.75 + b.u * 0.25,
      v: a.v * 0.75 + b.v * 0.25,
      pressure: a.pressure * 0.75 + b.pressure * 0.25,
      speed: a.speed * 0.75 + b.speed * 0.25,
    });
    pass1.push({
      u: a.u * 0.25 + b.u * 0.75,
      v: a.v * 0.25 + b.v * 0.75,
      pressure: a.pressure * 0.25 + b.pressure * 0.75,
      speed: a.speed * 0.25 + b.speed * 0.75,
    });
  }
  pass1.push({ ...filtered[filtered.length - 1] });

  // 3. Suavizado ligero de presión y velocidad para evitar escalones bruscos en el ancho
  const n = pass1.length;
  for (let i = 1; i < n - 1; i++) {
    pass1[i].pressure = pass1[i - 1].pressure * 0.25 + pass1[i].pressure * 0.5 + pass1[i + 1].pressure * 0.25;
    pass1[i].speed = pass1[i - 1].speed * 0.25 + pass1[i].speed * 0.5 + pass1[i + 1].speed * 0.25;
  }

  return pass1;
}

/**
 * Construye la geometría de cinta plana 3D acostada en el plano local (z = 0)
 * con ancho controlado por tamaño base, presión, velocidad y puntas afinadas.
 */
export function buildFineRibbonGeometry(points, baseWidth) {
  if (!points || points.length < 2) return null;

  const n = points.length;

  // Calcular longitud acumulada de la curva para afinar puntas de forma proporcional y natural
  const cumLen = new Float32Array(n);
  cumLen[0] = 0;
  for (let i = 1; i < n; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(points[i].u - points[i - 1].u, points[i].v - points[i - 1].v);
  }
  const totalLen = cumLen[n - 1];
  if (totalLen < 1e-5) return null;

  // Longitud de afinado en ambos extremos (termina en punta fina real, sin cortes ni bolitas)
  const taperLen = Math.min(totalLen * 0.26, Math.max(baseWidth * 5.0, 0.08));

  const positions = new Float32Array(n * 2 * 3);
  const edges = new Float32Array(n * 2);
  const indices = new Uint32Array((n - 1) * 6);

  let prevNx = 0;
  let prevNy = 1;

  for (let i = 0; i < n; i++) {
    const p = points[i];

    // Tangente entrante y saliente para unión suave sin picos (miter clamp)
    let nx, ny;
    let miterScale = 1.0;

    if (i === 0) {
      const dx = points[1].u - p.u;
      const dy = points[1].v - p.v;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else if (i === n - 1) {
      const dx = p.u - points[i - 1].u;
      const dy = p.v - points[i - 1].v;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else {
      const dx1 = p.u - points[i - 1].u;
      const dy1 = p.v - points[i - 1].v;
      const l1 = Math.hypot(dx1, dy1);

      const dx2 = points[i + 1].u - p.u;
      const dy2 = points[i + 1].v - p.v;
      const l2 = Math.hypot(dx2, dy2);

      const t1x = l1 > 1e-6 ? dx1 / l1 : -prevNy;
      const t1y = l1 > 1e-6 ? dy1 / l1 : prevNx;
      const t2x = l2 > 1e-6 ? dx2 / l2 : t1x;
      const t2y = l2 > 1e-6 ? dy2 / l2 : t1y;

      const n1x = -t1y;
      const n1y = t1x;
      const n2x = -t2y;
      const n2y = t2x;

      let mx = n1x + n2x;
      let my = n1y + n2y;
      const mLen = Math.hypot(mx, my);

      if (mLen > 1e-4) {
        mx /= mLen;
        my /= mLen;
        const dot = mx * n1x + my * n1y;
        // Limitar el inglete a 1.35x para que nunca salgan picos en curvas muy cerradas
        miterScale = dot > 0.35 ? Math.min(1.35, 1.0 / dot) : 1.0;
        nx = mx;
        ny = my;
      } else {
        nx = n1x;
        ny = n1y;
        miterScale = 1.0;
      }
    }

    // Evitar giros de 180° en la cinta
    if (i > 0 && (nx * prevNx + ny * prevNy) < -0.75) {
      nx = -nx;
      ny = -ny;
    }
    prevNx = nx;
    prevNy = ny;

    // 1. Presión del lápiz
    const pressure = clamp(typeof p.pressure === 'number' ? p.pressure : 0.5, 0.05, 1.0);
    const pressureFactor = 0.38 + 1.05 * pressure;

    // 2. Velocidad de la mano (más rápido = ligeramente más fino)
    const speed = Math.max(0, typeof p.speed === 'number' ? p.speed : 0);
    const speedFactor = clamp(1.06 - speed * 0.05, 0.68, 1.06);

    // 3. Afinado continuo hacia punta fina en ambos extremos (0 exacto en primer y último vértice)
    const s = cumLen[i];
    const distFromEnd = Math.min(s, totalLen - s);
    const taper = (i === 0 || i === n - 1) ? 0.0 : smoothstep01(distFromEnd / taperLen);

    const halfW = baseWidth * pressureFactor * speedFactor * taper * miterScale * 0.5;

    const vIdx = i * 6;
    positions[vIdx] = p.u + nx * halfW;
    positions[vIdx + 1] = p.v + ny * halfW;
    positions[vIdx + 2] = 0;

    positions[vIdx + 3] = p.u - nx * halfW;
    positions[vIdx + 4] = p.v - ny * halfW;
    positions[vIdx + 5] = 0;

    edges[i * 2] = 1.0;
    edges[i * 2 + 1] = -1.0;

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
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Crea el material sólido limpio con antialiasing suave en los bordes de la cinta.
 */
export function createFineRibbonMaterial(colorHex = '#e6fbff', opacity = 0.90) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: clamp(opacity, 0.1, 1.0) },
    },
    vertexShader: RIBBON_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Crea un objeto de trazo independiente listo para seleccionar, copiar, mover y borrar.
 */
export function createStrokeObject({
  id,
  rawPoints,
  smoothedPoints,
  color,
  opacity = 0.90,
  baseWidth = 0.020,
  offsetU = 0,
  offsetV = 0,
  side = 'front',
}) {
  const pts = smoothedPoints || smoothHandPoints(rawPoints, baseWidth);
  const geometry = buildFineRibbonGeometry(pts, baseWidth);
  if (!geometry) return null;

  const material = createFineRibbonMaterial(color, opacity);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(offsetU, offsetV, side === 'back' ? -0.003 : 0.003);
  mesh.name = `FineStroke_${id}`;
  mesh.userData.strokeId = id;
  mesh.userData.side = side;

  // Calcular caja delimitadora local del trazo (para selección rápida por clic o rectángulo)
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
    if (p.v < minV) minV = p.v;
    if (p.v > maxV) maxV = p.v;
  }

  return {
    id,
    points: pts,
    color,
    opacity,
    baseWidth,
    offsetU,
    offsetV,
    side,
    localBounds: { minU, maxU, minV, maxV },
    selected: false,
    mesh,
  };
}

/**
 * Clona un objeto de trazo independiente con un desplazamiento inicial (para copiar grupos).
 */
export function cloneStrokeObject(src, newId, shiftU = 0.35, shiftV = -0.15) {
  return createStrokeObject({
    id: newId,
    smoothedPoints: src.points.map((p) => ({ ...p })),
    color: src.color,
    opacity: src.opacity,
    baseWidth: src.baseWidth,
    offsetU: src.offsetU + shiftU,
    offsetV: src.offsetV + shiftV,
    side: src.side || 'front',
  });
}

/**
 * Distancia mínima de un punto (u, v) sobre la hoja hacia un trazo independiente.
 */
export function distanceToStrokeObject(u, v, stroke) {
  const lu = u - stroke.offsetU;
  const lv = v - stroke.offsetV;
  const b = stroke.localBounds;
  const pad = Math.max(0.12, stroke.baseWidth * 3);
  if (lu < b.minU - pad || lu > b.maxU + pad || lv < b.minV - pad || lv > b.maxV + pad) {
    return Infinity;
  }

  const pts = stroke.points;
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const c = pts[i + 1];
    const dx = c.u - a.u;
    const dy = c.v - a.v;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-8) {
      t = clamp(((lu - a.u) * dx + (lv - a.v) * dy) / lenSq, 0, 1);
    }
    const px = a.u + dx * t;
    const py = a.v + dy * t;
    const dSq = (lu - px) * (lu - px) + (lv - py) * (lv - py);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Comprueba si un trazo intersecta un rectángulo de selección en coordenadas locales (u, v).
 */
export function strokeIntersectsBox(stroke, minU, maxU, minV, maxV) {
  const b = stroke.localBounds;
  if (b.maxU + stroke.offsetU < minU || b.minU + stroke.offsetU > maxU ||
      b.maxV + stroke.offsetV < minV || b.minV + stroke.offsetV > maxV) {
    return false;
  }
  for (let i = 0; i < stroke.points.length; i++) {
    const pu = stroke.points[i].u + stroke.offsetU;
    const pv = stroke.points[i].v + stroke.offsetV;
    if (pu >= minU && pu <= maxU && pv >= minV && pv <= maxV) return true;
  }
  return false;
}

/**
 * Libera los recursos GPU de un trazo independiente.
 */
export function disposeStrokeObject(stroke) {
  if (!stroke?.mesh) return;
  stroke.mesh.geometry?.dispose();
  stroke.mesh.material?.dispose();
}
