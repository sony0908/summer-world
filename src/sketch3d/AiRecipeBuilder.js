/**
 * Constructor procedural de Recetas IA para Feather Web (estilo acuarela Ghibli).
 * Convierte una receta JSON { name, parts: [{ name, type, position, size, rotationY, color, params }] }
 * en trazos reales usando Guide3DManager (primitivas/guías vinculadas a cada grupo) y Stroke3DManager.
 * - Cada pieza queda en su propio Grupo nombrado por el nombre de la pieza, 100% editable/movible/borrable.
 * - Tipos permitidos v1: trunk, canopy, branch, roundedBox, tube, roof, wheel, eye, leaf, wing.
 */
import * as THREE from 'three';

export const ALLOWED_PART_TYPES = [
  'trunk',
  'canopy',
  'branch',
  'roundedBox',
  'tube',
  'roof',
  'wheel',
  'eye',
  'leaf',
  'wing',
];

const ALLOWED_SET = new Set(ALLOWED_PART_TYPES);
const VALID_HEX = /^#[0-9a-fA-F]{3,6}$/;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function safeVec3(arr, fallback) {
  if (!Array.isArray(arr) || arr.length < 3) return [...fallback];
  return [
    Number.isFinite(Number(arr[0])) ? Number(arr[0]) : fallback[0],
    Number.isFinite(Number(arr[1])) ? Number(arr[1]) : fallback[1],
    Number.isFinite(Number(arr[2])) ? Number(arr[2]) : fallback[2],
  ];
}

function safeColor(hex, fallback = '#9ad1c2') {
  const s = String(hex || '').trim();
  return VALID_HEX.test(s) ? s : fallback;
}

/**
 * Oscurece o aclara ligeramente un color hex para crear variaciones suaves de acuarela.
 */
function shiftHexLightness(hex, delta) {
  const c = new THREE.Color(safeColor(hex));
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, clamp(hsl.s, 0, 1), clamp(hsl.l + delta, 0.08, 0.94));
  return `#${c.getHexString()}`;
}

/**
 * Valida y normaliza una receta JSON devuelta por Gemini o por el generador local.
 */
export function validateRecipe(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.parts)) return null;
  const name = String(raw.name || 'Modelo IA').trim().slice(0, 60) || 'Modelo IA';
  const parts = [];

  for (let i = 0; i < raw.parts.length && parts.length < 16; i++) {
    const p = raw.parts[i];
    if (!p || typeof p !== 'object') continue;
    const type = ALLOWED_SET.has(p.type) ? p.type : 'roundedBox';
    const pos = safeVec3(p.position, [0, 1, 0]);
    const size = safeVec3(p.size, [0.8, 0.8, 0.8]);
    parts.push({
      name: String(p.name || `${type}_${i + 1}`).trim().slice(0, 40),
      type,
      position: [clamp(pos[0], -6, 6), clamp(pos[1], -1, 8), clamp(pos[2], -6, 6)],
      size: [clamp(size[0], 0.12, 5), clamp(size[1], 0.12, 5), clamp(size[2], 0.12, 5)],
      rotationY: Number.isFinite(Number(p.rotationY)) ? Number(p.rotationY) : 0,
      color: safeColor(p.color, '#9ad1c2'),
      params: p.params && typeof p.params === 'object' ? { ...p.params } : {},
    });
  }

  if (parts.length === 0) return null;
  return { name, parts };
}

/**
 * Aplica SOLO correcciones numéricas devueltas por el bucle visual sobre la receta actual.
 */
export function applyRecipeCorrections(recipe, corrections = []) {
  if (!recipe || !Array.isArray(recipe.parts)) return { recipe, changed: false };
  const next = {
    name: recipe.name,
    parts: recipe.parts.map((p) => ({
      ...p,
      position: [...p.position],
      size: [...p.size],
      params: { ...(p.params || {}) },
    })),
  };

  let changed = false;
  for (const corr of (Array.isArray(corrections) ? corrections : [])) {
    const idx = Number(corr?.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= next.parts.length) continue;
    const target = next.parts[idx];

    if (Array.isArray(corr.position) && corr.position.length >= 3) {
      const p = safeVec3(corr.position, target.position);
      target.position = [clamp(p[0], -6, 6), clamp(p[1], -1, 8), clamp(p[2], -6, 6)];
      changed = true;
    }
    if (Array.isArray(corr.size) && corr.size.length >= 3) {
      const s = safeVec3(corr.size, target.size);
      target.size = [clamp(s[0], 0.12, 5), clamp(s[1], 0.12, 5), clamp(s[2], 0.12, 5)];
      changed = true;
    }
    if (corr.rotationY !== undefined && Number.isFinite(Number(corr.rotationY))) {
      target.rotationY = Number(corr.rotationY);
      changed = true;
    }
    if (corr.color && VALID_HEX.test(String(corr.color))) {
      target.color = String(corr.color);
      changed = true;
    }
    if (corr.params && typeof corr.params === 'object') {
      target.params = { ...target.params, ...corr.params };
      changed = true;
    }
  }

  return { recipe: next, changed };
}

