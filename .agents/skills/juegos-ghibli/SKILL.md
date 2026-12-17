---
name: juegos-ghibli
description: Receta maestra para crear juegos 3D web con estética pictórica cel-shaded / gouache estilo Ghibli y Summer Afternoon usando Three.js, shaders personalizados y la biblioteca de modelos 3D procedurales reciclables del repositorio sony0908/summer-world. Activar cuando el usuario pida crear o editar un juego 3D, escena, mapa o asset con este estilo visual.
---

# Juegos Ghibli — Receta Maestra 3D Procedural

Esta skill encapsula la arquitectura, shaders, paleta, reglas de modelado y biblioteca de modelos 3D reciclables desarrollados en `https://github.com/sony0908/summer-world` para construir nuevos juegos 3D web con estética *Summer Afternoon* / Studio Ghibli de forma rápida y consistente.

---

## 1. Stack y Configuración Base del Renderer

- **Stack:** Vite + Three.js (`three`) + `three-mesh-bvh` (colisiones rápidas en primera/tercera persona) + despliegue listo para Vercel (`vercel.json`).
- **Configuración obligatoria de `THREE.WebGLRenderer`:**
  - `antialias: true`, `powerPreference: 'high-performance'`
  - `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))`
  - `renderer.outputColorSpace = THREE.LinearSRGBColorSpace` (clave para colores pastel gouache fieles sin lavado excesivo)
  - `renderer.shadowMap.enabled = true`
  - `renderer.shadowMap.type = THREE.PCFShadowMap`
- **Sombras limpias, redondeadas y sin pixelación:**
  - Frustum ortográfico compacto centrado en el jugador (`±30m`), mapa `2048×2048`, **texel-snapped** cada frame para cero shimmering.
  - `shadow.bias = -0.00015`, `shadow.normalBias = 0.03`, `shadow.radius = 1.5`.
  - En cada `ShaderMaterial` personalizado: usar `#define HAS_NORMAL`, `#include <shadowmap_pars_vertex>`, `#include <shadowmap_vertex>`, `#include <shadowmap_pars_fragment>`, muestrear `getShadow(...)` y redondear el borde con `smoothstep(0.45, 0.55, raw)` (nunca degradados sucios ni sombras duras pixeladas).

---

## 2. Paleta Gouache y Presets de Iluminación (`src/core/palette.js`)

Centralizar todos los tokens en `SURFACE_COLORS` y `LIGHTING_PRESETS` (3 momentos del día: *Tarde de verano*, *Atardecer dorado*, *Mediodía luminoso*):

- **Terreno:** `grassBase (0.45, 0.69, 0.51)`, `grassLight (0.51, 0.74, 0.54)`, `sandClean (0.87, 0.79, 0.63)`.
- **Arbustos:** `bushLit (0.15, 0.45, 0.36)`, `bushMid (0.08, 0.31, 0.27)`, `bushDark (0.04, 0.20, 0.20)`.
- **Árboles frondosos:** `treeLit (0.18, 0.54, 0.38)`, `treeMid (0.10, 0.38, 0.30)`, `treeDark (0.05, 0.22, 0.21)`.
- **Pinos bosque oscuro:** `pineLit (0.11, 0.34, 0.25)`, `pineMid (0.06, 0.23, 0.19)`, `pineDark (0.03, 0.12, 0.13)`.
- **Troncos:** `trunkLit (0.47, 0.34, 0.26)`, `trunkDark (0.28, 0.20, 0.17)`.
- **Rocas:** 4 tonos cálidos marfil/caliza (`0.88–0.93` en R/G, `0.79–0.83` en B).
- **Nubes cúmulo (*Tarde de verano*):** `cloudLit (1.0, 0.96, 0.85)` crema mantequilla, `cloudMid (0.97, 0.84, 0.67)` durazno dorado, `cloudShadow (0.78, 0.82, 0.88)` lavanda-azul suave.

---

## 3. Reglas Visuales y Geométricas Clave (Lecciones Aprendidas)

Seguir estas reglas siempre para mantener la calidad visual y evitar errores ya resueltos:

1. **Superficies lisas y bandas cel-shaded limpias:**
   - Usar 2 o 3 bandas planas con `fwidth` (`smoothstep(edge - w, edge + w, val)`) en lugar de degradados Lambert suaves.
   - En vegetación (árboles, pinos, arbustos), mezclar la normal suave con la normal geométrica (`dFdx`/`dFdy`) en ~70% y aplicar oclusión en hendiduras (`aCreviceAO`) para facetas escultóricas pulidas.
