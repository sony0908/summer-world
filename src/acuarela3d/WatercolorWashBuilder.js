/**
 * Generador de manchas de acuarela 3D pegadas al plano activo.
 * Técnica: Lámina plana en coordenadas locales (u, v) del plano + textura Canvas 2D
 * calculada una sola vez al cerrar la forma usando campo de distancia al borde (EDT):
 * - Pigmento desigual en el interior (nubes de agua).
 * - Acumulación más oscura y saturada en el borde húmedo (pigment pooling).
 * - Centro más luminoso y aguado.
 * - Grano fino de papel algodón y sangrado suave en el contorno.
 * - Semitransparencia real para superponer capas de acuarela al orbitar 360°.
 */
import * as THREE from 'three';

// Ruido 2D rápido y determinista (sin dependencias externas)
function hash2D(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y, seed) {
  return valueNoise2D(x, y, seed) * 0.65 + valueNoise2D(x * 2.13 + 17.3, y * 2.13 - 9.1, seed + 31) * 0.35;
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hexToRgb(hex) {
  const c = new THREE.Color(hex || '#4a8db7');
  return { r: c.r * 255, g: c.g * 255, b: c.b * 255 };
}

/**
 * Transformada de distancia Chamfer en 2 pasadas (ultra rápida: ~2ms en 256×256).
 * Calcula la distancia aproximada en píxeles hacia el borde de una máscara binaria.
 */
function computeChamferDistance(mask, w, h, targetValue) {
  const INF = 1e6;
  const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    dist[i] = mask[i] === targetValue ? 0 : INF;
  }

  // Pasada adelante (arriba-izquierda -> abajo-derecha)
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[idx - w] + 1);
        if (x > 0) d = Math.min(d, dist[idx - w - 1] + 1.414);
        if (x < w - 1) d = Math.min(d, dist[idx - w + 1] + 1.414);
      }
      dist[idx] = d;
    }
  }

  // Pasada atrás (abajo-derecha -> arriba-izquierda)
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x < w - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < h - 1) {
        d = Math.min(d, dist[idx + w] + 1);
        if (x < w - 1) d = Math.min(d, dist[idx + w + 1] + 1.414);
        if (x > 0) d = Math.min(d, dist[idx + w - 1] + 1.414);
      }
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Construye una malla de relleno de acuarela en coordenadas locales (u, v) del plano.
 * @param {Array<{u:number, v:number}>} points Contorno cerrado en 2D del plano
 * @param {object} opts { color, opacity, seed, maxTexSize }
 * @returns {{ mesh: THREE.Mesh, bounds: object } | null}
 */
