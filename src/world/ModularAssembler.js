import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { colorizeGeometry } from '../shaders/celPropMaterial.js';
import {
  KIT_SPEC,
  DEFAULT_KIT_PALETTE,
  buildFacadeDetail,
  buildWallSolid,
  buildWallWindow,
  buildWallWindowShutter,
  buildWallDoor,
  buildWallTimberFrame,
  buildWallArchedDoor,
  buildWallArchedWindow,
  buildWallWoodPlanks,
  buildCornerPost,
  buildFoundationCell,
  buildRoofGable,
  buildRoofFlatTerrace,
  buildRoofPyramid,
  buildZincShedRoof,
  buildRoofDormer,
  buildPorchBay,
  buildChimney,
  buildExternalChimney,
  buildBalcony,
  buildExteriorStairs,
} from './ModularKit.js';
import {
  WINTER_PALETTE,
  buildWinterFacadeDetail,
  buildRoofSnowyGable,
  buildSnowyDormer,
  buildSnowyChimney,
  buildSnowyPorch,
  buildWaterwheel,
  buildWallLantern,
  buildWinterPiecesShowcase,
} from './WinterVillageKit.js';

export { buildWinterPiecesShowcase };

/**
 * Reglas explícitas de ensamblaje del Kit Modular:
 * 1. Casco continuo por bloque: cada volumen usa una sola masa de estuco, zócalo y vigas continuas
 *    (elimina por completo las costuras/líneas verticales entre módulos adyacentes en una fachada).
 * 2. Sellado automático de esquinas: todo vértice exterior o en L recibe un pilar continuo sin juntas.
 * 3. Cimentación continua hundida (-1.0m) bajo toda la planta baja.
 * 4. Techos herméticos acanalados (como cobertizo) o de tejas, siempre con margen de madera debajo.
 * 5. Anexos acoplados por socket con encastre profundo (EMBED) y detalles de fachada al ras.
 */
export const ASSEMBLY_RULES = [
  'Casco continuo por bloque (estuco, zócalo y vigas de entrepiso sin costuras verticales ni horizontales).',
  'Sellado automático de esquinas exteriores y uniones en L/T con pilares continuos de altura completa.',
  'Cimentación automática hundida (-1.0 m) en toda la planta baja para evitar casas flotando en colinas.',
  'Techos herméticos acanalados (estilo cobertizo) o de tejas opcionales, siempre con margen inferior de madera.',
  'Anexos acoplados por socket (porche, balcón, buhardilla, chimeneas, escalera) con encastre anti-rendijas.',
];

function placeGeo(geo, x, y, z, rotY = 0) {
  if (rotY !== 0) geo.rotateY(rotY);
  geo.translate(x, y, z);
  return geo;
}

function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const out = colorizeGeometry(g, color);
  g.dispose();
  return out;
}

/**
 * Ensambla un edificio 100% hermético y SIN líneas de separación entre módulos vecinos
 * a partir de un plano modular (blueprint).
 */