/**
 * Transforma un punto local de la pieza al espacio mundo aplicando rotationY y traslación.
 */
function toWorldPoint(lx, ly, lz, part) {
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const rx = lx * cos + lz * sin;
  const rz = -lx * sin + lz * cos;
  return new THREE.Vector3(
    part.position[0] + rx,
    part.position[1] + ly,
    part.position[2] + rz
  );
}

function toWorldNormal(nx, ny, nz, part) {
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const rx = nx * cos + nz * sin;
  const rz = -nx * sin + nz * cos;
  const v = new THREE.Vector3(rx, ny, rz);
  return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 0, 1);
}

/**
 * Mapea cada tipo de pieza a la primitiva de Guide3DManager más natural para vincularla al grupo.
 */
function primitiveTypeForPart(partType) {
  switch (partType) {
    case 'trunk':
    case 'branch':
    case 'tube':
      return 'cylinder';
    case 'canopy':
    case 'eye':
      return 'sphere';
    case 'roof':
      return 'pyramid';
    case 'wheel':
      return 'ring';
    case 'leaf':
    case 'wing':
      return 'plane';
    case 'roundedBox':
    default:
      return 'cube';
  }
}

/**
 * Genera la lista de especificaciones de trazos (puntos 3D, normales, estilo acuarela + lápiz)
 * para cada uno de los 10 tipos de pieza permitidos v1.
 */
