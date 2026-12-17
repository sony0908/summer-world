import { SeededNoise } from '../core/noise.js';

export const PRESET_PLACES = [
  {
    id: 'villa_san_pedro',
    name: 'Villa San Pedro, Pucón',
    lat: -39.2689,
    lon: -71.7853,
    radius: 260,
    desc: 'Valle precordillerano entre Pucón y Huife, La Araucanía',
  },
  {
    id: 'pucon_centro',
    name: 'Pucón Centro (Plaza)',
    lat: -39.2768,
    lon: -71.9772,
    radius: 220,
    desc: 'Centro urbano junto al Lago Villarrica',
  },
  {
    id: 'caburgua',
    name: 'Playa Negra, Caburgua',
    lat: -39.1932,
    lon: -71.7975,
    radius: 175,
    desc: 'Orilla sur del Lago Caburgua',
  },
];

const EARTH_R = 6378137;

/**
 * Convierte lat/lon a coordenadas locales en metros (X = Este, Z = Sur, Y = Altura).
 */
export function latLonToLocal(lat, lon, originLat, originLon) {
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const x = ((lon - originLon) * Math.PI) / 180 * EARTH_R * cosLat;
  const z = -(((lat - originLat) * Math.PI) / 180 * EARTH_R);
  return { x, z };
}

