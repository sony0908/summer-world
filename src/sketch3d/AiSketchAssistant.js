/**
 * Motor cliente del Asistente IA bidireccional para Feather Web:
 * - Modo A ("IA parte"): crea una estructura base simple (5 a 10 piezas grandes) a partir de una idea.
 * - Modo B ("Yo parto"): analiza las piezas del artista (nombre, forma, plano 3D exacto, tamaño, posición, color)
 *   + una captura visual, y aplica detalles IA ENCIMA del plano exacto de cada pieza SIN mover ni deformar la estructura.
 * - Cada detalle IA vive en su propio grupo ("IA detalle: tejas", "IA detalle: ventana", etc.) con pinceles,
 *   paleta suave y capa activa del artista.
 * - Soporta: "Generar todo de nuevo", "Regenerar esta parte", bloqueo "Esto me gusta" por pieza,
 *   validación estricta pieza por pieza, y Undo atómico (1 Deshacer vuelve al detalle anterior).
 */
import * as THREE from 'three';

const VALID_HEX = /^#[0-9a-fA-F]{3,6}$/;
const VALID_BRUSH = new Set(['ink', 'flat']);
const VALID_TIP = new Set(['pointed', 'round', 'flat', 'chisel']);
const SOFT_PALETTE = ['#2b241d', '#9ad1c2', '#5d8ea8', '#c9965b', '#d8a24a', '#cf5444', '#e8e2d5'];

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

/**
 * Deduce el tipo semántico de una pieza a partir de su nombre, forma, tamaño y altura relativa.
 */
function inferPieceType(name, shape, size, centerY, sceneMaxY, sceneMinY) {
  const low = String(name || '').toLowerCase();
  if (/techo|teja|roof|tejado|cono|pirámide|piramide/.test(low)) return 'roof';
  if (/ventana|window|vidrio/.test(low)) return 'window';
  if (/puerta|door|entrada/.test(low)) return 'door';
  if (/pared|muro|wall|frente|fachada|casa|cubo/.test(low)) return 'wall';
  if (/árbol|arbol|copa|planta|tree/.test(low)) return 'tree';
  if (/letrero|cartel|sign/.test(low)) return 'sign';

  const spanY = Math.max(0.2, sceneMaxY - sceneMinY);
  const relY = (centerY - sceneMinY) / spanY;
  const area = size.w * size.h;

  if (shape === 'triangle' || (relY > 0.68 && size.w >= 0.9)) return 'roof';
  if (area < 0.65 && size.w < 0.95 && size.h < 0.95) return 'window';
  if (size.h > size.w * 1.25 && relY < 0.45 && area < 1.4) return 'door';
  return 'wall';
}

/**
 * Calcula una base ortonormal (origin, right, up, normal) y el tamaño local (w, h)
 * ajustada exactamente a los trazos de un grupo del usuario.
 */
