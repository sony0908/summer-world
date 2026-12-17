import * as THREE from 'three';

/**
 * Paleta de colores y presets de iluminación estilo gouache/cel-shaded de Summer Afternoon.
 * Centralizar estos tokens facilita reutilizar la receta visual en nuevos juegos.
 */
export const SURFACE_COLORS = {
  grassBase: new THREE.Color(0.45, 0.69, 0.51),
  grassLight: new THREE.Color(0.51, 0.74, 0.54),
  sandClean: new THREE.Color(0.87, 0.79, 0.63),
  bushLit: new THREE.Color(0.15, 0.45, 0.36),    // Verde esmeralda profundo iluminado
  bushMid: new THREE.Color(0.08, 0.31, 0.27),    // Verde petróleo medio
  bushDark: new THREE.Color(0.04, 0.20, 0.20),   // Sombra profunda de follaje
  treeLit: new THREE.Color(0.18, 0.54, 0.38),    // Copa iluminada verde esmeralda vibrante
  treeMid: new THREE.Color(0.10, 0.38, 0.30),    // Copa tono medio bosque
  treeDark: new THREE.Color(0.05, 0.22, 0.21),   // Sombra profunda bajo la copa
  pineLit: new THREE.Color(0.11, 0.34, 0.25),    // Agujas de pino verde bosque oscuro iluminado
  pineMid: new THREE.Color(0.06, 0.23, 0.19),    // Pino tono medio abeto profundo
  pineDark: new THREE.Color(0.03, 0.12, 0.13),   // Sombra densa interior de pino
  trunkLit: new THREE.Color(0.47, 0.34, 0.26),   // Corteza café cálido iluminada
  trunkDark: new THREE.Color(0.28, 0.20, 0.17),  // Corteza en sombra
  grassTuftDark: new THREE.Color(0.36, 0.59, 0.42),
  grassTuftLight: new THREE.Color(0.50, 0.75, 0.54),
  rockPalettes: [
    new THREE.Color(0.93, 0.90, 0.83), // Marfil crema luminoso
    new THREE.Color(0.90, 0.87, 0.80), // Caliza clara
    new THREE.Color(0.92, 0.88, 0.79), // Arena cálida clara
    new THREE.Color(0.88, 0.86, 0.81), // Piedra suave neutra
  ],
};

export const LIGHTING_PRESETS = [
  {
    name: 'Tarde de verano',
    sunDir: new THREE.Vector3(-0.55, 0.56, -0.62).normalize(),
    sunColor: new THREE.Color(1.0, 0.98, 0.91),
    shadowTint: new THREE.Color(0.56, 0.67, 0.68),
    skyTop: new THREE.Color(0.26, 0.58, 0.89),
    skyMid: new THREE.Color(0.47, 0.75, 0.94),
    skyHorizon: new THREE.Color(0.78, 0.90, 0.96),
    fogColor: new THREE.Color(0.78, 0.90, 0.95),
    cloudLit: new THREE.Color(1.0, 0.96, 0.85),
    cloudMid: new THREE.Color(0.97, 0.84, 0.67),
    cloudShadow: new THREE.Color(0.78, 0.82, 0.88),
  },
  {
    name: 'Atardecer dorado',
    sunDir: new THREE.Vector3(-0.76, 0.34, -0.55).normalize(),
    sunColor: new THREE.Color(1.0, 0.90, 0.74),
    shadowTint: new THREE.Color(0.52, 0.58, 0.68),
    skyTop: new THREE.Color(0.27, 0.49, 0.80),
    skyMid: new THREE.Color(0.58, 0.70, 0.87),
    skyHorizon: new THREE.Color(0.96, 0.83, 0.71),
    fogColor: new THREE.Color(0.93, 0.83, 0.73),
    cloudLit: new THREE.Color(1.0, 0.92, 0.77),
    cloudMid: new THREE.Color(0.96, 0.73, 0.58),
    cloudShadow: new THREE.Color(0.68, 0.67, 0.77),
  },
  {
    name: 'Mediodía luminoso',
    sunDir: new THREE.Vector3(-0.32, 0.82, -0.47).normalize(),
    sunColor: new THREE.Color(1.0, 0.99, 0.96),
    shadowTint: new THREE.Color(0.60, 0.71, 0.73),
    skyTop: new THREE.Color(0.22, 0.59, 0.91),
    skyMid: new THREE.Color(0.48, 0.79, 0.96),
    skyHorizon: new THREE.Color(0.81, 0.93, 0.98),
    fogColor: new THREE.Color(0.80, 0.92, 0.97),
    cloudLit: new THREE.Color(1.0, 0.99, 0.96),
    cloudMid: new THREE.Color(0.94, 0.93, 0.90),
    cloudShadow: new THREE.Color(0.78, 0.85, 0.91),
    isNight: false,
  },
  {
    name: 'Noche de luna',
    sunDir: new THREE.Vector3(0.42, 0.58, -0.69).normalize(),
    sunColor: new THREE.Color(0.56, 0.68, 0.90),
    shadowTint: new THREE.Color(0.18, 0.24, 0.38),
    skyTop: new THREE.Color(0.04, 0.08, 0.20),
    skyMid: new THREE.Color(0.09, 0.16, 0.34),
    skyHorizon: new THREE.Color(0.18, 0.27, 0.45),
    fogColor: new THREE.Color(0.14, 0.21, 0.36),
    cloudLit: new THREE.Color(0.46, 0.56, 0.74),
    cloudMid: new THREE.Color(0.27, 0.36, 0.54),
    cloudShadow: new THREE.Color(0.13, 0.19, 0.32),
    isNight: true,
  },
];