export function assembleModularBuilding(blueprint, seed = 1042) {
  const rand = mulberry32(seed);
  const pal = { ...DEFAULT_KIT_PALETTE, ...(blueprint.palette || {}) };
  const roofStyle = blueprint.roofStyle || 'corrugated';
  const { U, H, T } = KIT_SPEC;
  const parts = [];

  // -----------------------------------------------------------------------
  // REGLA 1: Mapa de ocupación 3D + Casco continuo sin costuras por bloque
  // -----------------------------------------------------------------------
  const occupied = new Map();
  const keyOf = (cx, cz, f) => `${cx},${cz},${f}`;
  const isOcc = (cx, cz, f) => occupied.has(keyOf(cx, cz, f));

  let minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let maxFloor = 0;

  for (const blk of blueprint.blocks) {
    for (let f = 0; f < blk.floors; f++) {
      maxFloor = Math.max(maxFloor, f);
      for (let ix = 0; ix < blk.cols; ix++) {
        for (let iz = 0; iz < blk.rows; iz++) {
          const cx = blk.x + ix;
          const cz = blk.z + iz;
          occupied.set(keyOf(cx, cz, f), blk);
          minX = Math.min(minX, cx);
          maxX = Math.max(maxX, cx);
          minZ = Math.min(minZ, cz);
          maxZ = Math.max(maxZ, cz);
        }
      }
    }
  }

  const centerX = ((minX + maxX + 1) * 0.5) * U;
  const centerZ = ((minZ + maxZ + 1) * 0.5) * U;
  const cellCenterX = (cx) => (cx + 0.5) * U - centerX;
  const cellCenterZ = (cz) => (cz + 0.5) * U - centerZ;

  // Construir 1 casco sólido continuo + zócalo continuo + vigas continuas por cada bloque (cero costuras)
  for (const blk of blueprint.blocks) {
    const bw = blk.cols * U + T;
    const bd = blk.rows * U + T;
    const bh = blk.floors * H;
    const bx = (blk.x + blk.cols * 0.5) * U - centerX;
    const bz = (blk.z + blk.rows * 0.5) * U - centerZ;

    // Masa continua de estuco (o madera oscura si el bloque es de tablones)
    const bodyCol = blk.defaultWall === 'planks' ? pal.woodDark : pal.wall;
    parts.push(box(bw, bh, bd, bx, bh * 0.5, bz, bodyCol));

    // Cimentación continua hundida -1.0m + zócalo continuo de piedra
    parts.push(placeGeo(buildFoundationCell(pal, blk.cols, blk.rows), bx, 0, bz));
    parts.push(box(bw + 0.04, 0.30, bd + 0.04, bx, 0.15, bz, pal.plinth));

    // Viga perimetral continua en la parte superior de cada piso
    for (let f = 1; f <= blk.floors; f++) {
      parts.push(box(bw + 0.04, 0.14, bd + 0.04, bx, f * H - 0.07, bz, pal.wood));
    }
  }

  // -----------------------------------------------------------------------
  // DETALLES DE FACHADA EN CADA MÓDULO EXTERIOR (sin duplicar estuco)
  // -----------------------------------------------------------------------
  const openingMap = new Map();
  for (const op of (blueprint.openings || [])) {
    openingMap.set(`${op.cx},${op.cz},${op.floor},${op.side}`, op);
  }

  // Cara exterior del casco continuo está en U*0.5 + T*0.5 desde el centro de la celda
  const faceDist = U * 0.5 + T * 0.5;
  const SIDES = [
    { id: 'S', dx: 0, dz: 1, offX: 0, offZ: faceDist, rotY: 0 },
    { id: 'N', dx: 0, dz: -1, offX: 0, offZ: -faceDist, rotY: Math.PI },
    { id: 'E', dx: 1, dz: 0, offX: faceDist, offZ: 0, rotY: Math.PI * 0.5 },
    { id: 'W', dx: -1, dz: 0, offX: -faceDist, offZ: 0, rotY: -Math.PI * 0.5 },
  ];

  // Mapa de alturas máximas por vértice de esquina para pilares continuos de 1 sola pieza
  const cornerMaxFloor = new Map(); // "vx,vz" -> maxFloorCount

  for (let f = 0; f <= maxFloor; f++) {
    const floorY = f * H;
    const hasPlinth = f === 0;

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const blk = occupied.get(keyOf(cx, cz, f));
        if (!blk) continue;

        const wx = cellCenterX(cx);
        const wz = cellCenterZ(cz);

        for (const side of SIDES) {
          if (isOcc(cx + side.dx, cz + side.dz, f)) continue;

          const custom = openingMap.get(`${cx},${cz},${f},${side.id}`);
          const detailType = custom?.type || blk.defaultWall || 'solid';
          const detailGeo = buildFacadeDetail(detailType, pal, {
            hasPlinth,
            flowerbox: custom?.flowerbox !== false,
            blindDrop: 0.24 + rand() * 0.28,
          }) || buildWinterFacadeDetail(detailType, pal, { hasPlinth });
          if (detailGeo) {
            parts.push(placeGeo(detailGeo, wx + side.offX, floorY, wz + side.offZ, side.rotY));
          }

          // Registrar vértices exteriores para pilares esquineros continuos
          const verts = side.id === 'S'
            ? [[cx, cz + 1], [cx + 1, cz + 1]]
            : side.id === 'N'
              ? [[cx, cz], [cx + 1, cz]]
              : side.id === 'E'
                ? [[cx + 1, cz], [cx + 1, cz + 1]]
                : [[cx, cz], [cx, cz + 1]];

          for (const [vx, vz] of verts) {
            const c00 = isOcc(vx - 1, vz - 1, f) ? 1 : 0;
            const c10 = isOcc(vx, vz - 1, f) ? 1 : 0;
            const c01 = isOcc(vx - 1, vz, f) ? 1 : 0;
            const c11 = isOcc(vx, vz, f) ? 1 : 0;
            const count = c00 + c10 + c01 + c11;
            const isCorner = count === 1 || count === 3 || (count === 2 && c00 === c11);
            if (!isCorner) continue;
            const k = `${vx},${vz}`;
            cornerMaxFloor.set(k, Math.max(cornerMaxFloor.get(k) || 0, f + 1));
          }
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // REGLA 2: Pilares esquineros CONTINUOS de piso a techo (sin corte entre pisos)
  // -----------------------------------------------------------------------
  for (const [k, floorCount] of cornerMaxFloor.entries()) {
    const [vx, vz] = k.split(',').map(Number);
    const px = vx * U - centerX;
    const pz = vz * U - centerZ;
    parts.push(placeGeo(buildCornerPost(pal, floorCount * H, { hasPlinth: true }), px, 0, pz));
  }

  // -----------------------------------------------------------------------
  // REGLA 4: Techos herméticos por bloque (acanalado, tejas o nevado alpino)
  // -----------------------------------------------------------------------
  for (const blk of blueprint.blocks) {
    const bx = (blk.x + blk.cols * 0.5) * U - centerX;
    const bz = (blk.z + blk.rows * 0.5) * U - centerZ;
    const roofY = blk.floors * H;
    const blkRoofStyle = blk.roofStyle || roofStyle;

    if (blk.roof === 'flat') {
      parts.push(placeGeo(buildRoofFlatTerrace(blk.cols, blk.rows, pal), bx, roofY, bz));
    } else if (blk.roof === 'pyramid') {
      const rp = buildRoofPyramid(blk.cols, blk.rows, pal, {
        peakHeight: blk.peakHeight ?? 1.75,
        roofStyle: blkRoofStyle === 'snowy' ? 'tiles' : blkRoofStyle,
      });
      parts.push(placeGeo(rp, bx, roofY, bz));
    } else if (blk.roof === 'zinc') {
      const rot = blk.roofRotY ?? 0;
      const rz = buildZincShedRoof(blk.cols, blk.rows, pal, {
        roofStyle: blkRoofStyle === 'snowy' ? 'corrugated' : blkRoofStyle,
        useZincColor: blk.useZincColor !== false,
      });
      parts.push(placeGeo(rz, bx, roofY, bz, rot));
    } else if (blk.roof === 'snowy_gable' || blkRoofStyle === 'snowy') {
      const axis = blk.roofAxis || 'z';
      if (axis === 'x') {
        const rg = buildRoofSnowyGable(blk.rows, blk.cols, pal, { ridgeHeight: blk.ridgeHeight });
        parts.push(placeGeo(rg, bx, roofY, bz, Math.PI * 0.5));
      } else {
        const rg = buildRoofSnowyGable(blk.cols, blk.rows, pal, { ridgeHeight: blk.ridgeHeight });
        parts.push(placeGeo(rg, bx, roofY, bz, 0));
      }
    } else {
      const axis = blk.roofAxis || 'z';
      if (axis === 'x') {
        const rg = buildRoofGable(blk.rows, blk.cols, pal, {
          ridgeHeight: blk.ridgeHeight,
          roofStyle: blkRoofStyle,
        });
        parts.push(placeGeo(rg, bx, roofY, bz, Math.PI * 0.5));
      } else {
        const rg = buildRoofGable(blk.cols, blk.rows, pal, {
          ridgeHeight: blk.ridgeHeight,
          roofStyle: blkRoofStyle,
        });
        parts.push(placeGeo(rg, bx, roofY, bz, 0));
      }
    }
  }

  // -----------------------------------------------------------------------
  // REGLA 5: Anexos acoplados por socket con encastre profundo
  // -----------------------------------------------------------------------
  for (const att of (blueprint.attachments || [])) {
    const sideInfo = SIDES.find((s) => s.id === (att.side || 'S')) || SIDES[0];
    const ax = cellCenterX(att.cx ?? 0);
    const az = cellCenterZ(att.cz ?? 0);
    const ay = (att.floor ?? 0) * H;
    const isSnow = roofStyle === 'snowy';

    if (att.type === 'porch' || att.type === 'snowy_porch') {
      const span = att.spanCols ?? 1;
      const centerShift = (span - 1) * U * 0.5;
      const sx = ax + sideInfo.offX + (sideInfo.id === 'S' || sideInfo.id === 'N' ? centerShift : 0);
      const sz = az + sideInfo.offZ + (sideInfo.id === 'E' || sideInfo.id === 'W' ? centerShift : 0);
      const porchGeo = (isSnow || att.type === 'snowy_porch')
        ? buildSnowyPorch(pal, span)
        : buildPorchBay(pal, span, { roofStyle });
      parts.push(placeGeo(porchGeo, sx, ay, sz, sideInfo.rotY));
    } else if (att.type === 'balcony') {
      parts.push(placeGeo(buildBalcony(pal), ax + sideInfo.offX, ay, az + sideInfo.offZ, sideInfo.rotY));
    } else if (att.type === 'dormer' || att.type === 'snowy_dormer') {
      const roofY = (att.floor ?? 1) * H + (att.yOffset ?? 0.35);
      const dGeo = (isSnow || att.type === 'snowy_dormer')
        ? buildSnowyDormer(pal)
        : buildRoofDormer(pal, { roofStyle });
      parts.push(placeGeo(
        dGeo,
        ax + sideInfo.offX * 0.52,
        roofY,
        az + sideInfo.offZ * 0.52,
        sideInfo.rotY,
      ));
    } else if (att.type === 'chimney' || att.type === 'snowy_chimney') {
      const roofY = (att.floor ?? 1) * H + (att.yOffset ?? 0.55);
      const cGeo = (isSnow || att.type === 'snowy_chimney')
        ? buildSnowyChimney(pal, att.height ?? 1.95)
        : buildChimney(pal, att.height ?? 1.85);
      parts.push(placeGeo(
        cGeo,
        ax + (att.offsetX ?? 0),
        roofY,
        az + (att.offsetZ ?? 0),
      ));
    } else if (att.type === 'waterwheel') {
      parts.push(placeGeo(
        buildWaterwheel(pal, att.radius ?? 1.28),
        ax + sideInfo.offX,
        att.yOffset ?? 1.25,
        az + sideInfo.offZ,
        sideInfo.rotY,
      ));
    } else if (att.type === 'wall_lantern') {
      parts.push(placeGeo(
        buildWallLantern(pal),
        ax + sideInfo.offX,
        ay + (att.yOffset ?? 1.75),
        az + sideInfo.offZ,
        sideInfo.rotY,
      ));
    } else if (att.type === 'ext_chimney') {
      parts.push(placeGeo(
        buildExternalChimney(pal, att.floors ?? 2),
        ax + sideInfo.offX,
        0,
        az + sideInfo.offZ,
        sideInfo.rotY,
      ));
    } else if (att.type === 'stairs') {
      parts.push(placeGeo(
        buildExteriorStairs(pal),
        ax + sideInfo.offX,
        ay,
        az + sideInfo.offZ,
        sideInfo.rotY,
      ));
    }
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

// =========================================================================
// CONSTRUCTOR INTERACTIVO DE COMBINACIONES MODULARES
// =========================================================================

export const DEFAULT_BUILDER_CONFIG = {
  layout: 'cottage_2x2',   // 'cottage_2x2' | 'long_3x2' | 'l_shape' | 'villa_tower'
  floors: 1,               // 1 | 2
  roofStyle: 'corrugated', // 'corrugated' (como cobertizo) | 'tiles' (tejas)
  roofShape: 'gable',      // 'gable' | 'pyramid'
  roofColor: 0xc96b4b,     // Terracota | Azul pizarra | Zinc | Ocre
  doorType: 'arched_door', // 'arched_door' | 'door'
  windowType: 'shutter',   // 'shutter' | 'window' | 'arched_window'
  sideWall: 'timber',      // 'solid' | 'timber' | 'planks'
  hasPorch: true,
  hasBalcony: false,
  hasDormer: true,
  hasChimney: true,
  hasExtChimney: false,
  hasShed: false,
};

/**
 * Genera un edificio modular hermético a partir de la configuración del Constructor Interactivo.
 */
export function assembleCustomModularCombo(cfg = DEFAULT_BUILDER_CONFIG, seed = 1042) {
  const c = { ...DEFAULT_BUILDER_CONFIG, ...cfg };
  const blocks = [];
  const openings = [];
  const attachments = [];

  const mainRoof = c.roofShape === 'pyramid' ? 'pyramid' : 'gable';

  if (c.layout === 'long_3x2') {
    blocks.push({ x: 0, z: 0, cols: 3, rows: 2, floors: c.floors, roof: mainRoof, roofAxis: 'x', defaultWall: c.sideWall });
    openings.push(
      { cx: 1, cz: 1, floor: 0, side: 'S', type: c.doorType },
      { cx: 0, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 2, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 2, cz: 0, floor: 0, side: 'E', type: c.windowType, flowerbox: false },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: c.windowType, flowerbox: false },
      { cx: 1, cz: 0, floor: 0, side: 'N', type: c.windowType, flowerbox: false },
    );
    if (c.floors >= 2) {
      openings.push(
        { cx: 0, cz: 1, floor: 1, side: 'S', type: c.windowType, flowerbox: true },
        { cx: 1, cz: 1, floor: 1, side: 'S', type: c.hasBalcony ? 'door' : c.windowType, flowerbox: true },
        { cx: 2, cz: 1, floor: 1, side: 'S', type: c.windowType, flowerbox: true },
      );
    }
    if (c.hasPorch) attachments.push({ type: 'porch', cx: 1, cz: 1, floor: 0, side: 'S', spanCols: 1 });
    if (c.hasBalcony && c.floors >= 2) attachments.push({ type: 'balcony', cx: 1, cz: 1, floor: 1, side: 'S' });
    if (c.hasDormer && mainRoof === 'gable') attachments.push({ type: 'dormer', cx: 1, cz: 1, floor: c.floors, side: 'S', yOffset: 0.42 });
    if (c.hasChimney) attachments.push({ type: 'chimney', cx: 0, cz: 0, floor: c.floors, yOffset: 0.78, height: 1.8 });
    if (c.hasExtChimney) attachments.push({ type: 'ext_chimney', cx: 0, cz: 1, floor: 0, side: 'W', floors: c.floors });
    if (c.hasShed) {
      blocks.push({ x: 3, z: 0, cols: 1, rows: 1, floors: 1, roof: 'zinc', defaultWall: 'planks' });
      openings.push({ cx: 3, cz: 0, floor: 0, side: 'S', type: 'door' });
    }
  } else if (c.layout === 'l_shape') {
    blocks.push(
      { x: 0, z: 0, cols: 2, rows: 2, floors: c.floors, roof: mainRoof, roofAxis: 'z', defaultWall: c.sideWall },
      { x: 2, z: 1, cols: 2, rows: 1, floors: 1, roof: 'gable', roofAxis: 'x', defaultWall: c.sideWall },
    );
    openings.push(
      { cx: 0, cz: 1, floor: 0, side: 'S', type: c.doorType },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 2, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 3, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: false },
      { cx: 3, cz: 1, floor: 0, side: 'E', type: c.windowType, flowerbox: true },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: c.windowType, flowerbox: false },
    );
    if (c.floors >= 2) {
      openings.push(
        { cx: 0, cz: 1, floor: 1, side: 'S', type: c.hasBalcony ? 'door' : c.windowType, flowerbox: true },
        { cx: 1, cz: 1, floor: 1, side: 'S', type: c.windowType, flowerbox: true },
        { cx: 1, cz: 0, floor: 1, side: 'E', type: 'arched_window' },
      );
    }
    if (c.hasPorch) attachments.push({ type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 2 });
    if (c.hasBalcony && c.floors >= 2) attachments.push({ type: 'balcony', cx: 0, cz: 1, floor: 1, side: 'S' });
    if (c.hasDormer && mainRoof === 'gable') attachments.push({ type: 'dormer', cx: 1, cz: 1, floor: c.floors, side: 'E', yOffset: 0.40 });
    if (c.hasChimney) attachments.push({ type: 'chimney', cx: 1, cz: 0, floor: c.floors, yOffset: 0.78, height: 1.85 });
    if (c.hasExtChimney) attachments.push({ type: 'ext_chimney', cx: 0, cz: 0, floor: 0, side: 'W', floors: c.floors });
    if (c.hasShed) {
      blocks.push({ x: 2, z: 0, cols: 1, rows: 1, floors: 1, roof: 'zinc', defaultWall: 'planks' });
      openings.push({ cx: 2, cz: 0, floor: 0, side: 'E', type: 'door' });
    }
  } else if (c.layout === 'villa_tower') {
    blocks.push(
      { x: 0, z: 0, cols: 2, rows: 2, floors: c.floors, roof: mainRoof, roofAxis: 'z', defaultWall: c.sideWall },
      { x: 2, z: 0, cols: 1, rows: 1, floors: Math.max(2, c.floors + 1), roof: 'pyramid', peakHeight: 1.75, defaultWall: c.sideWall },
    );
    const towerTop = Math.max(2, c.floors + 1) - 1;
    openings.push(
      { cx: 0, cz: 1, floor: 0, side: 'S', type: c.doorType },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: c.windowType, flowerbox: true },
      { cx: 2, cz: 0, floor: towerTop, side: 'S', type: 'arched_window' },
      { cx: 2, cz: 0, floor: towerTop, side: 'E', type: 'arched_window' },
      { cx: 2, cz: 0, floor: towerTop, side: 'W', type: 'arched_window' },
    );
    if (c.floors >= 2) {
      openings.push(
        { cx: 0, cz: 1, floor: 1, side: 'S', type: c.hasBalcony ? 'door' : c.windowType, flowerbox: true },
        { cx: 1, cz: 1, floor: 1, side: 'S', type: c.windowType, flowerbox: true },
      );
    }
    if (c.hasPorch) attachments.push({ type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 1 });
    if (c.hasBalcony && c.floors >= 2) attachments.push({ type: 'balcony', cx: 0, cz: 1, floor: 1, side: 'S' });
    if (c.hasDormer && mainRoof === 'gable') attachments.push({ type: 'dormer', cx: 1, cz: 1, floor: c.floors, side: 'S', yOffset: 0.36 });
    if (c.hasChimney) attachments.push({ type: 'chimney', cx: 0, cz: 0, floor: c.floors, yOffset: 0.78, height: 1.8 });
    if (c.hasExtChimney) attachments.push({ type: 'ext_chimney', cx: 0, cz: 0, floor: 0, side: 'W', floors: c.floors });
    if (c.hasShed) {
      blocks.push({ x: 2, z: 1, cols: 1, rows: 1, floors: 1, roof: 'zinc', defaultWall: 'planks' });
      openings.push({ cx: 2, cz: 1, floor: 0, side: 'S', type: 'door' });
    }
  } else {
    // cottage_2x2
    blocks.push({ x: 0, z: 0, cols: 2, rows: 2, floors: c.floors, roof: mainRoof, roofAxis: 'z', defaultWall: c.sideWall });
    openings.push(
      { cx: 0, cz: 1, floor: 0, side: 'S', type: c.doorType },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: c.windowType, flowerbox: true },
      { cx: 1, cz: 0, floor: 0, side: 'E', type: c.windowType, flowerbox: true },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: c.windowType, flowerbox: false },
      { cx: 0, cz: 0, floor: 0, side: 'N', type: c.windowType, flowerbox: false },
    );
    if (c.floors >= 2) {
      openings.push(
        { cx: 0, cz: 1, floor: 1, side: 'S', type: c.hasBalcony ? 'door' : c.windowType, flowerbox: true },
        { cx: 1, cz: 1, floor: 1, side: 'S', type: c.windowType, flowerbox: true },
      );
    }
    if (c.hasPorch) attachments.push({ type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 1 });
    if (c.hasBalcony && c.floors >= 2) attachments.push({ type: 'balcony', cx: 0, cz: 1, floor: 1, side: 'S' });
    if (c.hasDormer && mainRoof === 'gable') attachments.push({ type: 'dormer', cx: 1, cz: 1, floor: c.floors, side: 'E', yOffset: 0.42 });
    if (c.hasChimney) attachments.push({ type: 'chimney', cx: 0, cz: 0, floor: c.floors, yOffset: 0.85, offsetX: -0.35, height: 1.75 });
    if (c.hasExtChimney) attachments.push({ type: 'ext_chimney', cx: 0, cz: 0, floor: 0, side: 'W', floors: c.floors });
    if (c.hasShed) {
      blocks.push({ x: 2, z: 0, cols: 1, rows: 1, floors: 1, roof: 'zinc', defaultWall: 'planks' });
      openings.push({ cx: 2, cz: 0, floor: 0, side: 'S', type: 'door' });
    }
  }

  return assembleModularBuilding({
    roofStyle: c.roofStyle,
    palette: {
      wall: 0xefe6d2,
      roof: c.roofColor,
      shutter: 0x956c4c,
    },
    blocks,
    openings,
    attachments,
  }, seed);
}