export function buildWatercolorWashMesh(points, opts = {}) {
  if (!points || points.length < 4) return null;

  const colorHex = opts.color || '#4a8db7';
  const baseOpacity = clamp01(typeof opts.opacity === 'number' ? opts.opacity : 0.76);
  const seed = typeof opts.seed === 'number' ? opts.seed : Math.floor(Math.random() * 99991);
  const maxTexSize = opts.maxTexSize || 256;

  // 1. Caja delimitadora en coordenadas locales (u, v)
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
    if (p.v < minV) minV = p.v;
    if (p.v > maxV) maxV = p.v;
  }

  const rawW = maxU - minU;
  const rawH = maxV - minV;
  if (rawW < 0.02 || rawH < 0.02) return null;

  // Margen para permitir sangrado orgánico de pigmento fuera de la tinta
  const pad = Math.max(0.04, Math.min(0.28, Math.max(rawW, rawH) * 0.12));
  const quadMinU = minU - pad;
  const quadMaxU = maxU + pad;
  const quadMinV = minV - pad;
  const quadMaxV = maxV + pad;
  const quadW = quadMaxU - quadMinU;
  const quadH = quadMaxV - quadMinV;

  // 2. Tamaño del lienzo 2D respetando proporción
  let texW, texH;
  if (quadW >= quadH) {
    texW = maxTexSize;
    texH = Math.max(64, Math.round((quadH / quadW) * maxTexSize));
  } else {
    texH = maxTexSize;
    texW = Math.max(64, Math.round((quadW / quadH) * maxTexSize));
  }

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // 3. Dibujar silueta del contorno para extraer máscara binaria exacta
  ctx.clearRect(0, 0, texW, texH);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const px = ((points[i].u - quadMinU) / quadW) * texW;
    // Invertir V porque en Canvas Y crece hacia abajo y en el plano 3D V crece hacia arriba
    const py = (1 - (points[i].v - quadMinV) / quadH) * texH;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill('nonzero');

  const imgData = ctx.getImageData(0, 0, texW, texH);
  const pixels = imgData.data;
  const total = texW * texH;
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    mask[i] = pixels[i * 4 + 3] > 90 ? 1 : 0;
  }

  // 4. Campo de distancia interior y exterior al contorno
  const distToOutside = computeChamferDistance(mask, texW, texH, 0);
  const distToInside = computeChamferDistance(mask, texW, texH, 1);

  // 5. Pintar acuarela orgánica píxel a píxel
  const baseRgb = hexToRgb(colorHex);
  // Color de borde más concentrado y ligeramente más frío/oscuro (efecto pigmento seco)
  const edgeR = Math.max(0, baseRgb.r * 0.68);
  const edgeG = Math.max(0, baseRgb.g * 0.66);
  const edgeB = Math.max(0, baseRgb.b * 0.72);
  // Color de centro más luminoso y aguado (mezclado hacia papel cálido)
  const lightR = baseRgb.r + (248 - baseRgb.r) * 0.28;
  const lightG = baseRgb.g + (243 - baseRgb.g) * 0.28;
  const lightB = baseRgb.b + (234 - baseRgb.b) * 0.26;

  const minSide = Math.min(texW, texH);
  const edgeBandPx = Math.max(4.5, Math.min(14, minSide * 0.085));
  const bleedPx = Math.max(2.2, Math.min(7.5, minSide * 0.04));

  // Dirección suave de lavado (como si la hoja estuviera levemente inclinada al secar)
  const gradAngle = hash2D(7, 13, seed) * Math.PI * 2;
  const gradDx = Math.cos(gradAngle);
  const gradDy = Math.sin(gradAngle);

  for (let y = 0; y < texH; y++) {
    const ny = y / texH;
    const row = y * texW;
    for (let x = 0; x < texW; x++) {
      const idx = row + x;
      const outD = distToInside[idx];
      if (outD > bleedPx + 4.5) {
        pixels[idx * 4 + 3] = 0;
        continue;
      }

      const nx = x / texW;
      const inside = mask[idx] === 1;
      const rawSd = inside ? distToOutside[idx] : -outD;

      // Ruidos orgánicos: nubes de agua, borde ondulado y grano de papel algodón
      const nCloud = fbm2(nx * 4.2, ny * 4.2, seed + 11);
      const nDetail = valueNoise2D(nx * 11.5, ny * 11.5, seed + 53);
      const nPaper = valueNoise2D(x * 0.42, y * 0.42, seed + 97);

      // Perturbación suave del borde para simular sangrado real en fibras de papel
      const sd = rawSd + (nDetail - 0.5) * bleedPx * 1.15;

      // Alpha suave con sangrado irregular en la frontera
      const borderAlpha = smoothstep(-bleedPx * 0.85, 1.8, sd);
      if (borderAlpha <= 0.004) {
        pixels[idx * 4 + 3] = 0;
        continue;
      }

      // Acumulación de pigmento en el borde húmedo (pigment pooling / anillo de secado)
      const normEdge = (sd - edgeBandPx * 0.32) / (edgeBandPx * 0.52);
      const edgeRing = Math.exp(-normEdge * normEdge) * (0.55 + 0.65 * nDetail);

      // Centro más claro y aguado + lavado desigual tipo nube
      const centerFactor = smoothstep(edgeBandPx * 0.5, edgeBandPx * 2.6, sd);
      const directionalWash = ((nx - 0.5) * gradDx + (ny - 0.5) * gradDy) * 0.22;
      const waterDilution = clamp01(centerFactor * (0.42 + 0.58 * nCloud + directionalWash));

      // Mezcla de color: base -> centro aguado -> borde oscuro concentrado
      let r = baseRgb.r + (lightR - baseRgb.r) * waterDilution;
      let g = baseRgb.g + (lightG - baseRgb.g) * waterDilution;
      let b = baseRgb.b + (lightB - baseRgb.b) * waterDilution;

      const poolWeight = clamp01(edgeRing * 0.72);
      r = r + (edgeR - r) * poolWeight;
      g = g + (edgeG - g) * poolWeight;
      b = b + (edgeB - b) * poolWeight;

      // Grano sutil de papel prensado en frío
      const paperGrain = (nPaper - 0.5) * 18;
      r = Math.max(0, Math.min(255, r + paperGrain));
      g = Math.max(0, Math.min(255, g + paperGrain * 0.96));
      b = Math.max(0, Math.min(255, b + paperGrain * 0.88));

      // Transparencia orgánica: más densa en el borde acumulado, más translúcida en el centro
      const washDensity = clamp01(
        0.74
        - waterDilution * 0.22
        + poolWeight * 0.26
        + (nPaper - 0.5) * 0.08
      );
      const finalAlpha = clamp01(borderAlpha * washDensity * baseOpacity);

      const p4 = idx * 4;
      pixels[p4] = r;
      pixels[p4 + 1] = g;
      pixels[p4 + 2] = b;
      pixels[p4 + 3] = Math.round(finalAlpha * 255);
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // 6. Crear textura GPU y lámina plana exactamente en las coordenadas (u, v) del plano
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const geometry = new THREE.PlaneGeometry(quadW, quadH);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Empuja la mancha apenas atrás en el z-buffer desde ambos lados para que la tinta siempre quede encima
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((quadMinU + quadMaxU) * 0.5, (quadMinV + quadMaxV) * 0.5, 0);
  mesh.name = 'WatercolorWash';

  return {
    mesh,
    bounds: { minU: quadMinU, maxU: quadMaxU, minV: quadMinV, maxV: quadMaxV },
  };
}