function generatePartStrokeSpecs(part) {
  const [sx, sy, sz] = part.size;
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const baseColor = part.color;
  const shadeColor = shiftHexLightness(baseColor, -0.10);
  const lightColor = shiftHexLightness(baseColor, 0.10);
  const inkColor = '#2b241d';
  const specs = [];

  const pushStroke = (localPts, localNorms, opts = {}) => {
    if (localPts.length < 2) return;
    const pts = localPts.map(([x, y, z]) => toWorldPoint(x, y, z, part));
    const norms = localNorms.map(([nx, ny, nz]) => toWorldNormal(nx, ny, nz, part));
    specs.push({
      points: pts,
      normals: norms,
      color: opts.color || baseColor,
      baseWidth: opts.width || 0.08,
      opacity: opts.opacity ?? 0.88,
      brushType: opts.brushType || 'flat',
      brushTip: opts.brushTip || 'round',
      materialMode: opts.materialMode || 'shaded',
      wcIntensity: opts.wcIntensity ?? 28,
    });
  };

  // --- 1. TRUNK (tronco orgánico con base más ancha y pinceladas verticales de corteza) ---
  if (part.type === 'trunk') {
    const rBot = Math.max(hx, hz);
    const rTop = rBot * clamp(Number(part.params?.taper) || 0.68, 0.35, 1.0);
    const strips = 6;
    const stripW = clamp((2 * Math.PI * rBot) / strips * 1.25, 0.06, 0.34);
    for (let i = 0; i < strips; i++) {
      const ang = (i / strips) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const pts = [];
      const norms = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const r = THREE.MathUtils.lerp(rBot, rTop, t);
        const sway = Math.sin(t * Math.PI) * (Number(part.params?.curve) || 0.06) * sx;
        pts.push([ca * r + sway, -hy + t * sy, sa * r]);
        norms.push([ca, 0.08, sa]);
      }
      pushStroke(pts, norms, {
        color: i % 2 === 0 ? baseColor : shadeColor,
        width: stripW,
        opacity: 0.90,
        brushType: 'flat',
        brushTip: 'flat',
      });
    }
    // Contornos suaves de lápiz 3D en los costados
    for (const sideAng of [0, Math.PI]) {
      const ca = Math.cos(sideAng);
      const sa = Math.sin(sideAng);
      const pts = [];
      const norms = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const r = THREE.MathUtils.lerp(rBot, rTop, t) * 1.03;
        pts.push([ca * r, -hy + t * sy, sa * r]);
        norms.push([ca, 0, sa]);
      }
      pushStroke(pts, norms, { color: inkColor, width: 0.022, opacity: 0.78, brushType: 'ink', brushTip: 'pointed' });
    }
    return specs;
  }

  // --- 2. CANOPY (copa frondosa esférica/esponjosa en pinceladas anchas de acuarela) ---
  if (part.type === 'canopy') {
    const rings = 5;
    const bandW = clamp(sy * 0.36, 0.12, 0.42);
    for (let rIdx = 0; rIdx < rings; rIdx++) {
      const vFrac = (rIdx + 0.5) / rings;
      const lat = (vFrac - 0.5) * Math.PI * 0.84;
      const cosL = Math.cos(lat);
      const sinL = Math.sin(lat);
      const pts = [];
      const norms = [];
      const segs = 14;
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2 + rIdx * 0.4;
        const wobble = 1 + 0.08 * Math.sin(a * 3 + rIdx);
        const x = Math.cos(a) * cosL * hx * wobble;
        const y = sinL * hy * wobble;
        const z = Math.sin(a) * cosL * hz * wobble;
        pts.push([x, y, z]);
        norms.push([Math.cos(a) * cosL, sinL, Math.sin(a) * cosL]);
      }
      const col = rIdx >= 3 ? lightColor : (rIdx === 0 ? shadeColor : baseColor);
      pushStroke(pts, norms, {
        color: col,
        width: bandW,
        opacity: 0.86,
        brushType: 'flat',
        brushTip: 'round',
        wcIntensity: 35,
      });
    }
    return specs;
  }

  // --- 3. BRANCH (rama inclinada/curva) ---
  if (part.type === 'branch') {
    const tilt = Number(part.params?.tilt ?? 0.55);
    const pts = [];
    const norms = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const x = -hx + t * sx;
      const y = -hy * 0.4 + t * sy * Math.sin(tilt) + Math.sin(t * Math.PI) * sy * 0.18;
      const z = Math.sin(t * Math.PI) * hz * 0.2;
      pts.push([x, y, z]);
      norms.push([0, 0.3, 1]);
    }
    const w = clamp(Math.min(sy, sz) * 0.65, 0.04, 0.22);
    pushStroke(pts, norms, { color: baseColor, width: w, opacity: 0.90, brushType: 'flat', brushTip: 'pointed' });
    pushStroke(pts, norms, { color: inkColor, width: Math.max(0.016, w * 0.25), opacity: 0.72, brushType: 'ink', brushTip: 'pointed' });
    return specs;
  }

  // --- 4. TUBE (tubo/cilindro curvo o recto) ---
  if (part.type === 'tube') {
    const arc = Number(part.params?.arc ?? 0);
    const pts = [];
    const norms = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const x = Math.sin(t * Math.PI) * arc * sx * 0.4;
      const y = -hy + t * sy;
      const z = 0;
      pts.push([x, y, z]);
      norms.push([0, 0, 1]);
    }
    const w = clamp(Math.max(hx, hz) * 1.4, 0.05, 0.30);
    pushStroke(pts, norms, { color: baseColor, width: w, opacity: 0.92, brushType: 'flat', brushTip: 'round' });
    pushStroke(pts, norms, { color: inkColor, width: 0.02, opacity: 0.75, brushType: 'ink', brushTip: 'pointed' });
    return specs;
  }

  // --- 5. ROOF (techo a dos aguas o pirámide con franjas de tejas en acuarela) ---
  if (part.type === 'roof') {
    const style = String(part.params?.style || 'pyramid');
    const faces = style === 'gable'
      ? [
          // Pendiente izquierda y derecha (dos aguas)
          { n: [-0.7, 0.7, 0], topA: [0, hy, -hz], topB: [0, hy, hz], botA: [-hx, -hy, -hz], botB: [-hx, -hy, hz], col: baseColor },
          { n: [0.7, 0.7, 0], topA: [0, hy, -hz], topB: [0, hy, hz], botA: [hx, -hy, -hz], botB: [hx, -hy, hz], col: shadeColor },
        ]
      : [
          // Pirámide de 4 faldones
          { n: [0, 0.65, 0.75], topA: [0, hy, 0], topB: [0, hy, 0], botA: [-hx, -hy, hz], botB: [hx, -hy, hz], col: baseColor },
          { n: [0, 0.65, -0.75], topA: [0, hy, 0], topB: [0, hy, 0], botA: [hx, -hy, -hz], botB: [-hx, -hy, -hz], col: shadeColor },
          { n: [0.75, 0.65, 0], topA: [0, hy, 0], topB: [0, hy, 0], botA: [hx, -hy, hz], botB: [hx, -hy, -hz], col: lightColor },
          { n: [-0.75, 0.65, 0], topA: [0, hy, 0], topB: [0, hy, 0], botA: [-hx, -hy, -hz], botB: [-hx, -hy, hz], col: shadeColor },
        ];

    const rows = 4;
    const rowW = clamp((Math.hypot(hx, sy) / rows) * 1.25, 0.08, 0.36);
    for (const f of faces) {
      for (let r = 0; r < rows; r++) {
        const t = (r + 0.5) / rows;
        const a = [
          THREE.MathUtils.lerp(f.botA[0], f.topA[0], t),
          THREE.MathUtils.lerp(f.botA[1], f.topA[1], t),
          THREE.MathUtils.lerp(f.botA[2], f.topA[2], t),
        ];
        const b = [
          THREE.MathUtils.lerp(f.botB[0], f.topB[0], t),
          THREE.MathUtils.lerp(f.botB[1], f.topB[1], t),
          THREE.MathUtils.lerp(f.botB[2], f.topB[2], t),
        ];
        if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < 0.04) continue;
        const mid = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
        pushStroke([a, mid, b], [f.n, f.n, f.n], {
          color: r % 2 === 0 ? f.col : shiftHexLightness(f.col, -0.05),
          width: rowW,
          opacity: 0.90,
          brushType: 'flat',
          brushTip: 'flat',
        });
      }
      // Borde inferior del faldón en lápiz 3D
      pushStroke([f.botA, f.botB], [f.n, f.n], {
        color: inkColor,
        width: 0.024,
        opacity: 0.85,
        brushType: 'ink',
        brushTip: 'pointed',
      });
    }
    return specs;
  }

  // --- 6. WHEEL (rueda circular con llanta y centro) ---
  if (part.type === 'wheel') {
    const r = Math.max(hx, hy);
    const pts = [];
    const norms = [];
    const segs = 18;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r, 0]);
      norms.push([0, 0, 1]);
    }
    const tireW = clamp(r * 0.42, 0.05, 0.24);
    pushStroke(pts, norms, { color: baseColor, width: tireW, opacity: 0.95, brushType: 'flat', brushTip: 'round' });
    // Aro interior claro
    const innerPts = pts.map(([x, y, z]) => [x * 0.45, y * 0.45, z + 0.01]);
    pushStroke(innerPts, norms, { color: lightColor, width: tireW * 0.45, opacity: 0.9, brushType: 'ink', brushTip: 'round' });
    return specs;
  }

  // --- 7. EYE (ojo expresivo con iris, pupila y brillo) ---
  if (part.type === 'eye') {
    const r = Math.max(hx, hy);
    const circlePts = (rad, zOff) => {
      const arr = [];
      const nrm = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        arr.push([Math.cos(a) * rad, Math.sin(a) * rad, zOff]);
        nrm.push([0, 0, 1]);
      }
      return { arr, nrm };
    };
    const outer = circlePts(r * 0.6, 0);
    pushStroke(outer.arr, outer.nrm, { color: baseColor, width: r * 0.85, opacity: 0.95, brushType: 'flat', brushTip: 'round' });
    const pupil = circlePts(r * 0.24, 0.012);
    pushStroke(pupil.arr, pupil.nrm, { color: '#1b1917', width: r * 0.45, opacity: 0.98, brushType: 'ink', brushTip: 'round' });
    return specs;
  }

  // --- 8. LEAF (hoja ovalada con nervadura) ---
  if (part.type === 'leaf') {
    const pts = [
      [-hx, 0, 0],
      [-hx * 0.35, hy * 0.45, 0.02],
      [hx * 0.35, hy * 0.35, 0.02],
      [hx, 0, 0],
    ];
    const norms = pts.map(() => [0, 0, 1]);
    pushStroke(pts, norms, { color: baseColor, width: clamp(sy * 0.72, 0.06, 0.32), opacity: 0.88, brushType: 'flat', brushTip: 'pointed' });
    pushStroke([[-hx, 0, 0.01], [0, hy * 0.12, 0.02], [hx, 0, 0.01]], [[0, 0, 1], [0, 0, 1], [0, 0, 1]], {
      color: shadeColor,
      width: 0.018,
      opacity: 0.82,
      brushType: 'ink',
      brushTip: 'pointed',
    });
    return specs;
  }

  // --- 9. WING (ala arqueada en capas de acuarela + borde delantero) ---
  if (part.type === 'wing') {
    const layers = 3;
    for (let l = 0; l < layers; l++) {
      const f = 1 - l * 0.18;
      const yOff = -l * hy * 0.28;
      const pts = [
        [-hx, yOff, 0],
        [-hx * 0.2, hy * 0.45 * f + yOff, hz * 0.25],
        [hx * 0.45, hy * 0.3 * f + yOff, hz * 0.15],
        [hx * f, yOff - hy * 0.1, 0],
      ];
      const norms = pts.map(() => [0, 0.3, 1]);
      pushStroke(pts, norms, {
        color: l === 0 ? baseColor : (l === 1 ? lightColor : shadeColor),
        width: clamp(sy * 0.42, 0.07, 0.28),
        opacity: 0.88,
        brushType: 'flat',
        brushTip: 'pointed',
      });
    }
    pushStroke([[-hx, 0, 0.01], [0, hy * 0.5, hz * 0.25], [hx, 0, 0.01]], [[0, 0.3, 1], [0, 0.3, 1], [0, 0.3, 1]], {
      color: inkColor,
      width: 0.022,
      opacity: 0.8,
      brushType: 'ink',
      brushTip: 'pointed',
    });
    return specs;
  }

  // --- 10. ROUNDEDBOX (volumen 3D con 4 caras + techo pintados en acuarela + bordes de lápiz) ---
  const faces = [
    { n: [0, 0, 1], u: [hx, 0, 0], v: [0, hy, 0], c: [0, 0, hz], col: baseColor },
    { n: [0, 0, -1], u: [-hx, 0, 0], v: [0, hy, 0], c: [0, 0, -hz], col: shadeColor },
    { n: [1, 0, 0], u: [0, 0, -hz], v: [0, hy, 0], c: [hx, 0, 0], col: shadeColor },
    { n: [-1, 0, 0], u: [0, 0, hz], v: [0, hy, 0], c: [-hx, 0, 0], col: lightColor },
    { n: [0, 1, 0], u: [hx, 0, 0], v: [0, 0, -hz], c: [0, hy, 0], col: lightColor },
  ];
  const bands = 3;
  for (const f of faces) {
    const faceH = Math.hypot(f.v[0], f.v[1], f.v[2]) * 2;
    const bandW = clamp((faceH / bands) * 1.18, 0.07, 0.36);
    for (let b = 0; b < bands; b++) {
      const vt = -0.72 + (b / Math.max(1, bands - 1)) * 1.44;
      const pL = [f.c[0] - f.u[0] * 0.94 + f.v[0] * vt, f.c[1] - f.u[1] * 0.94 + f.v[1] * vt, f.c[2] - f.u[2] * 0.94 + f.v[2] * vt];
      const pM = [f.c[0] + f.v[0] * vt, f.c[1] + f.v[1] * vt, f.c[2] + f.v[2] * vt];
      const pR = [f.c[0] + f.u[0] * 0.94 + f.v[0] * vt, f.c[1] + f.u[1] * 0.94 + f.v[1] * vt, f.c[2] + f.u[2] * 0.94 + f.v[2] * vt];
      pushStroke([pL, pM, pR], [f.n, f.n, f.n], {
        color: f.col,
        width: bandW,
        opacity: 0.88,
        brushType: 'flat',
        brushTip: 'flat',
      });
    }
    // Contorno superior/inferior sutil en lápiz 3D
    const corners = [
      [f.c[0] - f.u[0] - f.v[0], f.c[1] - f.u[1] - f.v[1], f.c[2] - f.u[2] - f.v[2]],
      [f.c[0] + f.u[0] - f.v[0], f.c[1] + f.u[1] - f.v[1], f.c[2] + f.u[2] - f.v[2]],
      [f.c[0] + f.u[0] + f.v[0], f.c[1] + f.u[1] + f.v[1], f.c[2] + f.u[2] + f.v[2]],
      [f.c[0] - f.u[0] + f.v[0], f.c[1] - f.u[1] + f.v[1], f.c[2] - f.u[2] + f.v[2]],
      [f.c[0] - f.u[0] - f.v[0], f.c[1] - f.u[1] - f.v[1], f.c[2] - f.u[2] - f.v[2]],
    ];
    pushStroke(corners, corners.map(() => f.n), {
      color: inkColor,
      width: 0.022,
      opacity: 0.78,
      brushType: 'ink',
      brushTip: 'pointed',
    });
  }
  return specs;
}