function latLonToTileFloat(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const latRad = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function loadTileImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

/**
 * Descarga tiles satelitales reales de elevación AWS Mapzen Terrarium (sin API key, CORS abierto)
 * y construye un sampler bilineal suave getHeight(x, z) en metros locales.
 */
export async function fetchElevationSampler(originLat, originLon, worldSize = 360) {
  const zoom = 14;
  const half = worldSize * 0.5;
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const dLat = (half / EARTH_R) * (180 / Math.PI);
  const dLon = (half / (EARTH_R * cosLat)) * (180 / Math.PI);

  const tl = latLonToTileFloat(originLat + dLat, originLon - dLon, zoom);
  const br = latLonToTileFloat(originLat - dLat, originLon + dLon, zoom);

  const minTx = Math.floor(tl.x);
  const maxTx = Math.floor(br.x);
  const minTy = Math.floor(tl.y);
  const maxTy = Math.floor(br.y);

  const tilesX = maxTx - minTx + 1;
  const tilesY = maxTy - minTy + 1;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = tilesX * 256;
    canvas.height = tilesY * 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const jobs = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
        jobs.push(
          loadTileImage(url).then((img) => {
            ctx.drawImage(img, (tx - minTx) * 256, (ty - minTy) * 256);
          })
        );
      }
    }
    await Promise.all(jobs);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    // Decodificar Terrarium RGB -> metros sobre el nivel del mar
    const samplePixel = (px, py) => {
      const cx = Math.max(0, Math.min(canvas.width - 1, px));
      const cy = Math.max(0, Math.min(canvas.height - 1, py));
      const idx = (cy * canvas.width + cx) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      return r * 256 + g + b / 256 - 32768;
    };

    const sampleRawLatLon = (lat, lon) => {
      const tf = latLonToTileFloat(lat, lon, zoom);
      const fx = (tf.x - minTx) * 256;
      const fy = (tf.y - minTy) * 256;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const u = fx - x0;
      const v = fy - y0;
      const h00 = samplePixel(x0, y0);
      const h10 = samplePixel(x0 + 1, y0);
      const h01 = samplePixel(x0, y0 + 1);
      const h11 = samplePixel(x0 + 1, y0 + 1);
      return (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;
    };

    // Pre-muestrear en grilla suave 96x96 y aplicar 2 pasadas de suavizado ligero para eliminar escalones DEM
    const res = 96;
    let grid = new Float32Array((res + 1) * (res + 1));
    let minElev = Infinity;
    let maxElev = -Infinity;

    for (let gz = 0; gz <= res; gz++) {
      const wz = -half + (gz / res) * worldSize;
      const lat = originLat - (wz / EARTH_R) * (180 / Math.PI);
      for (let gx = 0; gx <= res; gx++) {
        const wx = -half + (gx / res) * worldSize;
        const lon = originLon + (wx / (EARTH_R * cosLat)) * (180 / Math.PI);
        const h = sampleRawLatLon(lat, lon);
        grid[gz * (res + 1) + gx] = h;
        if (h < minElev) minElev = h;
        if (h > maxElev) maxElev = h;
      }
    }

    // 2 pasadas de filtro suave 3x3 para colinas limpias estilo Ghibli (preservando el relieve real)
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float32Array(grid.length);
      for (let gz = 0; gz <= res; gz++) {
        for (let gx = 0; gx <= res; gx++) {
          let sum = 0;
          let wsum = 0;
          for (let dz = -1; dz <= 1; dz++) {
            const nz = Math.max(0, Math.min(res, gz + dz));
            for (let dx = -1; dx <= 1; dx++) {
              const nx = Math.max(0, Math.min(res, gx + dx));
              const w = dx === 0 && dz === 0 ? 4 : (dx === 0 || dz === 0 ? 2 : 1);
              sum += grid[nz * (res + 1) + nx] * w;
              wsum += w;
            }
          }
          next[gz * (res + 1) + gx] = sum / wsum;
        }
      }
      grid = next;
    }

    const centerH = grid[Math.floor(res / 2) * (res + 1) + Math.floor(res / 2)];
    const baseOffset = minElev;

    const getHeight = (x, z) => {
      const u = Math.max(0, Math.min(1, (x + half) / worldSize)) * res;
      const v = Math.max(0, Math.min(1, (z + half) / worldSize)) * res;
      const x0 = Math.min(res - 1, Math.floor(u));
      const z0 = Math.min(res - 1, Math.floor(v));
      const fx = u - x0;
      const fz = v - z0;
      const stride = res + 1;
      const h00 = grid[z0 * stride + x0];
      const h10 = grid[z0 * stride + x0 + 1];
      const h01 = grid[(z0 + 1) * stride + x0];
      const h11 = grid[(z0 + 1) * stride + x0 + 1];
      const h = (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
      return 2.0 + (h - baseOffset);
    };

    return {
      getHeight,
      source: 'Satélite real (DEM Terrarium)',
      minElevationM: Math.round(minElev),
      maxElevationM: Math.round(maxElev),
      centerElevationM: Math.round(centerH),
    };
  } catch (err) {
    console.warn('Elevación satelital no disponible, usando valle precordillerano procedural:', err);
    const noise = new SeededNoise(Math.abs(Math.round(originLat * 1000 + originLon * 1000)) || 3926);
    const getHeight = (x, z) => {
      const valley = Math.min(1, Math.hypot(x * 0.8, z * 1.15) / 145);
      const hills = noise.fbm2D(x * 0.011, z * 0.011, 3, 2.0, 0.48) * 16.0;
      return 2.2 + valley * valley * 14.0 + Math.max(0, hills) * (0.25 + 0.75 * valley);
    };
    return {
      getHeight,
      source: 'Relieve valle precordillerano (respaldo)',
      minElevationM: 285,
      maxElevationM: 325,
      centerElevationM: 295,
    };
  }
}

/**
 * Calcula un rectángulo orientado (OBB) limpio a partir de un polígono de edificio OSM,
 * alineado con el borde más largo para que la casa mire correctamente hacia su calle.
 */