// =========================================================================
// ENSAMBLAJES PREDEFINIDOS DE DEMOSTRACIÓN
// =========================================================================

export function assembleModularCottage(seed = 1042) {
  return assembleCustomModularCombo({
    layout: 'cottage_2x2',
    floors: 1,
    roofStyle: 'corrugated',
    roofShape: 'gable',
    roofColor: 0xc96c4c,
    doorType: 'arched_door',
    windowType: 'shutter',
    sideWall: 'timber',
    hasPorch: true,
    hasDormer: true,
    hasChimney: true,
  }, seed);
}

export function assembleModularLInn(seed = 2042) {
  return assembleCustomModularCombo({
    layout: 'l_shape',
    floors: 2,
    roofStyle: 'tiles',
    roofShape: 'gable',
    roofColor: 0x5c7180,
    doorType: 'arched_door',
    windowType: 'shutter',
    sideWall: 'solid',
    hasPorch: true,
    hasBalcony: true,
    hasDormer: false,
    hasChimney: true,
  }, seed);
}

export function assembleModularLookoutVilla(seed = 3042) {
  return assembleCustomModularCombo({
    layout: 'villa_tower',
    floors: 1,
    roofStyle: 'corrugated',
    roofShape: 'gable',
    roofColor: 0xc96b4b,
    doorType: 'arched_door',
    windowType: 'shutter',
    sideWall: 'timber',
    hasPorch: true,
    hasDormer: true,
    hasChimney: false,
    hasExtChimney: true,
    hasShed: true,
  }, seed);
}