2. **Follaje SIN líneas de tinta; Arquitectura y Props CON líneas dibujadas a mano:**
   - **Nunca** poner líneas negras/tinta sobre árboles, pinos, palmeras o arbustos (rompe la cohesión pictórica).
   - **Sí** aplicar `createSketchLines` (`src/shaders/sketchEdges.js`) sobre casas, cobertizos, faroles y bancas: aristas estructurales subdivididas con pulso orgánico (`wobble`) y tramos omitidos al azar (`keepChance ~0.78`) para sensación dibujada a mano no uniforme. Parentear siempre `mesh.add(lines)` para que hereden posición y rotación.
3. **Desvanecimiento por líneas horizontales al acercarse al follaje:**
   - En `bushMaterial.js` y `treeMaterial.js`, usar `THREE.DoubleSide` y descartar franjas horizontales (`fract(gl_FragCoord.y * 0.22) > smoothstep(0.65, 2.6, camDist)`) para atravesar arbustos/copas sin tapar la cámara abruptamente.
4. **Rocas sin fugas de luz y con variedad natural:**
   - Usar 5 arquetipos distintos tallados con planos biselados y normales suaves.
   - Enterrar siempre la base usando la altura mínima de toda la huella del terreno para eliminar cualquier fuga de luz (peter-panning) bajo las rocas.
5. **Troncos y ramas orgánicas sin estrangulamientos ni caras invertidas:**
   - En tubos extruidos (`appendOrganicTube`), usar **transporte paralelo (marco de Bishop)** con `Quaternion.setFromUnitVectors(prevTangent, tangent)` y winding exterior `idxArr.push(a, b, c, b, d, c)`.
6. **Casas y estructuras 100% herméticas:**
   - Construir cuerpos con prismas pentagonales cerrados + faldones de techo incrustados por normal (`makeSealedRoofSlope`) para que nunca queden rendijas ni partes flotantes.
   - Ventanas con cristal celeste luminoso (`#BDE1FF`), marcos hundidos y persianas enrollables irregulares.
   - Techos de zinc (cobertizo) con `ExtrudeGeometry` sinusoidal delgada real.
7. **Terreno costero, mar y elevación de props:**
   - `SEA_LEVEL = 0.0`. Arena de playa en `y < 1.48`, arena húmeda en `y < 0.42`.
   - Filtrar colocación por elevación (`árboles >= 1.65`, `arbustos >= 1.50`, `pasto >= 1.48`, `rocas >= 0.45`) y limitar al jugador en `y >= -0.28` en la orilla.
8. **Filtro de papel acuarela activable (`paperFilter.js`):**
   - Post-proceso MSAA `4x` opcional (tecla `P` / botón UI) con grano de papel prensado en frío y leve desaturación cálida.

---

## 4. Inventario de Modelos 3D y Shaders Reciclables (`sony0908/summer-world`)

Cuando se cree un juego nuevo, copiar o importar directamente los módulos necesarios desde `sony0908/summer-world/src/`:

### Núcleo y Shaders (`src/core/`, `src/shaders/`)
- `core/noise.js` — `mulberry32`, `SeededNoise` (ruido 2D/3D determinista por semilla).
- `core/palette.js` — `SURFACE_COLORS` y `LIGHTING_PRESETS` (4 momentos: *Tarde de verano*, *Atardecer dorado*, *Mediodía luminoso* y *Noche de luna* con `isNight: true`).
- `shaders/skyCloudGLSL.js` + `shaders/skyShader.js` — Función GLSL compartida (`evalSummerSkyAndClouds`) 100% sin costuras en 360° (ruido 3D quíntico limpio de 2 octavas sobre `dir.xz`, sin micro-ruido sucio), morfología *dual-phase*, **sombras prolijas en bandas cel-shaded limpias usadas únicamente para definir volumen 3D**, control dinámico de clima `uWeather` (`0.0` despejado → `1.0` tormenta), cielo nocturno con estrellas titilantes y luna llena con halo (`uNightAmount`), velo de neblina (`uFogDensity`) y destellos de relámpago (`uLightning`).
- `shaders/terrainMaterial.js` — Suelo pasto liso + motas soleadas + playa con arena húmeda sincronizada con la marea (`uTime`) + modo nieve cel-shaded (`uSnowAmount`) + pozas de lluvia multi-escala restringidas físicamente a áreas planas (`< 9°`) y depresiones (`aDepression`) con reflejo y aros de gotas (`uRainWetness`) + neblina densa (`uFogDensity`) + destello de rayo (`uLightning`) + sombras redondeadas.
- `shaders/seaMaterial.js` — Mar espejo estilo *Summer Afternoon* (`560×560m`) que llama a la misma `evalSummerSkyAndClouds` para reflejar **1-a-1 las nubes y el clima (`uWeather`)** en cintas horizontales onduladas, con marea viva entrando/saliendo de la playa, oleaje dinámico según viento (`uWindStrength`), modo noche (`uNightAmount`), neblina densa (`uFogDensity`) y reflejo de relámpagos (`uLightning`).
- `shaders/rockMaterial.js` — 3 bandas cel-shaded para rocas + manto superior de nieve limpia (`uSnowAmount`) + `uFogDensity` + `uLightning`.
- `shaders/bushMaterial.js` — Follaje Voronoi + viento variable (`uWindStrength`) + fade por líneas horizontales + capas de nieve superiores cel-shaded (`uSnowAmount`) + `uFogDensity` + `uLightning`.
- `shaders/grassMaterial.js` — Matitas instanciadas con onda de viento y ráfagas fuertes (`uWindStrength`), recepción de sombras, escarcha invernal (`uSnowAmount`), `uFogDensity` y `uLightning`.
- `shaders/treeMaterial.js` — `createTreeCanopyMaterial`, `createPineCanopyMaterial` (verde bosque oscuro), `createTreeTrunkMaterial`, con capas de nieve cel-shaded en copas (`uSnowAmount`), ráfagas de viento (`uWindStrength`), `uFogDensity` y `uLightning`.
- `shaders/celPropMaterial.js` — Material vertex-color cel-shaded + helper `colorizeGeometry(geo, hex)`.
- `shaders/sketchEdges.js` — `createSketchLines` para contornos dibujados a mano no uniformes.
- `shaders/paperFilter.js` — Filtro de papel acuarela y desaturación activable.