/**
 * Construye una receta JSON completa en la escena como trazos reales editables,
 * agrupados por nombre de pieza y con su primitiva guía vinculada en Guide3DManager.
 * Si se pasa previousGroupIds, reemplaza esas piezas de forma atómica (1 Undo).
 */
export function buildRecipeIntoScene({
  recipe,
  guideManager,
  strokeManager,
  previousGroupIds = [],
  recordUndo = true,
}) {
  const valid = validateRecipe(recipe);
  if (!valid) return { groupIds: [], entries: [], partCount: 0 };

  const removeSet = new Set(previousGroupIds);
  const removedEntries = [];
  if (removeSet.size > 0) {
    for (let i = strokeManager.strokes.length - 1; i >= 0; i--) {
      const s = strokeManager.strokes[i];
      if (removeSet.has(s.groupId)) {
        strokeManager._removeEntryFromScene(s);
        strokeManager.strokes.splice(i, 1);
        removedEntries.push(s);
      }
    }
  }

  const createdEntries = [];
  const createdGroupIds = [];
  const layerId = strokeManager.getActiveLayer()?.id ?? 1;

  for (const part of valid.parts) {
    const groupId = strokeManager.startNewGroup();
    strokeManager.renameGroup(groupId, part.name);
    createdGroupIds.push(groupId);

    // Crear primitiva guía en Guide3DManager y vincularla al grupo para que quede editable después
    if (guideManager) {
      const primType = primitiveTypeForPart(part.type);
      const center = new THREE.Vector3(part.position[0], part.position[1], part.position[2]);
      const avgSize = (part.size[0] + part.size[1] + part.size[2]) / 3;
      // Limpiar cualquier preview anterior antes de crear la guía de esta pieza
      guideManager.previewGuide = null;
      const guide = guideManager.buildPrimitiveGuide(primType, center, Math.max(0.35, avgSize * 0.65), true);
      if (guide?.root) {
        guide.root.rotation.y = part.rotationY;
        guide.root.updateMatrixWorld(true);
        if (guide.root.parent === guideManager.group) {
          guideManager.group.remove(guide.root);
        }
        guideManager.previewGuide = null;
        guideManager.bindGuideToGroup(groupId, guide);
      }
    }

    const specs = generatePartStrokeSpecs(part);
    for (const sp of specs) {
      const pressures = sp.points.map(() => 0.55);
      const tilts = sp.points.map(() => 0.25);
      const entry = strokeManager._createStrokeEntry({
        points: sp.points,
        normals: sp.normals,
        pressures,
        tilts,
        groupId,
        layerId,
        color: sp.color,
        baseWidth: sp.baseWidth,
        opacity: sp.opacity,
        brushType: sp.brushType,
        materialMode: sp.materialMode,
        mirrorX: false,
        capOpts: {
          brushTip: sp.brushTip,
          wcIntensity: sp.wcIntensity,
        },
      });
      strokeManager.strokes.push(entry);
      createdEntries.push(entry);
    }
  }

  if (recordUndo && (createdEntries.length > 0 || removedEntries.length > 0)) {
    strokeManager.undoStack.push({
      type: 'replace_batch',
      removed: removedEntries,
      added: createdEntries,
    });
    strokeManager.redoStack.length = 0;
  }

  strokeManager.syncLayerDepths();
  strokeManager._onChange(strokeManager.strokes.length);

  return {
    recipe: valid,
    groupIds: createdGroupIds,
    entries: createdEntries,
    partCount: valid.parts.length,
  };
}