function fitPlaneToStrokes(strokes, strokeManager) {
  const allPts = [];
  const avgNorm = new THREE.Vector3(0, 0, 0);

  for (const s of strokes) {
    const worldPts = strokeManager.getStrokeWorldPoints(s);
    for (const p of worldPts) allPts.push(p);
    if (s.normals && s.normals.length > 0) {
      for (const n of s.normals) avgNorm.add(n);
    }
  }
  if (allPts.length < 2) return null;

  if (avgNorm.lengthSq() < 1e-4) avgNorm.set(0, 0, 1);
  else avgNorm.normalize();

  // Ejes U (right) y V (up) sobre el plano de la pieza
  const refUp = Math.abs(avgNorm.y) > 0.92 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(refUp, avgNorm).normalize();
  const up = new THREE.Vector3().crossVectors(avgNorm, right).normalize();

  const origin = new THREE.Vector3();
  for (const p of allPts) origin.add(p);
  origin.divideScalar(allPts.length);

  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const rel = new THREE.Vector3();
  for (const p of allPts) {
    rel.subVectors(p, origin);
    const u = rel.dot(right);
    const v = rel.dot(up);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Centrar el origen exacto en la caja (u, v) de la pieza
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;
  origin.addScaledVector(right, midU).addScaledVector(up, midV);

  const w = Math.max(0.18, maxU - minU);
  const h = Math.max(0.18, maxV - minV);

  // Detectar si el contorno es más estrecho arriba (triángulo / techo)
  let topWidth = 0;
  let botWidth = 0;
  let topMin = Infinity, topMax = -Infinity, botMin = Infinity, botMax = -Infinity;
  for (const p of allPts) {
    rel.subVectors(p, origin);
    const u = rel.dot(right);
    const v = rel.dot(up);
    if (v > h * 0.20) {
      if (u < topMin) topMin = u;
      if (u > topMax) topMax = u;
    } else if (v < -h * 0.20) {
      if (u < botMin) botMin = u;
      if (u > botMax) botMax = u;
    }
  }
  if (topMax > topMin) topWidth = topMax - topMin;
  if (botMax > botMin) botWidth = botMax - botMin;

  let shape = 'rectangle';
  if (botWidth > 0.15 && topWidth < botWidth * 0.52) {
    shape = 'triangle';
  }

  return {
    origin,
    right,
    up,
    normal: avgNorm,
    size: { w, h },
    shape,
  };
}

/**
 * Extrae la lista estructurada de piezas del artista (ignorando grupos de detalle IA).
 */
export function extractScenePieces(strokeManager) {
  const byGroup = new Map();
  let sceneMinY = Infinity;
  let sceneMaxY = -Infinity;

  for (const s of strokeManager.strokes) {
    const meta = strokeManager.groupMeta.get(s.groupId);
    if (meta?.isAiDetail) continue;
    if (!byGroup.has(s.groupId)) byGroup.set(s.groupId, []);
    byGroup.get(s.groupId).push(s);
    const wPts = strokeManager.getStrokeWorldPoints(s);
    for (const p of wPts) {
      if (p.y < sceneMinY) sceneMinY = p.y;
      if (p.y > sceneMaxY) sceneMaxY = p.y;
    }
  }

  if (sceneMinY === Infinity) {
    sceneMinY = 0;
    sceneMaxY = 2;
  }

  // Mapa de detalles IA existentes por parentPieceId
  const detailByParent = new Map();
  for (const [gid, meta] of strokeManager.groupMeta.entries()) {
    if (meta?.isAiDetail && meta.parentPieceId != null) {
      const hasStrokes = strokeManager.strokes.some((s) => s.groupId === gid);
      if (hasStrokes) {
        detailByParent.set(meta.parentPieceId, { detailGroupId: gid, meta });
      }
    }
  }

  const pieces = [];
  const typeCounters = {};
  const sortedIds = Array.from(byGroup.keys()).sort((a, b) => a - b);

  for (const gid of sortedIds) {
    const groupStrokes = byGroup.get(gid);
    const fitted = fitPlaneToStrokes(groupStrokes, strokeManager);
    if (!fitted) continue;

    const meta = strokeManager.groupMeta.get(gid) || {};
    const rawName = meta.name || '';
    const pieceType = meta.pieceType || inferPieceType(rawName, fitted.shape, fitted.size, fitted.origin.y, sceneMaxY, sceneMinY);
    typeCounters[pieceType] = (typeCounters[pieceType] || 0) + 1;

    const defaultLabelMap = {
      roof: 'Techo',
      wall: 'Pared',
      window: 'Ventana',
      door: 'Puerta',
      tree: 'Árbol',
      sign: 'Letrero',
      other: 'Pieza',
    };
    const defaultLabel = `${defaultLabelMap[pieceType] || 'Pieza'}${typeCounters[pieceType] > 1 ? ` ${typeCounters[pieceType]}` : ''}`;
    const name = rawName || defaultLabel;
    const dominantColor = groupStrokes[0]?.color || '#2b241d';
    const existingDetail = detailByParent.get(gid) || null;

    pieces.push({
      pieceId: gid,
      name,
      pieceType,
      shape: fitted.shape,
      plane: {
        origin: [round3(fitted.origin.x), round3(fitted.origin.y), round3(fitted.origin.z)],
        right: [round3(fitted.right.x), round3(fitted.right.y), round3(fitted.right.z)],
        up: [round3(fitted.up.x), round3(fitted.up.y), round3(fitted.up.z)],
        normal: [round3(fitted.normal.x), round3(fitted.normal.y), round3(fitted.normal.z)],
      },
      _planeVecs: fitted,
      size: { w: round3(fitted.size.w), h: round3(fitted.size.h) },
      position: [round3(fitted.origin.x), round3(fitted.origin.y), round3(fitted.origin.z)],
      color: dominantColor,
      locked: Boolean(meta.aiLocked),
      hasDetail: Boolean(existingDetail),
      detailGroupId: existingDetail?.detailGroupId ?? null,
      detailStyle: existingDetail?.meta?.detailStyle || '',
      detailLevel: existingDetail?.meta?.detailLevel || 'poco',
      detailLabel: existingDetail?.meta?.detailLabel || '',
    });
  }

  return pieces;
}

/**
 * Alterna el bloqueo "Esto me gusta" en una pieza del usuario.
 */
export function setPieceAiLocked(strokeManager, pieceId, locked) {
  const prev = strokeManager.groupMeta.get(pieceId) || { name: '', locked: false };
  strokeManager.groupMeta.set(pieceId, { ...prev, aiLocked: Boolean(locked) });
}

/**
 * Valida y aplica detalles IA por pieza en UNA sola operación atómica de Undo (replace_batch).
 * - Nunca mueve ni modifica las piezas del usuario.
 * - Nunca toca piezas bloqueadas ("Esto me gusta").
 * - Si el detalle de una pieza viene mal formado, solo se rechaza esa pieza con aviso en español.
 */
export function applyPieceDetailsAtomic(strokeManager, pieceDetails, pieces, { targetPieceId = null, detailLevel = 'poco' } = {}) {
  const pieceMap = new Map(pieces.map((p) => [p.pieceId, p]));
  const warnings = [];

  // 1. Determinar qué piezas se van a actualizar (nunca bloqueadas)
  const targetPieceIds = new Set();
  if (targetPieceId != null) {
    const p = pieceMap.get(targetPieceId);
    if (!p) {
      return { appliedCount: 0, warnings: ['La pieza seleccionada ya no existe.'] };
    }
    if (p.locked) {
      return { appliedCount: 0, warnings: [`"${p.name}" está marcada con "Esto me gusta" (bloqueada). Desbloquéala primero si quieres regenerarla.`] };
    }
    targetPieceIds.add(p.pieceId);
  } else {
    for (const p of pieces) {
      if (!p.locked) targetPieceIds.add(p.pieceId);
    }
  }

  // 2. Validar estrictamente pieza por pieza antes de tocar la escena
  const validatedBlocks = [];
  for (const raw of (Array.isArray(pieceDetails) ? pieceDetails : [])) {
    const pid = Number(raw?.pieceId);
    const piece = pieceMap.get(pid);
    if (!piece) {
      warnings.push(`Se ignoró un detalle para una pieza desconocida (id ${raw?.pieceId}).`);
      continue;
    }
    if (!targetPieceIds.has(pid) || piece.locked) {
      continue; // Nunca tocar piezas bloqueadas ni fuera del alcance
    }
    const rawStrokes = Array.isArray(raw.strokes) ? raw.strokes : [];
    const validStrokes = [];
    for (const st of rawStrokes) {
      if (!st || !Array.isArray(st.uvPoints) || st.uvPoints.length < 2) continue;
      const uvClean = [];
      for (const pair of st.uvPoints) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const u = Number(pair[0]);
        const v = Number(pair[1]);
        if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
        uvClean.push([clamp(u, -0.49, 0.49), clamp(v, -0.49, 0.49)]);
      }
      if (uvClean.length < 2) continue;

      const brush = VALID_BRUSH.has(st.brush) ? st.brush : 'ink';
      const tip = VALID_TIP.has(st.tip) ? st.tip : (brush === 'flat' ? 'round' : 'pointed');
      const color = VALID_HEX.test(String(st.color || '')) ? st.color : '#2b241d';
      const width = clamp(Number(st.width) || 0.026, 0.012, 0.14);
      const opacity = clamp(Number(st.opacity) || 0.85, 0.25, 1.0);
      validStrokes.push({ brush, tip, color, width, opacity, uvPoints: uvClean });
    }

    if (validStrokes.length === 0) {
      warnings.push(`El detalle de "${piece.name}" vino incompleto y se descartó (el resto se aplicó bien).`);
      continue;
    }

    validatedBlocks.push({
      piece,
      detailLabel: String(raw.detailLabel || piece.name).trim().slice(0, 32),
      detailStyle: String(raw.detailStyle || 'detalle suave').trim().slice(0, 80),
      strokes: validStrokes,
    });
  }

  if (validatedBlocks.length === 0) {
    return {
      appliedCount: 0,
      warnings: warnings.length > 0 ? warnings : ['No se recibieron detalles válidos para aplicar.'],
    };
  }

  // 3. Quitar SOLO los detalles IA anteriores de las piezas que estamos reemplazando (nunca estructura ni bloqueadas)
  const replacedParentIds = new Set(validatedBlocks.map((b) => b.piece.pieceId));
  const removedEntries = [];
  for (let i = strokeManager.strokes.length - 1; i >= 0; i--) {
    const s = strokeManager.strokes[i];
    const meta = strokeManager.groupMeta.get(s.groupId);
    if (meta?.isAiDetail && replacedParentIds.has(meta.parentPieceId)) {
      strokeManager.strokes.splice(i, 1);
      strokeManager.group.remove(s.mesh);
      if (s.mirrorMesh) strokeManager.group.remove(s.mirrorMesh);
      removedEntries.push(s);
    }
  }

  // 4. Crear los nuevos grupos de detalle ("IA detalle: <etiqueta>") proyectados EXACTAMENTE sobre cada plano
  const addedEntries = [];
  const activeLayerId = strokeManager.getActiveLayer()?.id ?? 1;

  for (const block of validatedBlocks) {
    const { piece, detailLabel, detailStyle, strokes } = block;
    const { origin, right, up, normal, size } = piece._planeVecs;
    const detailGroupId = strokeManager.startNewGroup();
    const paletteUsed = Array.from(new Set(strokes.map((s) => s.color)));

    strokeManager.groupMeta.set(detailGroupId, {
      name: `IA detalle: ${detailLabel}`,
      locked: false,
      isAiDetail: true,
      parentPieceId: piece.pieceId,
      detailLabel,
      detailStyle,
      detailLevel,
      palette: paletteUsed,
    });

    for (const st of strokes) {
      // Proyectar cada (u, v) estrictamente en el plano exacto de la pieza (imposible que flote)
      const pts3D = st.uvPoints.map(([u, v]) =>
        origin.clone()
          .addScaledVector(right, u * size.w)
          .addScaledVector(up, v * size.h)
      );
      const normals3D = pts3D.map(() => normal.clone());
      const pressures = pts3D.map(() => 0.52);
      const tilts = pts3D.map(() => 0.1);

      const entry = strokeManager._createStrokeEntry({
        points: pts3D,
        normals: normals3D,
        pressures,
        tilts,
        groupId: detailGroupId,
        layerId: activeLayerId,
        color: st.color,
        baseWidth: st.width,
        opacity: st.opacity,
        brushType: st.brush,
        materialMode: strokeManager.materialMode,
        mirrorX: false,
        capOpts: {
          brushTip: st.tip,
          wcIntensity: strokeManager.watercolorIntensity,
          wcSeed: Math.random() * 100,
        },
      });
      strokeManager.strokes.push(entry);
      addedEntries.push(entry);
    }
  }

  // 5. Registrar TODO en UN solo paso de Undo atómico
  strokeManager.syncLayerDepths();
  strokeManager.undoStack.push({
    type: 'replace_batch',
    removed: removedEntries,
    added: addedEntries,
  });
  strokeManager.redoStack.length = 0;
  strokeManager._onChange(strokeManager.strokes.length);
  strokeManager._onLayersChange(strokeManager.layers, strokeManager._activeLayerId);

  return {
    appliedCount: validatedBlocks.length,
    strokeCount: addedEntries.length,
    warnings,
  };
}

