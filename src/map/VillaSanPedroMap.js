/**
 * Plano vectorial exacto de Villa San Pedro, Pucón (La Araucanía, Chile)
 * trazado fielmente a partir de las capturas de Google Maps y vista satelital
 * (escala real: ~320m x 340m, Norte = -Z, Sur = +Z, Este = +X, Oeste = -X).
 *
 * Referencias espaciales:
 * - Avenida Huife (Ruta S-907): corre de Oeste a Este por el borde Sur (z ≈ +95..+112)
 *   con curva hacia el Noroeste junto a Supermercado Eluney (x ≈ -112, z ≈ +86).
 * - Calle Central (Norte-Sur): x ≈ 0, desde Avenida Huife (z=+100) hacia el Norte
 *   pasando por Escuela Villa San Pedro (x=+24, z=-32) y Refugio Reñma (x=+18, z=-102).
 * - Calle Oeste (Norte-Sur): x ≈ -68, desde Avenida Huife hasta z ≈ -55.
 * - Calle Este (Norte-Sur): x ≈ +76, desde Avenida Huife hasta z ≈ -62, con pasajes al Este.
 * - Transversal Central (Este-Oeste): z ≈ +8, cruzando las 3 calles principales.
 * - Río / Estero Coilaco: bordea el cinturón boscoso por el Noreste y Este.
 */