/**
 * Muestra las 20 piezas individuales del Kit Modular (incluyendo techo acanalado Y techo de tejas).
 */
export function buildModularPiecesShowcase() {
  const pal = DEFAULT_KIT_PALETTE;
  const items = [
    // Fila 1 (delantera): Muros, puertas y ventanas (8 piezas)
    { geo: buildWallSolid(pal), pos: [-8.8, 0, 5.4] },
    { geo: buildWallTimberFrame(pal), pos: [-6.3, 0, 5.4] },
    { geo: buildWallWoodPlanks(pal), pos: [-3.8, 0, 5.4] },
    { geo: buildWallWindow(pal), pos: [-1.3, 0, 5.4] },
    { geo: buildWallWindowShutter(pal, { flowerbox: true }), pos: [1.3, 0, 5.4] },
    { geo: buildWallArchedWindow(pal, { hasPlinth: true }), pos: [3.8, 0, 5.4] },
    { geo: buildWallDoor(pal), pos: [6.3, 0, 5.4] },
    { geo: buildWallArchedDoor(pal), pos: [8.8, 0, 5.4] },

    // Fila 2 (media): Pilares y anexos acoplables (7 piezas)
    { geo: buildCornerPost(pal), pos: [-7.5, 0, 0.2] },
    { geo: buildPorchBay(pal, 1, { roofStyle: 'corrugated' }), pos: [-4.8, 0, 0.2] },
    { geo: buildBalcony(pal), pos: [-1.6, 1.1, 0.2] },
    { geo: buildRoofDormer(pal, { roofStyle: 'corrugated' }), pos: [1.2, 0.2, 0.2] },
    { geo: buildChimney(pal, 1.85), pos: [3.6, 0.45, 0.2] },
    { geo: buildExternalChimney(pal, 1), pos: [5.6, 0.8, 0.2] },
    { geo: buildExteriorStairs(pal), pos: [8.0, 0, -0.2] },

    // Fila 3 (trasera): 4 tipos de techos (acanalado cobertizo, tejas, piramidal, zinc 1 agua)
    { geo: buildRoofGable(2, 2, pal, { roofStyle: 'corrugated' }), pos: [-7.2, 0.2, -5.6] },
    { geo: buildRoofGable(2, 2, pal, { roofStyle: 'tiles' }), pos: [-1.6, 0.2, -5.6] },
    { geo: buildRoofPyramid(1, 1, pal, { roofStyle: 'corrugated' }), pos: [3.2, 0.2, -5.6] },
    { geo: buildZincShedRoof(1, 1, pal, { roofStyle: 'corrugated' }), pos: [7.0, 0.4, -5.6] },
  ];

  const placed = items.map((it) => placeGeo(it.geo, it.pos[0], it.pos[1], it.pos[2]));
  const merged = mergeGeometries(placed, false);
  placed.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

// =========================================================================
// ENSAMBLAJES DE LA ALDEA NEVADA (EXTRAÍDOS DE Midnight_Village_V2.jpeg)
// =========================================================================

/**
 * Molino de agua nevado (inspirado en la casa principal junto al río de Midnight_Village_V2):
 * base de piedra, 2 pisos, techo alpino nevado empinado, 2 buhardillas nevadas, chimenea nevada,
 * anexo lateral entramado y rueda hidráulica de madera.
 */
export function assembleSnowyWatermill(seed = 4042) {
  return assembleModularBuilding({
    roofStyle: 'snowy',
    palette: { ...WINTER_PALETTE },
    blocks: [
      { x: 0, z: 0, cols: 3, rows: 2, floors: 1, roof: 'snowy_gable', roofAxis: 'x', defaultWall: 'stone_base' },
      { x: 3, z: 1, cols: 1, rows: 1, floors: 1, roof: 'snowy_gable', roofAxis: 'z', defaultWall: 'medieval_timber' },
    ],
    openings: [
      { cx: 0, cz: 1, floor: 0, side: 'S', type: 'double_window' },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: 'double_window' },
      { cx: 2, cz: 1, floor: 0, side: 'S', type: 'door' },
      { cx: 3, cz: 1, floor: 0, side: 'S', type: 'double_window' },
      { cx: 3, cz: 1, floor: 0, side: 'E', type: 'medieval_timber' },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: 'stone_base' },
      { cx: 1, cz: 0, floor: 0, side: 'N', type: 'double_window' },
    ],
    attachments: [
      { type: 'waterwheel', cx: 0, cz: 1, floor: 0, side: 'W', radius: 1.32, yOffset: 1.28 },
      { type: 'snowy_dormer', cx: 0, cz: 1, floor: 1, side: 'S', yOffset: 0.58 },
      { type: 'snowy_dormer', cx: 2, cz: 1, floor: 1, side: 'S', yOffset: 0.58 },
      { type: 'snowy_chimney', cx: 1, cz: 0, floor: 1, yOffset: 1.15, height: 1.95 },
      { type: 'wall_lantern', cx: 2, cz: 1, floor: 0, side: 'S', yOffset: 1.85 },
    ],
  }, seed);
}