/**
 * Aplica un blockout (Modo A: "IA parte") creando 5-12 piezas grandes editables por el artista.
 */
export function applyBlockoutAtomic(strokeManager, rawPieces) {
  const validPieces = Array.isArray(rawPieces) ? rawPieces.slice(0, 12) : [];
  if (validPieces.length === 0) return { pieceCount: 0, strokeCount: 0 };

  const addedEntries = [];
  const activeLayerId = strokeManager.getActiveLayer()?.id ?? 1;
  let pieceCount = 0;

  for (const p of validPieces) {
    if (!p?.plane || !Array.isArray(p.strokes) || p.strokes.length === 0) continue;
    const origin = new THREE.Vector3(...(p.plane.origin || [0, 1.5, 0]));
    const right = new THREE.Vector3(...(p.plane.right || [1, 0, 0])).normalize();
    const up = new THREE.Vector3(...(p.plane.up || [0, 1, 0])).normalize();
    const normal = new THREE.Vector3(...(p.plane.normal || [0, 0, 1])).normalize();
    const w = clamp(Number(p.size?.w) || 2.0, 0.25, 6.0);
    const h = clamp(Number(p.size?.h) || 1.6, 0.25, 6.0);

    const gid = strokeManager.startNewGroup();
    strokeManager.groupMeta.set(gid, {
      name: String(p.name || `Pieza ${pieceCount + 1}`).slice(0, 32),
      locked: false,
      isAiDetail: false,
      pieceType: String(p.pieceType || 'wall'),
    });

    let createdInPiece = 0;
    for (const st of p.strokes) {
      if (!Array.isArray(st.uvPoints) || st.uvPoints.length < 2) continue;
      const pts3D = st.uvPoints.map(([u, v]) =>
        origin.clone()
          .addScaledVector(right, clamp(Number(u) || 0, -0.55, 0.55) * w)
          .addScaledVector(up, clamp(Number(v) || 0, -0.55, 0.55) * h)
      );
      const normals3D = pts3D.map(() => normal.clone());
      const pressures = pts3D.map(() => 0.55);
      const tilts = pts3D.map(() => 0.1);
      const brush = VALID_BRUSH.has(st.brush) ? st.brush : 'ink';
      const tip = VALID_TIP.has(st.tip) ? st.tip : 'pointed';
      const color = VALID_HEX.test(String(st.color || '')) ? st.color : '#2b241d';

      const entry = strokeManager._createStrokeEntry({
        points: pts3D,
        normals: normals3D,
        pressures,
        tilts,
        groupId: gid,
        layerId: activeLayerId,
        color,
        baseWidth: clamp(Number(st.width) || 0.036, 0.015, 0.22),
        opacity: clamp(Number(st.opacity) || 0.92, 0.3, 1.0),
        brushType: brush,
        materialMode: strokeManager.materialMode,
        mirrorX: false,
        capOpts: { brushTip: tip, wcIntensity: strokeManager.watercolorIntensity, wcSeed: Math.random() * 100 },
      });
      strokeManager.strokes.push(entry);
      addedEntries.push(entry);
      createdInPiece++;
    }
    if (createdInPiece > 0) pieceCount++;
  }

  if (addedEntries.length > 0) {
    strokeManager.syncLayerDepths();
    strokeManager.undoStack.push({ type: 'add_batch', entries: addedEntries });
    strokeManager.redoStack.length = 0;
    strokeManager._onChange(strokeManager.strokes.length);
    strokeManager._onLayersChange(strokeManager.layers, strokeManager._activeLayerId);
  }
  return { pieceCount, strokeCount: addedEntries.length };
}

