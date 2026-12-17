import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import {
  KIT_SPEC,
  DEFAULT_KIT_PALETTE,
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

/**
 * Reglas explícitas de ensamblaje del Kit Modular (documentadas y aplicadas por código):
 * 1. Grilla estricta (U = 2.0m, H = 2.6m) con mapa de ocupación 3D: nunca se duplican muros interiores.
 * 2. Sellado automático de esquinas: todo vértice exterior recibe un pilar esquinero con solapamiento.
 * 3. Cimentación continua en pendiente: cada celda de planta baja se proyecta -1.0m bajo y = 0.
 * 4. Techos herméticos por bloque: dos aguas, piramidal a 4 aguas, zinc acanalado o terraza plana.
 * 5. Anexos con encastre (EMBED): porches, balcones, buhardillas, chimeneas y escaleras penetran el muro/techo huésped.
 */
export const ASSEMBLY_RULES = [
  'Grilla exacta (U=2.0m, H=2.6m) con mapa de ocupación 3D: elimina muros interiores redundantes y garantiza cierre perimetral.',
  'Sellado automático de esquinas y uniones en L/T mediante pilares esquineros con solapamiento de 4 cm.',
  'Cimentación automática hundida (-1.0 m) en toda la planta baja para evitar casas flotando en colinas.',
  'Techos herméticos por bloque (dos aguas, piramidal a 4 aguas, zinc acanalado o terraza plana) incrustados en la viga superior.',
  'Anexos acoplados por socket (porche, balcón, buhardilla, chimenea, chimenea exterior, escalera) con encastre anti-rendijas.',
];

function placeGeo(geo, x, y, z, rotY = 0) {
  if (rotY !== 0) geo.rotateY(rotY);
  geo.translate(x, y, z);
  return geo;
}

/**
 * Ensambla un edificio 100% hermético a partir de un plano modular (blueprint)
 * aplicando automáticamente las 5 reglas de ensamblaje.
 */
export function assembleModularBuilding(blueprint, seed = 1042) {
  const rand = mulberry32(seed);
  const pal = { ...DEFAULT_KIT_PALETTE, ...(blueprint.palette || {}) };
  const { U, H } = KIT_SPEC;
  const parts = [];

  // -----------------------------------------------------------------------
  // REGLA 1: Construir mapa de ocupación 3D (celdas cx, cz, floor)
  // -----------------------------------------------------------------------
  const occupied = new Map(); // "cx,cz,f" -> blockRef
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

  const openingMap = new Map();
  for (const op of (blueprint.openings || [])) {
    openingMap.set(`${op.cx},${op.cz},${op.floor},${op.side}`, op);
  }

  const SIDES = [
    { id: 'S', dx: 0, dz: 1, offX: 0, offZ: U * 0.5, rotY: 0 },
    { id: 'N', dx: 0, dz: -1, offX: 0, offZ: -U * 0.5, rotY: Math.PI },
    { id: 'E', dx: 1, dz: 0, offX: U * 0.5, offZ: 0, rotY: Math.PI * 0.5 },
    { id: 'W', dx: -1, dz: 0, offX: -U * 0.5, offZ: 0, rotY: -Math.PI * 0.5 },
  ];

  // -----------------------------------------------------------------------
  // REGLA 1 + 3: Cimentación en planta baja y muros exteriores herméticos
  // -----------------------------------------------------------------------
  const cornerVerts = new Map();

  for (let f = 0; f <= maxFloor; f++) {
    const floorY = f * H;
    const hasPlinth = f === 0;

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const blk = occupied.get(keyOf(cx, cz, f));
        if (!blk) continue;

        const wx = cellCenterX(cx);
        const wz = cellCenterZ(cz);

        if (f === 0) {
          parts.push(placeGeo(buildFoundationCell(pal, 1, 1), wx, 0, wz));
        }

        for (const side of SIDES) {
          if (isOcc(cx + side.dx, cz + side.dz, f)) continue;

          const custom = openingMap.get(`${cx},${cz},${f},${side.id}`);
          const wallType = custom?.type || blk.defaultWall || 'solid';
          let wallGeo;

          if (wallType === 'door') {
            wallGeo = buildWallDoor(pal, { hasPlinth });
          } else if (wallType === 'arched_door') {
            wallGeo = buildWallArchedDoor(pal, { hasPlinth });
          } else if (wallType === 'arched_window') {
            wallGeo = buildWallArchedWindow(pal, { hasPlinth });
          } else if (wallType === 'timber') {
            wallGeo = buildWallTimberFrame(pal, { hasPlinth });
          } else if (wallType === 'planks') {
            wallGeo = buildWallWoodPlanks(pal, { hasPlinth });
          } else if (wallType === 'shutter') {
            wallGeo = buildWallWindowShutter(pal, {
              hasPlinth,
              flowerbox: custom?.flowerbox !== false,
              blindDrop: 0.24 + rand() * 0.28,
            });
          } else if (wallType === 'window') {
            wallGeo = buildWallWindow(pal, {
              hasPlinth,
              blindDrop: 0.22 + rand() * 0.34,
            });
          } else {
            wallGeo = buildWallSolid(pal, { hasPlinth });
          }

          parts.push(placeGeo(wallGeo, wx + side.offX, floorY, wz + side.offZ, side.rotY));

          if (side.id === 'S') {
            cornerVerts.set(`${cx},${cz + 1},${f}`, { vx: cx, vz: cz + 1, f });
            cornerVerts.set(`${cx + 1},${cz + 1},${f}`, { vx: cx + 1, vz: cz + 1, f });
          } else if (side.id === 'N') {
            cornerVerts.set(`${cx},${cz},${f}`, { vx: cx, vz: cz, f });
            cornerVerts.set(`${cx + 1},${cz},${f}`, { vx: cx + 1, vz: cz, f });
          } else if (side.id === 'E') {
            cornerVerts.set(`${cx + 1},${cz},${f}`, { vx: cx + 1, vz: cz, f });
            cornerVerts.set(`${cx + 1},${cz + 1},${f}`, { vx: cx + 1, vz: cz + 1, f });
          } else if (side.id === 'W') {
            cornerVerts.set(`${cx},${cz},${f}`, { vx: cx, vz: cz, f });
            cornerVerts.set(`${cx},${cz + 1},${f}`, { vx: cx, vz: cz + 1, f });
          }
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // REGLA 2: Sellado automático de esquinas (pilares en vértices de esquina/L/T)
  // -----------------------------------------------------------------------
  for (const { vx, vz, f } of cornerVerts.values()) {
    const c00 = isOcc(vx - 1, vz - 1, f) ? 1 : 0;
    const c10 = isOcc(vx, vz - 1, f) ? 1 : 0;
    const c01 = isOcc(vx - 1, vz, f) ? 1 : 0;
    const c11 = isOcc(vx, vz, f) ? 1 : 0;
    const count = c00 + c10 + c01 + c11;
    const isCorner = count === 1 || count === 3 || (count === 2 && c00 === c11);
    if (!isCorner) continue;

    const px = vx * U - centerX;
    const pz = vz * U - centerZ;
    parts.push(placeGeo(buildCornerPost(pal, H), px, f * H, pz));
  }

  // -----------------------------------------------------------------------
  // REGLA 4: Techos herméticos por cada bloque
  // -----------------------------------------------------------------------
  for (const blk of blueprint.blocks) {
    const bx = (blk.x + blk.cols * 0.5) * U - centerX;
    const bz = (blk.z + blk.rows * 0.5) * U - centerZ;
    const roofY = blk.floors * H;

    if (blk.roof === 'flat') {
      parts.push(placeGeo(buildRoofFlatTerrace(blk.cols, blk.rows, pal), bx, roofY, bz));
    } else if (blk.roof === 'pyramid') {
      const rp = buildRoofPyramid(blk.cols, blk.rows, pal, { peakHeight: blk.peakHeight ?? 1.75 });
      parts.push(placeGeo(rp, bx, roofY, bz));
    } else if (blk.roof === 'zinc') {
      const rot = blk.roofRotY ?? 0;
      const rz = buildZincShedRoof(blk.cols, blk.rows, pal);
      parts.push(placeGeo(rz, bx, roofY, bz, rot));
    } else {
      const axis = blk.roofAxis || 'z';
      if (axis === 'x') {
        const rg = buildRoofGable(blk.rows, blk.cols, pal, { ridgeHeight: blk.ridgeHeight });
        parts.push(placeGeo(rg, bx, roofY, bz, Math.PI * 0.5));
      } else {
        const rg = buildRoofGable(blk.cols, blk.rows, pal, { ridgeHeight: blk.ridgeHeight });
        parts.push(placeGeo(rg, bx, roofY, bz, 0));
      }
    }
  }

  // -----------------------------------------------------------------------
  // REGLA 5: Anexos acoplados por socket con encastre profundo (EMBED)
  // -----------------------------------------------------------------------
  for (const att of (blueprint.attachments || [])) {
    const sideInfo = SIDES.find((s) => s.id === (att.side || 'S')) || SIDES[0];
    const ax = cellCenterX(att.cx ?? 0);
    const az = cellCenterZ(att.cz ?? 0);
    const ay = (att.floor ?? 0) * H;

    if (att.type === 'porch') {
      const span = att.spanCols ?? 1;
      const centerShift = (span - 1) * U * 0.5;
      const sx = ax + sideInfo.offX + (sideInfo.id === 'S' || sideInfo.id === 'N' ? centerShift : 0);
      const sz = az + sideInfo.offZ + (sideInfo.id === 'E' || sideInfo.id === 'W' ? centerShift : 0);
      parts.push(placeGeo(buildPorchBay(pal, span), sx, ay, sz, sideInfo.rotY));
    } else if (att.type === 'balcony') {
      parts.push(placeGeo(buildBalcony(pal), ax + sideInfo.offX, ay, az + sideInfo.offZ, sideInfo.rotY));
    } else if (att.type === 'dormer') {
      const roofY = (att.floor ?? 1) * H + (att.yOffset ?? 0.35);
      parts.push(placeGeo(
        buildRoofDormer(pal),
        ax + sideInfo.offX * 0.55,
        roofY,
        az + sideInfo.offZ * 0.55,
        sideInfo.rotY,
      ));
    } else if (att.type === 'chimney') {
      const roofY = (att.floor ?? 1) * H + (att.yOffset ?? 0.55);
      parts.push(placeGeo(
        buildChimney(pal, att.height ?? 1.85),
        ax + (att.offsetX ?? 0),
        roofY,
        az + (att.offsetZ ?? 0),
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
// ENSAMBLAJES PREDEFINIDOS DE DEMOSTRACIÓN (100% CONSTRUIDOS CON EL KIT)
// =========================================================================

/**
 * 1) Cabaña costera modular (2×2 celdas, puerta en arco, tapaventanas de madera, porche, buhardilla y chimenea).
 */
export function assembleModularCottage(seed = 1042) {
  return assembleModularBuilding({
    palette: {
      wall: 0xefe6d2,
      roof: 0xc96c4c,
      shutter: 0x956c4c, // Tapaventanas color madera cálida
    },
    blocks: [
      { x: 0, z: 0, cols: 2, rows: 2, floors: 1, roof: 'gable', roofAxis: 'z' },
    ],
    openings: [
      { cx: 0, cz: 1, floor: 0, side: 'S', type: 'arched_door' },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: 'shutter', flowerbox: true },
      { cx: 1, cz: 0, floor: 0, side: 'E', type: 'shutter', flowerbox: true },
      { cx: 1, cz: 1, floor: 0, side: 'E', type: 'timber' },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: 'window' },
      { cx: 0, cz: 0, floor: 0, side: 'N', type: 'timber' },
    ],
    attachments: [
      { type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 1 },
      { type: 'dormer', cx: 1, cz: 1, floor: 1, side: 'E', yOffset: 0.42 },
      { type: 'chimney', cx: 0, cz: 0, floor: 1, yOffset: 0.85, offsetX: -0.35, height: 1.75 },
    ],
  }, seed);
}

/**
 * 2) Posada en L modular (2 bloques conectados + 2 pisos + balcón + porche doble + tapaventanas madera).
 */
export function assembleModularLInn(seed = 2042) {
  return assembleModularBuilding({
    palette: {
      wall: 0xe9dec8,
      roof: 0x5c7180,
      shutter: 0x8f6647, // Madera cálida
    },
    blocks: [
      { x: 0, z: 0, cols: 2, rows: 2, floors: 2, roof: 'gable', roofAxis: 'z' },
      { x: 2, z: 1, cols: 2, rows: 1, floors: 1, roof: 'gable', roofAxis: 'x' },
    ],
    openings: [
      { cx: 0, cz: 1, floor: 0, side: 'S', type: 'arched_door' },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: 'shutter', flowerbox: true },
      { cx: 2, cz: 1, floor: 0, side: 'S', type: 'shutter', flowerbox: true },
      { cx: 3, cz: 1, floor: 0, side: 'S', type: 'window' },
      { cx: 3, cz: 1, floor: 0, side: 'E', type: 'shutter', flowerbox: true },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: 'timber' },
      { cx: 0, cz: 1, floor: 1, side: 'S', type: 'door' },
      { cx: 1, cz: 1, floor: 1, side: 'S', type: 'shutter', flowerbox: true },
      { cx: 1, cz: 0, floor: 1, side: 'E', type: 'arched_window' },
      { cx: 0, cz: 0, floor: 1, side: 'W', type: 'shutter', flowerbox: false },
    ],
    attachments: [
      { type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 2 },
      { type: 'balcony', cx: 0, cz: 1, floor: 1, side: 'S' },
      { type: 'chimney', cx: 1, cz: 0, floor: 2, yOffset: 0.78, offsetX: 0.3, height: 1.9 },
    ],
  }, seed);
}

/**
 * 3) Villa Costera con Mirador y Cobertizo (reemplaza la antigua Torre terraza):
 * - Cabaña principal 2×2 de estuco y vigas de madera con puerta en arco, porche y techo terracota.
 * - Torre mirador esbelta 1×1 de 2 pisos con ventanas en arco, techo piramidal a 4 aguas y chimenea exterior.
 * - Cobertizo lateral 1×1 de tablones de madera con techo inclinado de zinc acanalado.
 */
export function assembleModularLookoutVilla(seed = 3042) {
  return assembleModularBuilding({
    palette: {
      wall: 0xf0e7d4,
      roof: 0xc96b4b,
      shutter: 0x946a49, // Tapaventanas de madera cálida
    },
    blocks: [
      // Cabaña principal acogedora 2×2
      { x: 0, z: 0, cols: 2, rows: 2, floors: 1, roof: 'gable', roofAxis: 'z' },
      // Torre mirador esbelta 1×1 de 2 pisos con techo piramidal a 4 aguas
      { x: 2, z: 0, cols: 1, rows: 1, floors: 2, roof: 'pyramid', peakHeight: 1.75 },
      // Anexo cobertizo rústico 1×1 de tablones + zinc acanalado pegado al frente de la torre
      { x: 2, z: 1, cols: 1, rows: 1, floors: 1, roof: 'zinc', roofRotY: 0, defaultWall: 'planks' },
    ],
    openings: [
      // Cabaña principal
      { cx: 0, cz: 1, floor: 0, side: 'S', type: 'arched_door' },
      { cx: 1, cz: 1, floor: 0, side: 'S', type: 'shutter', flowerbox: true },
      { cx: 0, cz: 0, floor: 0, side: 'W', type: 'shutter', flowerbox: true },
      { cx: 0, cz: 1, floor: 0, side: 'W', type: 'timber' },
      { cx: 0, cz: 0, floor: 0, side: 'N', type: 'window' },
      { cx: 1, cz: 0, floor: 0, side: 'N', type: 'timber' },
      // Torre mirador (piso 1 y piso 2 con ventanas en arco)
      { cx: 2, cz: 0, floor: 0, side: 'E', type: 'timber' },
      { cx: 2, cz: 0, floor: 1, side: 'S', type: 'arched_window' },
      { cx: 2, cz: 0, floor: 1, side: 'E', type: 'arched_window' },
      { cx: 2, cz: 0, floor: 1, side: 'N', type: 'timber' },
      { cx: 2, cz: 0, floor: 1, side: 'W', type: 'arched_window' },
      // Cobertizo anexo (puerta rústica al frente)
      { cx: 2, cz: 1, floor: 0, side: 'S', type: 'door' },
    ],
    attachments: [
      { type: 'porch', cx: 0, cz: 1, floor: 0, side: 'S', spanCols: 1 },
      { type: 'ext_chimney', cx: 0, cz: 0, floor: 0, side: 'W', floors: 1 },
      { type: 'dormer', cx: 1, cz: 1, floor: 1, side: 'S', yOffset: 0.36 },
    ],
  }, seed);
}

/**
 * Muestra las 18 piezas individuales del Kit Modular ordenadas en 3 filas limpias
 * sobre el pedestal para inspeccionarlas en el catálogo 3D.
 */
export function buildModularPiecesShowcase() {
  const pal = DEFAULT_KIT_PALETTE;
  const items = [
    // Fila 1 (delantera): Muros, puertas y ventanas (8 piezas)
    { geo: buildWallSolid(pal), pos: [-8.8, 0, 5.2] },
    { geo: buildWallTimberFrame(pal), pos: [-6.3, 0, 5.2] },
    { geo: buildWallWoodPlanks(pal), pos: [-3.8, 0, 5.2] },
    { geo: buildWallWindow(pal), pos: [-1.3, 0, 5.2] },
    { geo: buildWallWindowShutter(pal, { flowerbox: true }), pos: [1.3, 0, 5.2] },
    { geo: buildWallArchedWindow(pal, { hasPlinth: true }), pos: [3.8, 0, 5.2] },
    { geo: buildWallDoor(pal), pos: [6.3, 0, 5.2] },
    { geo: buildWallArchedDoor(pal), pos: [8.8, 0, 5.2] },

    // Fila 2 (media): Pilares y anexos acoplables (7 piezas)
    { geo: buildCornerPost(pal), pos: [-7.5, 0, 0.2] },
    { geo: buildPorchBay(pal, 1), pos: [-4.8, 0, 0.2] },
    { geo: buildBalcony(pal), pos: [-1.6, 1.1, 0.2] },
    { geo: buildRoofDormer(pal), pos: [1.2, 0.2, 0.2] },
    { geo: buildChimney(pal, 1.85), pos: [3.6, 0.45, 0.2] },
    { geo: buildExternalChimney(pal, 1), pos: [5.6, 0.8, 0.2] },
    { geo: buildExteriorStairs(pal), pos: [8.0, 0, -0.2] },

    // Fila 3 (trasera): 4 tipos de techos herméticos
    { geo: buildRoofGable(2, 2, pal), pos: [-6.6, 0.2, -5.6] },
    { geo: buildRoofPyramid(1, 1, pal), pos: [-1.4, 0.2, -5.6] },
    { geo: buildZincShedRoof(1, 1, pal), pos: [2.4, 0.4, -5.6] },
    { geo: buildRoofFlatTerrace(2, 2, pal), pos: [6.8, 0.2, -5.6] },
  ];

  const placed = items.map((it) => placeGeo(it.geo, it.pos[0], it.pos[1], it.pos[2]));
  const merged = mergeGeometries(placed, false);
  placed.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}