### Modelos 3D Procedurales (`src/world/` y `src/player/`)
- **Terreno costero y atmósfera:** `TerrainBuilder.js` (`SEA_LEVEL`, atributo de concavidad `aDepression`, islas/penínsulas con colinas suaves y caletas de arena) + `WorldManager` (`setSnowAmount`, `setRainWetness`, `setFogDensity`, `setWindStrength`, `setLightningFlash`) + `FirstPersonController.js` (colisiones BVH, teclado/ratón en PC y control móvil ergonómico multi-touch con joystick virtual flotante 360° + auto-sprint + giro de cámara simultáneo + botón de salto).
- **Rocas (5 arquetipos):** `RockBuilder.js` (`buildRocksGeometry`).
- **Arbustos Voronoi de alta densidad (1,280 tris):** `BushBuilder.js` (`buildBushes`).
- **Pasto instanciado (~2,200 matas en 1 draw call):** `GrassBuilder.js` (`buildGrassMesh`).
- **Árboles frondosos (5 especies):** `TreeBuilder.js` (`buildTrees`, `buildSingleTreeArchetype`: roble ancho, ciprés esbelto, costero inclinado, bifurcado en Y, pino escalonado).
- **Pino cónico frondoso oscuro (~6,520 tris Voronoi):** `PineBuilder.js` (`buildConicalPine` — 6–7 faldones volumétricos con grosor real y raíces acampanadas, usar con `createPineCanopyMaterial`).
- **Palmera costera estilizada (~1,348 tris):** `PalmBuilder.js` (`buildPalmTreeGeometry` — tronco alto fino curvado en S + corona tipo roseta de ~56 hojas puntiagudas anchas en pliegue V verde oliva, usar con `celPropMaterial`).
- **Casas y estructuras (7 tipos herméticos):** `HouseBuilder.js` (`buildCoastalHouseGeometry`, `buildWoodenShedGeometry`, `buildDormerHouseGeometry`, `buildLowPorchHouseGeometry`, `buildLShapedHouseGeometry`, `buildFlatTowerHouseGeometry`, `buildNarrowChimneyHouseGeometry` — actualizadas con tejados acanalados con margen de madera, tapaventanas de madera y persianas con lamas).
- **Kit Modular 3D Armable (19 piezas + Combinador interactivo):**
  - `ModularKit.js` (`KIT_SPEC`: `U=2.0m`, `H=2.6m`, `T=0.24m`, `OVERLAP=0.04m`, `EMBED=0.14m`): `buildFacadeDetail` (para montar detalles sobre cascos continuos sin costuras), `buildWallSolid`, `buildWallTimberFrame` (riostras punto-a-punto sin huecos), `buildWallWoodPlanks`, `buildWallWindow` (persianas con lamas), `buildWallWindowShutter` (tapaventanas de madera con lamas y jardinera), `buildWallArchedWindow`, `buildWallDoor`, `buildWallArchedDoor` (tablones centrales hasta la cima del arco), `buildCornerPost`, `buildFoundationCell`, `buildRoofGable`, `buildRoofPyramid` (soporta `corrugated`, `tiles` y `snowy` 4 aguas nevado), `buildZincShedRoof`, `buildRoofFlatTerrace`, `buildRoofDormer`, `buildPorchBay`, `buildChimney`, `buildExternalChimney`, `buildBalcony`, `buildExteriorStairs`. Todos los tejados admiten `roofStyle: 'corrugated'` (acanalado tipo cobertizo, por defecto), `'tiles'` (tejas escalonadas) o `'snowy'` (nevado), siempre con margen inferior de madera.
  - `ModularAssembler.js` (`assembleModularBuilding`, `assembleCustomModularCombo`, `ASSEMBLY_RULES`): usa cascos continuos de estuco/zócalo/vigas por bloque (cero líneas verticales entre módulos), pilares esquineros continuos de piso a techo, cimentación hundida `-1.0m` y anexos con encastre. Incluye **Combinador modular** en panel lateral desplegable + control de rotación (`E` / slider `0–360°`) en `catalog.html`.