function computeBuildingOBB(pts) {
  if (pts.length < 3) return null;
  let cx = 0;
  let cz = 0;
  const n = pts[0].x === pts[pts.length - 1].x && pts[0].z === pts[pts.length - 1].z
    ? pts.length - 1
    : pts.length;
  if (n < 3) return null;

  for (let i = 0; i < n; i++) {
    cx += pts[i].x;
    cz += pts[i].z;
  }
  cx /= n;
  cz /= n;

  // Encontrar la arista más larga para orientar la fachada principal
  let bestAngle = 0;
  let bestLenSq = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      bestAngle = Math.atan2(dz, dx);
    }
  }

  const cosA = Math.cos(-bestAngle);
  const sinA = Math.sin(-bestAngle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let i = 0; i < n; i++) {
    const dx = pts[i].x - cx;
    const dz = pts[i].z - cz;
    const u = dx * cosA - dz * sinA;
    const v = dx * sinA + dz * cosA;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const width = Math.max(3.6, Math.min(22.0, maxU - minU));
  const depth = Math.max(3.2, Math.min(18.0, maxV - minV));
  return { cx, cz, width, depth, angle: -bestAngle };
}

/**
 * Descarga vectores reales de OpenStreetMap (Overpass API) alrededor de originLat/originLon:
 * edificios, calles/caminos, ríos/agua y zonas de bosque/parque.
 */
export async function fetchOSMFeatures(originLat, originLon, radius = 175) {
  const query = `
[out:json][timeout:18];
(
  way["building"](around:${radius},${originLat},${originLon});
  way["highway"](around:${radius + 35},${originLat},${originLon});
  way["waterway"](around:${radius + 35},${originLat},${originLon});
  way["natural"="water"](around:${radius + 35},${originLat},${originLon});
  way["landuse"~"forest|meadow|grass|village_green"](around:${radius + 35},${originLat},${originLon});
  way["natural"="wood"](around:${radius + 35},${originLat},${originLon});
);
out body;
>;
out skel qt;
`.trim();

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];

  let data = null;
  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        data = await res.json();
        break;
      }
    } catch {
      // Intentar siguiente mirror
    }
  }

  const buildings = [];
  const roads = [];
  const waterways = [];
  const forests = [];

  if (!data || !Array.isArray(data.elements)) {
    return { buildings, roads, waterways, forests, source: 'Sin conexión a Overpass (modo respaldo)' };
  }

  const nodeMap = new Map();
  for (const el of data.elements) {
    if (el.type === 'node') {
      nodeMap.set(el.id, latLonToLocal(el.lat, el.lon, originLat, originLon));
    }
  }

  for (const el of data.elements) {
    if (el.type !== 'way' || !el.tags || !Array.isArray(el.nodes)) continue;
    const pts = [];
    for (const nid of el.nodes) {
      const p = nodeMap.get(nid);
      if (p) pts.push(p);
    }
    if (pts.length < 2) continue;

    if (el.tags.building) {
      const obb = computeBuildingOBB(pts);
      if (obb) {
        const levels = Math.max(1, Math.min(3, Number(el.tags['building:levels']) || 1));
        buildings.push({
          ...obb,
          levels,
          kind: el.tags.building,
          name: el.tags.name || '',
        });
      }
    } else if (el.tags.highway) {
      const hw = el.tags.highway;
      let width = 4.6;
      if (['primary', 'secondary', 'trunk'].includes(hw)) width = 8.0;
      else if (['tertiary', 'unclassified'].includes(hw)) width = 6.2;
      else if (['residential', 'living_street'].includes(hw)) width = 5.4;
      else if (['footway', 'path', 'track', 'cycleway'].includes(hw)) width = 2.8;
      roads.push({ pts, width, type: hw, name: el.tags.name || '' });
    } else if (el.tags.waterway || el.tags.natural === 'water') {
      waterways.push({
        pts,
        isArea: el.tags.natural === 'water',
        width: el.tags.waterway === 'river' ? 10.0 : 4.2,
      });
    } else if (el.tags.landuse === 'forest' || el.tags.natural === 'wood') {
      forests.push({ pts });
    }
  }

  return {
    buildings,
    roads,
    waterways,
    forests,
    source: 'OpenStreetMap en vivo',
  };
}