/**
 * Posada medieval nevada en L (2 pisos de entramado Tudor, escaparates cálidos, ventana redonda,
 * porche nevado, buhardillas y chimenea de piedra nevada).
 */
export function assembleSnowyTownhouse(seed = 5042) {
  return assembleModularBuilding({
    roofStyle: 'snowy',
    palette: { ...WINTER_PALETTE },
    blocks: [
      { x: 0, z: 0, cols: 3, rows: 2, floors: 2, roof: 'snowy_gable', roofAxis: 'x', defaultWall: 'medieval_timber' },
      { x: 2, z: 2, cols: 1, rows: 1, floors: 2, roof: 'snowy_gable', roofAxis: 'z', defaultWall: 'medieval_timber' },
    ],
    openings: [
      // Planta baja (escaparates de taberna, piedra y puerta)
      { cx: 0, cz: 1, floor: 0, side: 'S', type: 'shop_window' },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: 'arched_door' },
      { cx: 2, cz: 2, floor: 0, side: 'S', type: 'shop_window' },
      { cx: 2, cz: 2, floor: 0, side: 'E', type: 'double_window' },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: 'stone_base' },
      { cx: 0, cz: 1, floor: 0, side: 'W', type: 'stone_base' },
      // Segundo piso (ventanas dobles cálidas + ojo de buey)
      { cx: 0, cz: 1, floor: 1, side: 'S', type: 'double_window' },
      { cx: 1, cz: 1, floor: 1, side: 'S', type: 'double_window' },
      { cx: 2, cz: 2, floor: 1, side: 'S', type: 'round_window' },
      { cx: 2, cz: 2, floor: 1, side: 'E', type: 'double_window' },
      { cx: 2, cz: 1, floor: 1, side: 'E', type: 'double_window' },
      { cx: 0, cz: 0, floor: 1, side: 'W', type: 'double_window' },
    ],
    attachments: [
      { type: 'snowy_porch', cx: 1, cz: 1, floor: 0, side: 'S', spanCols: 1 },
      { type: 'snowy_dormer', cx: 0, cz: 1, floor: 2, side: 'S', yOffset: 0.62 },
      { type: 'snowy_chimney', cx: 1, cz: 0, floor: 2, yOffset: 1.20, height: 2.0 },
      { type: 'wall_lantern', cx: 1, cz: 1, floor: 0, side: 'S', yOffset: 1.85 },
    ],
  }, seed);
}