export function getVillaSanPedroData() {
  const roads = [
    // 1) Avenida Huife / Ruta S-907 (borde sur + curva oeste junto a Eluney)
    {
      name: 'Avenida Huife (S-907)',
      type: 'secondary',
      width: 8.6,
      pts: [
        { x: -165, z: 18 },
        { x: -140, z: 42 },
        { x: -120, z: 74 },
        { x: -102, z: 95 },
        { x: -68, z: 98 },
        { x: 0, z: 100 },
        { x: 76, z: 103 },
        { x: 145, z: 108 },
        { x: 170, z: 112 },
      ],
    },
    // 2) Calle Central (eje norte-sur: Av. Huife -> Escuela -> Refugio Reñma -> Norte)
    {
      name: 'Calle Principal Villa San Pedro',
      type: 'residential',
      width: 6.4,
      pts: [
        { x: -2, z: 100 },
        { x: 0, z: 54 },
        { x: 1, z: 8 },
        { x: 2, z: -42 },
        { x: 3, z: -98 },
        { x: 10, z: -135 },
        { x: 8, z: -165 },
      ],
    },
    // 3) Calle Oeste (desde Av. Huife pasando por Supermercado Eluney hacia el norte)
    {
      name: 'Calle Poniente',
      type: 'residential',
      width: 5.6,
      pts: [
        { x: -68, z: 98 },
        { x: -66, z: 52 },
        { x: -65, z: 6 },
        { x: -63, z: -48 },
      ],
    },
    // 4) Calle Este (desde Av. Huife al norte + continuación sur hacia Cabañas Coilaco)
    {
      name: 'Calle Oriente',
      type: 'residential',
      width: 5.6,
      pts: [
        { x: 82, z: 160 },
        { x: 76, z: 103 },
        { x: 75, z: 54 },
        { x: 74, z: 10 },
        { x: 72, z: -56 },
      ],
    },
    // 5) Transversal Central (este-oeste cruzando todo el pueblo)
    {
      name: 'Calle Transversal Central',
      type: 'residential',
      width: 5.8,
      pts: [
        { x: -65, z: 6 },
        { x: 1, z: 8 },
        { x: 74, z: 10 },
        { x: 118, z: 12 },
      ],
    },
    // 6) Pasaje Sur-Oeste (paralelo a Av. Huife, entre Calle Oeste y Calle Central)
    {
      name: 'Pasaje Eluney',
      type: 'residential',
      width: 4.4,
      pts: [
        { x: -66, z: 52 },
        { x: -24, z: 53 },
      ],
    },
    // 7) Pasaje Sur-Este (bajada corta desde transversal hacia el sur)
    {
      name: 'Pasaje Plaza',
      type: 'residential',
      width: 4.4,
      pts: [
        { x: 38, z: 9 },
        { x: 38, z: 56 },
        { x: 32, z: 72 },
      ],
    },
    // 8) Pasaje Norte-Oeste (acceso sobre la Escuela)
    {
      name: 'Pasaje Escuela Norte',
      type: 'residential',
      width: 4.4,
      pts: [
        { x: 2, z: -60 },
        { x: -34, z: -61 },
        { x: -34, z: -74 },
      ],
    },
    // 9) Pasaje Oriente Norte (hacia Refugio Reñma / Cabañas Brisas de Río)
    {
      name: 'Acceso Refugio Reñma',
      type: 'residential',
      width: 4.6,
      pts: [
        { x: 3, z: -98 },
        { x: 34, z: -98 },
        { x: 56, z: -112 },
      ],
    },
    // 10) Pasaje Noreste (ramales al este de Calle Oriente)
    {
      name: 'Pasaje Los Bosques',
      type: 'residential',
      width: 4.2,
      pts: [
        { x: 72, z: -56 },
        { x: 46, z: -56 },
        { x: 46, z: -72 },
      ],
    },
    {
      name: 'Pasaje Estero',
      type: 'residential',
      width: 4.2,
      pts: [
        { x: 74, z: 10 },
        { x: 98, z: 11 },
        { x: 102, z: -18 },
        { x: 96, z: -30 },
      ],
    },
  ];

  // Río / Estero bordeando el noreste y este del pueblo
  const waterways = [
    {
      isArea: false,
      width: 11.5,
      pts: [
        { x: 54, z: -165 },
        { x: 66, z: -125 },
        { x: 95, z: -95 },
        { x: 132, z: -68 },
        { x: 146, z: -10 },
        { x: 142, z: 52 },
        { x: 132, z: 108 },
        { x: 122, z: 165 },
      ],
    },
  ];

  // Áreas verdes abiertas dentro del pueblo (cancha/plaza sur de la escuela) donde NO se ponen casas ni árboles
  const openClearings = [
    { cx: 18, cz: 34, rx: 14, rz: 16 }, // Cancha / área verde junto a la escuela y calle central
  ];

  // Edificios reales ubicados con precisión dentro de sus manzanas (0 sobre caminos)
  const buildings = [
    // === HITOS PRINCIPALES ===
    // Escuela Villa San Pedro (cuerpo principal + gimnasio/galpón techado grande al lado este de calle central)
    { cx: 24, cz: -14, width: 17.5, depth: 9.5, angle: 0, levels: 2, kind: 'school', name: 'Escuela Villa San Pedro' },
    { cx: 46, cz: -28, width: 13.0, depth: 8.5, angle: Math.PI * 0.5, levels: 1, kind: 'school_wing', name: 'Anexo Escuela' },
    { cx: 22, cz: -38, width: 11.0, depth: 7.0, angle: 0, levels: 1, kind: 'house' },

    // Supermercado Eluney (esquina suroeste junto a la curva de Avenida Huife)
    { cx: -86, cz: 80, width: 12.0, depth: 8.0, angle: 0.12, levels: 2, kind: 'market', name: 'Supermercado Eluney' },
    { cx: -85, cz: 62, width: 8.0, depth: 6.0, angle: 0, levels: 1, kind: 'shed' },

    // Refugio Reñma / Cabañas Brisas de Río (norte)
    { cx: 22, cz: -112, width: 10.5, depth: 7.5, angle: 0.15, levels: 2, kind: 'house', name: 'Refugio Reñma' },
    { cx: 44, cz: -120, width: 8.5, depth: 6.5, angle: -0.35, levels: 1, kind: 'house', name: 'Cabañas Brisas de Río' },

    // === MANZANA SUROESTE (entre Calle Oeste x=-66 y Calle Central x=0, sur z=+58..+88) ===
    { cx: -50, cz: 82, width: 8.0, depth: 6.5, angle: 0, levels: 1, kind: 'house' },
    { cx: -34, cz: 83, width: 7.5, depth: 6.0, angle: 0, levels: 2, kind: 'house' },
    { cx: -16, cz: 82, width: 8.5, depth: 6.5, angle: 0, levels: 1, kind: 'house' },
    { cx: -50, cz: 66, width: 7.0, depth: 5.5, angle: 0, levels: 1, kind: 'house' },
    { cx: -16, cz: 65, width: 7.8, depth: 6.0, angle: 0, levels: 2, kind: 'house' },

    // === MANZANA CENTRO-OESTE (entre Calle Oeste x=-66 y Calle Central x=0, z=+16..+45) ===
    { cx: -50, cz: 38, width: 7.5, depth: 6.2, angle: 0, levels: 1, kind: 'house' },
    { cx: -32, cz: 38, width: 8.2, depth: 6.5, angle: 0, levels: 2, kind: 'house' },
    { cx: -15, cz: 38, width: 7.2, depth: 5.8, angle: 0, levels: 1, kind: 'house' },
    { cx: -50, cz: 21, width: 8.0, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: -32, cz: 22, width: 7.0, depth: 5.5, angle: 0, levels: 1, kind: 'shed' },
    { cx: -15, cz: 21, width: 8.4, depth: 6.2, angle: 0, levels: 2, kind: 'house' },

    // === BORDE OESTE DE CALLE PONIENTE (x=-82..-88, z=-30..+45) ===
    { cx: -82, cz: 36, width: 7.5, depth: 6.0, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: -82, cz: 18, width: 8.0, depth: 6.5, angle: Math.PI * 0.5, levels: 2, kind: 'house' },
    { cx: -81, cz: -8, width: 7.5, depth: 5.8, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: -80, cz: -28, width: 7.2, depth: 6.0, angle: Math.PI * 0.5, levels: 1, kind: 'house' },

    // === MANZANA NOROESTE (entre Calle Oeste x=-64 y Calle Central x=2, z=-48..-6) ===
    { cx: -48, cz: -10, width: 8.0, depth: 6.2, angle: 0, levels: 2, kind: 'house' },
    { cx: -31, cz: -10, width: 7.2, depth: 5.8, angle: 0, levels: 1, kind: 'house' },
    { cx: -14, cz: -10, width: 8.2, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: -48, cz: -28, width: 7.6, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: -30, cz: -29, width: 8.5, depth: 6.5, angle: 0, levels: 2, kind: 'house' },
    { cx: -14, cz: -28, width: 7.0, depth: 5.5, angle: 0, levels: 1, kind: 'house' },
    { cx: -47, cz: -45, width: 7.5, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: -15, cz: -45, width: 8.0, depth: 6.0, angle: 0, levels: 2, kind: 'house' },

    // === NORTE-OESTE (junto al pasaje sobre la escuela, z=-75..-95) ===
    { cx: -16, cz: -74, width: 7.8, depth: 6.2, angle: 0, levels: 1, kind: 'house' },
    { cx: -16, cz: -92, width: 8.2, depth: 6.5, angle: 0, levels: 2, kind: 'house' },
    { cx: -48, cz: -74, width: 7.0, depth: 5.8, angle: 0, levels: 1, kind: 'house' },

    // === MANZANA SURESTE (entre Calle Central x=0 y Calle Este x=75, z=+22..+88) ===
    // Nota: dejamos libre (cx=18, cz=34) para la cancha / plaza verde!
    { cx: 16, cz: 84, width: 8.2, depth: 6.4, angle: 0, levels: 1, kind: 'house' },
    { cx: 34, cz: 85, width: 7.6, depth: 6.0, angle: 0, levels: 2, kind: 'house' },
    { cx: 56, cz: 85, width: 8.4, depth: 6.4, angle: 0, levels: 1, kind: 'house' },
    { cx: 16, cz: 66, width: 7.4, depth: 5.8, angle: 0, levels: 1, kind: 'house' },
    { cx: 56, cz: 64, width: 8.0, depth: 6.2, angle: 0, levels: 2, kind: 'house' },
    { cx: 56, cz: 42, width: 7.8, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: 56, cz: 24, width: 8.2, depth: 6.2, angle: 0, levels: 2, kind: 'house' },

    // === MANZANA NORESTE (al norte de la escuela y junto a Calle Este x=73) ===
    { cx: 20, cz: -66, width: 8.0, depth: 6.2, angle: 0, levels: 2, kind: 'house' },
    { cx: 20, cz: -84, width: 7.5, depth: 6.0, angle: 0, levels: 1, kind: 'house' },
    { cx: 58, cz: -40, width: 7.8, depth: 6.0, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: 58, cz: -72, width: 8.2, depth: 6.4, angle: 0, levels: 2, kind: 'house' },
    { cx: 58, cz: -88, width: 7.4, depth: 5.8, angle: 0, levels: 1, kind: 'house' },

    // === LADO ORIENTE DE CALLE ESTE (x=+90..+115, mirando al bosque y río) ===
    { cx: 92, cz: 86, width: 8.2, depth: 6.4, angle: 0, levels: 1, kind: 'house' },
    { cx: 110, cz: 86, width: 7.6, depth: 6.0, angle: 0, levels: 2, kind: 'house' },
    { cx: 92, cz: 64, width: 7.8, depth: 6.2, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: 92, cz: 42, width: 8.0, depth: 6.0, angle: Math.PI * 0.5, levels: 2, kind: 'house' },
    { cx: 92, cz: 24, width: 7.4, depth: 5.8, angle: 0, levels: 1, kind: 'house' },
    { cx: 88, cz: -8, width: 7.6, depth: 6.0, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: 88, cz: -42, width: 8.0, depth: 6.2, angle: Math.PI * 0.5, levels: 2, kind: 'house' },
    { cx: 114, cz: -14, width: 7.8, depth: 6.0, angle: Math.PI * 0.5, levels: 1, kind: 'house' },
    { cx: 112, cz: -38, width: 8.2, depth: 6.2, angle: 0, levels: 1, kind: 'house' },

    // === CABAÑAS AL SUR DE AVENIDA HUIFE (camino hacia Cabañas Orillas del Coilaco) ===
    { cx: 56, cz: 124, width: 8.0, depth: 6.2, angle: 0, levels: 1, kind: 'house' },
    { cx: 96, cz: 126, width: 8.4, depth: 6.5, angle: 0, levels: 2, kind: 'house' },
  ];

  // Polígono de huella urbana para saber dónde rodear con el bosque espeso de Pucón
  const isInsideVillageCore = (x, z) => {
    return x > -98 && x < 124 && z > -118 && z < 108;
  };

  return {
    roads,
    waterways,
    buildings,
    openClearings,
    isInsideVillageCore,
    // Aparecer en la Calle Principal mirando hacia el norte (Escuela Villa San Pedro + casas)
    spawn: { x: 1, z: 58, yaw: Math.PI },
    source: 'Plano exacto Villa San Pedro (Maps + Satélite)',
  };
}