/**
 * Generador local de respaldo (cuando no hay conexión a /api/ai-sketch-assistant en pruebas locales):
 * Usa exactamente el mismo formato estructurado UV, respeta memoria de gusto y varía en cada regeneración.
 */
export function generateLocalAiFallback({ mode, idea, detailLevel, pieces, targetPieceId, memory, variantSeed = 0 }) {
  if (mode === 'blockout') {
    const label = idea || 'Casita de estudio';
    return {
      summary: `Estructura base de 6 piezas para "${label}" (modo local)`,
      pieces: [
        {
          name: 'Pared frontal',
          pieceType: 'wall',
          shape: 'rectangle',
          plane: { origin: [0, 1.1, 0.8], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1] },
          size: { w: 2.4, h: 1.9 },
          strokes: [
            { brush: 'flat', tip: 'flat', color: '#e8e2d5', width: 0.16, opacity: 0.82, uvPoints: [[-0.45, -0.35], [0.45, -0.35]] },
            { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.032, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]] },
          ],
        },
        {
          name: 'Pared lateral',
          pieceType: 'wall',
          shape: 'rectangle',
          plane: { origin: [1.2, 1.1, -0.2], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0] },
          size: { w: 2.0, h: 1.9 },
          strokes: [
            { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.032, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]] },
          ],
        },
        {
          name: 'Techo frontal',
          pieceType: 'roof',
          shape: 'triangle',
          plane: { origin: [0, 2.55, 0.82], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1] },
          size: { w: 2.8, h: 1.15 },
          strokes: [
            { brush: 'ink', tip: 'pointed', color: '#5d8ea8', width: 0.038, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0, 0.5], [0.5, -0.5], [-0.5, -0.5]] },
          ],
        },
        {
          name: 'Puerta',
          pieceType: 'door',
          shape: 'rectangle',
          plane: { origin: [-0.45, 0.65, 0.82], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1] },
          size: { w: 0.65, h: 1.0 },
          strokes: [
            { brush: 'ink', tip: 'pointed', color: '#6b5239', width: 0.028, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]] },
          ],
        },
        {
          name: 'Ventana 1',
          pieceType: 'window',
          shape: 'rectangle',
          plane: { origin: [0.55, 1.3, 0.82], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1] },
          size: { w: 0.62, h: 0.62 },
          strokes: [
            { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.026, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]] },
          ],
        },
        {
          name: 'Ventana 2',
          pieceType: 'window',
          shape: 'rectangle',
          plane: { origin: [1.22, 1.3, -0.2], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0] },
          size: { w: 0.62, h: 0.62 },
          strokes: [
            { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.026, opacity: 0.95, uvPoints: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]] },
          ],
        },
      ],
    };
  }

  // Modo B: detalle por piezas en UV local
  const activePieces = mode === 'detail_part' && targetPieceId != null
    ? pieces.filter((p) => p.pieceId === targetPieceId)
    : pieces.filter((p) => !p.locked);

  const countFactor = detailLevel === 'poco' ? 1 : (detailLevel === 'medio' ? 2 : 3);
  const approvedByType = new Map((memory?.approved || []).map((a) => [a.pieceType, a]));

  const pieceDetails = activePieces.map((p, idx) => {
    const approved = approvedByType.get(p.pieceType);
    const vIdx = (variantSeed + idx) % 3;
    const strokes = [];

    if (p.pieceType === 'roof') {
      const styleNames = ['tejas curvas suaves', 'líneas de tejas escalonadas', 'listones de techo madera'];
      const chosenStyle = approved ? approved.detailStyle : styleNames[vIdx];
      const rows = countFactor + 1;
      for (let r = 0; r < rows; r++) {
        const v = -0.30 + (r / Math.max(1, rows)) * 0.55;
        const halfSpan = p.shape === 'triangle' ? Math.max(0.10, (0.45 - v) * 0.45) : 0.38;
        const wave = vIdx === 0 ? 0.05 : (vIdx === 1 ? -0.04 : 0.0);
        strokes.push({
          brush: 'ink',
          tip: 'pointed',
          color: approved?.palette?.[0] || '#2b241d',
          width: 0.024,
          opacity: 0.86,
          uvPoints: [[-halfSpan, v], [-halfSpan * 0.35, v + wave], [halfSpan * 0.35, v - wave], [halfSpan, v]],
        });
      }
      // Suave toque acuarela en el techo
      strokes.push({
        brush: 'flat',
        tip: 'round',
        color: '#5d8ea8',
        width: 0.065,
        opacity: 0.55,
        uvPoints: [[-0.24, -0.18], [0.0, -0.12 + vIdx * 0.03], [0.24, -0.18]],
      });
      return { pieceId: p.pieceId, detailLabel: 'tejas', detailStyle: chosenStyle, strokes };
    }

    if (p.pieceType === 'window') {
      const styleNames = ['cruceta clásica y alféizar', 'marco con cortina suave', 'vidrio con brillo diagonal'];
      const chosenStyle = approved ? approved.detailStyle : styleNames[vIdx];
      strokes.push(
        { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.022, opacity: 0.9, uvPoints: [[-0.42, 0], [0.42, 0]] },
        { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.022, opacity: 0.9, uvPoints: [[0, -0.42], [0, 0.42]] }
      );
      if (countFactor >= 2 || vIdx === 2) {
        strokes.push({ brush: 'flat', tip: 'round', color: '#9ad1c2', width: 0.048, opacity: 0.52, uvPoints: [[-0.28, 0.25], [0.25, -0.22]] });
      }
      return { pieceId: p.pieceId, detailLabel: 'ventana', detailStyle: chosenStyle, strokes };
    }

    if (p.pieceType === 'door') {
      strokes.push(
        { brush: 'ink', tip: 'pointed', color: '#2b241d', width: 0.022, opacity: 0.88, uvPoints: [[-0.3, 0.12], [0.3, 0.12], [0.3, 0.38], [-0.3, 0.38], [-0.3, 0.12]] },
        { brush: 'ink', tip: 'round', color: '#d8a24a', width: 0.032, opacity: 0.95, uvPoints: [[0.24, -0.02], [0.27, -0.02]] }
      );
      return { pieceId: p.pieceId, detailLabel: 'puerta', detailStyle: 'panel madera y manilla', strokes };
    }

    // Pared u otra pieza: tablones / piedras suaves
    const styleNames = ['tablones suaves de madera', 'piedras de esquina en acuarela', 'vigas horizontales ligeras'];
    const chosenStyle = approved ? approved.detailStyle : styleNames[vIdx];
    const lines = countFactor + 1;
    for (let i = 0; i < lines; i++) {
      const v = -0.34 + (i / Math.max(1, lines - 1)) * 0.62;
      const shift = (vIdx - 1) * 0.06;
      strokes.push({
        brush: i === 0 ? 'flat' : 'ink',
        tip: i === 0 ? 'flat' : 'pointed',
        color: i === 0 ? '#c9965b' : '#6b5239',
        width: i === 0 ? 0.055 : 0.022,
        opacity: i === 0 ? 0.45 : 0.78,
        uvPoints: [[-0.36 + shift, v], [0.0, v + 0.015], [0.36 + shift, v]],
      });
    }
    return { pieceId: p.pieceId, detailLabel: 'pared', detailStyle: chosenStyle, strokes };
  });

  return {
    summary: `Detalles aplicados en ${pieceDetails.length} pieza(s) (nivel ${detailLevel})`,
    pieceDetails,
  };
}

export { SOFT_PALETTE };