- **Kit Aldea Nevada / Medieval (11 piezas + 2 edificios ensamblados):** `WinterVillageKit.js` (`WINTER_PALETTE`, 100% compatible con `KIT_SPEC` y `ModularAssembler.js`): `buildWallMedievalTimber` (entramado Tudor en X), `buildWallStoneBase` (mampostería de piedra), `buildWallDoubleWindow` (ventanas dobles cálidas con nieve en alféizar), `buildWallShopWindow` (escaparate de taberna 3×2 + cornisa nevada + farol), `buildWallRoundAtticWindow` (ojo de buey), `buildRoofSnowyGable` (techo alpino empinado nevado), `buildRoofPyramid({ roofStyle: 'snowy' })` (techo 4 aguas nevado), `buildSnowyDormer`, `buildSnowyChimney`, `buildSnowyPorch`, `buildWaterwheel` (rueda de molino de agua), `buildWallLantern`. Ensamblajes listos: `assembleSnowyWatermill` y `assembleSnowyTownhouse`.
- **Mobiliario:** `PropBuilder.js` (`buildStreetLampGeometry`, `buildWoodenBenchGeometry({ snowy })` con versión de verano y versión nevada con cojines 3D de nieve en asiento y respaldo).
- **Fauna:** `BirdBuilder.js` (`createBirdFlock` — bandada instanciada con aleteo en GPU).
- **Lluvia intensa, copos de nieve, rayos 3D y nubes bajas de niebla:** `RainSystem.js` (4,200 gotas de tormenta vs 2,800 copos circulares suaves de nieve mutuamente excluyentes en modo nieve), `LightningSystem.js` (rayos 3D ramificados con doble destello) y `LowMistSystem.js` (88 nubes bajas difuminadas flotando entre los árboles con el viento).
- **Escáner de Mapa Real Ghibli (`map.html`, `src/map/`):** `GeoDataLoader.js` (relieve satelital real AWS Terrarium DEM + vectores en vivo de OpenStreetMap Overpass), `VillaSanPedroMap.js` (plano vectorial exacto de **Villa San Pedro, Pucón** trazado desde mapa y vista satelital: Avenida Huife S-907, Escuela Villa San Pedro, Supermercado Eluney, Refugio Reñma, cancha/plaza abierta, río y manzanas reales), `MapTerrainMaterial.js` (terreno cel-shaded con caminos y ríos reales rasterizados), `RealMapWorld.js` (validación estricta de huella contra caminos para cero casas sobre calles, cinturón denso de pinos/bosque de Pucón, faroles, bancas y colisiones BVH).
- **Catálogo 3D interactivo:** `catalog.html` + `src/catalog.js` (visor con órbita, panel lateral desplegable del combinador modular, rotación de estructuras `E`, filtro de papel `P` y modo nieve `N`).

---

## 5. Flujo Recomendado al Crear un Nuevo Juego con Esta Skill

1. **Definir el tipo de juego y cámara** (primera persona con `FirstPersonController.js` + `three-mesh-bvh`, tercera persona, conducción, exploración de isla, etc.).
2. **Importar el núcleo visual** (`palette.js`, `skyShader.js`, `terrainMaterial.js`, `seaMaterial.js`, `CloudBuilder.js`, `paperFilter.js`) desde `sony0908/summer-world` (clonando o copiando los módulos).
3. **Seleccionar y ensamblar los builders 3D** que necesite el bioma (playa con `PalmBuilder` + `seaMaterial`, bosque con `PineBuilder` + `TreeBuilder`, aldea con `HouseBuilder` + `PropBuilder`, cielo con `BirdBuilder` + `CloudBuilder`).
4. **Verificar visualmente en el navegador** que no haya errores WebGL/shader, que las sombras se vean redondeadas y parejas, y que ningún prop flote o quede bajo el agua.

---

## 6. Mantenimiento Continuo de Esta Skill

Cada vez que en `summer-world` se agregue un modelo 3D nuevo, se mejore un shader o se descubra una mejora visual/técnica importante, actualizar tanto `.agents/skills/juegos-ghibli/SKILL.md` en el repositorio como la skill global `juegos-ghibli` (usando `update_skill`) para que la receta maestra siempre refleje la versión más pulida del proyecto.
