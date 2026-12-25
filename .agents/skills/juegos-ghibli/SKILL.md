---
name: juegos-ghibli
description: Guía maestra de estilo visual pictórico cel-shaded / gouache estilo Studio Ghibli y Summer Afternoon para transformar cualquier modelo 3D (.glb/.obj/escaneos), fotografía de referencia, escenario o juego web en Three.js a esta estética exacta, reutilizando los shaders y la biblioteca procedural de sony0908/summer-world. Activar cuando el usuario pida crear un juego 3D, estilizar un modelo 3D o escaneo, o convertir una fotografía/referencia a este estilo visual.
---

# Juegos Ghibli — Guía Maestra de Estilo Visual (Look-Dev & Transformación 3D)

Esta skill define el **ADN visual exacto** de `sony0908/summer-world` (*Summer Afternoon* / Studio Ghibli *cel-shaded gouache*) y el procedimiento concreto para **transformar cualquier modelo 3D externo, escaneo de celular o fotografía de referencia** a este estilo limpio, cohesivo y jugable en Three.js.

---

## 1. ADN del Estilo Visual (Reglas Inquebrantables)

Todo objeto, escenario o juego bajo este estilo **debe** cumplir estas 6 reglas:

1. **Planos limpios, cero ruido sucio:**
   - Superficies lisas y prolijas estilo pintura *gouache*. Evitar texturas fotográficas ruidosas, *bump maps* granulados o degradados Lambert fangosos.
   - Las sombras se usan **exclusivamente para definir volumen 3D** con **2 o 3 bandas planas antialiasadas** (`float w = max(fwidth(val), 0.01); smoothstep(edge - w, edge + w, val)`).
2. **Color gouache luminoso y sombras con color (nunca negro):**
   - Configurar siempre `renderer.outputColorSpace = THREE.LinearSRGBColorSpace` para evitar lavado de tonos pastel.
   - Luces cálidas crema/sol (`uSunColor`), sombras frías azul-petróleo, verde-azulado o lavanda (`uShadowTint`). Jamás usar sombras grises sucias o negro puro.
3. **Sombras proyectadas redondeadas y sin pixelación:**
   - Mapa `2048×2048` (`PCFShadowMap`), frustum ortográfico compacto (`±30m` a `±38m`) con **texel-snapping** cada frame para cero parpadeo.
   - `shadow.bias = -0.00015`, `shadow.normalBias = 0.03`, `shadow.radius = 1.5–1.6`.
   - En cada `ShaderMaterial`: muestrear `getShadow(...)` y redondear el borde con `smoothstep(0.45, 0.55, raw)`.
4. **Líneas dibujadas a mano SOLO en rígidos, NUNCA en follaje ni nubes:**
   - **SÍ aplicar `createSketchLines` (`src/shaders/sketchEdges.js`)** en arquitectura, casas, muebles, vehículos, props y objetos escaneados rígidos: aristas estructurales (`thresholdAngle: 24°–32°`) subdivididas con ligero pulso orgánico (`wobble`) y tramos discontinuos (`keepChance ~0.78`) para sensación ilustrada a mano. Parentear siempre `mesh.add(lines)`.
   - **NUNCA** poner líneas de tinta negra sobre árboles, pinos, palmeras, arbustos, pasto o nubes.
5. **Geometría hermética y Regla de Oro en laderas (las paredes NUNCA se entierran ni flotan):**
   - Todo volumen arquitectónico debe ser cerrado (sin grietas en esquinas ni uniones de techo/muro).
   - **Regla de oro para casas en terreno inclinado:** nunca enterrar las paredes ni las puertas en la colina. Apoyar siempre el piso de la casa sobre la **cota máxima (`maxY + 0.14m`)** de su huella (`sampleFootprintHeights`) y nivelar hacia abajo con una **base de mampostería de piedra (`HillsideFoundationBuilder.js`)** enterrada profundamente en la pendiente + **balcón/pasadizo de madera con pilares, barandas y escalera automática** hasta tocar el suelo real.
   - Para rocas y troncos, hundir la base a la cota mínima para evitar fugas de luz (*peter-panning*).
6. **Acabado opcional de papel acuarela (`paperFilter.js`):**
   - Post-proceso MSAA `4x` activable (`P`) con grano sutil de papel prensado en frío y leve desaturación cálida.

---

## 2. Protocolo A: Transformar cualquier Modelo 3D o Escaneo (`.glb`, `.obj`, RealityScan / KIRI Engine) al Estilo del Juego

Cuando el usuario proporcione un modelo 3D externo (un mueble, personaje, vehículo, habitación escaneada con celular, etc.), seguir exactamente estos 5 pasos:

1. **Normalización de escala, pivote y normales:**
   - Centrar en XZ, apoyar la base en `y = 0` y normalizar a escala humana real (`1 unidad = 1 metro`).
   - Recalcular normales (`computeVertexNormals()`) en partes orgánicas para fundir facetas en bandas amplias; mantener aristas definidas en planos arquitectónicos/rígidos.
2. **Reemplazo de materiales PBR por Shader Cel-Shaded Gouache:**
   - **Si el modelo trae textura difusa (`material.map`):** sustituir `MeshStandardMaterial` por un `ShaderMaterial` cel-shaded que:
     - Muestree `map` con un ligero desenfoque/suavizado de micro-ruido (o nivel de mip suave) y **posterice/armonice** la saturación hacia tonos gouache limpios.
     - Reemplace las zonas demasiado oscuras del escaneo (sombras capturadas en la foto) levantando la luminancia mínima (`max(texCol, vec3(0.22))`) antes de aplicar nuestras 3 bandas limpias de iluminación (`darkCol`, `midCol`, `litCol`) con `uSunDir`, `uSunColor` y `uShadowTint`.
     - Reciba sombras redondeadas (`calcRoundedDirectionalShadow`) y soporte los uniforms de atmósfera (`uFogDensity`, `uSnowAmount`, `uLightning`).
   - **Si el modelo no trae textura (colores planos o vertex colors):** aplicar `createCelPropMaterial` (`src/shaders/celPropMaterial.js`) remapeando sus colores a la paleta gouache de `palette.js`.
3. **Aplicación selectiva de contornos dibujados a mano:**
   - Para mallas limpias / CAD / low-mid poly: agregar `createSketchLines(mesh.geometry, { thresholdAngle: 26, keepChance: 0.78 })`.
   - Para escaneos densos de fotogrametría (muchos triángulos irregulares): usar un `thresholdAngle` más alto (`38°–48°`) o solo silueta/borde de pantalla (*depth/normal edge*) para no ensuciar la superficie con cientos de rayas de ruido.
4. **Colisiones jugables instantáneas (`three-mesh-bvh`):**
   - Fusionar la geometría de colisión (o una versión simplificada/envolvente) en un `MeshBVH` para poder caminar adentro o alrededor con `FirstPersonController.js` (PC + joystick móvil).
5. **Integración atmosférica:**
   - Conectar el objeto/escena a `LIGHTING_PRESETS` (incluyendo *Noche de luna*), cielo/nubes, clima y filtro de papel.

---

## 3. Protocolo B: Transformar cualquier Fotografía o Ilustración de Referencia en Modelos 3D del Estilo

Cuando el usuario entregue una **fotografía** (una casa, calle, objeto, habitación, paisaje, mapa satelital, etc.) para recrearla en 3D con el estilo del juego:

1. **Extracción de Paleta y Silueta:**
   - Reducir la foto a **5–7 colores planos gouache** (estuco/pared, madera, techo, cristal celeste `#BDE1FF` o cálido interior, piedra/zócalo, acento).
   - Identificar las masas principales (cuerpo, cubierta, anexos, marcos) ignorando desorden fotográfico irrelevante.
2. **Reciclaje prioritario de la biblioteca (`sony0908/summer-world`):**
   - Antes de modelar desde cero, revisar si las piezas ya existen en `ModularKit.js`, `WinterVillageKit.js`, `HouseBuilder.js`, `PropBuilder.js`, `TreeBuilder.js`, `PineBuilder.js` o `PalmBuilder.js`.
3. **Modelado procedural hermético de piezas nuevas:**
   - Construir prismas cerrados, faldones encastrados por normal, marcos hundidos con persianas/lamas, y tubos orgánicos con marco de Bishop (sin estrangulamientos ni caras invertidas).
   - Pintar cada sub-pieza con `colorizeGeometry(geo, hex)` y fusionar para usar `createCelPropMaterial` + `createSketchLines`.
   - Si tiene versión invernal, añadir cojines de nieve 3D esculpidos (en techos/bancas) o compatibilidad con `uSnowAmount` (en terreno/rocas/vegetación).
4. **Verificación visual:**
   - Confirmar ausencia de errores WebGL/shader, sombras limpias y redondeadas, cero rendijas en uniones y cohesión total con el resto del mundo.

---

## 4. Paleta Gouache y Presets de Iluminación (`src/core/palette.js`)

- **Terreno:** `grassBase (0.45, 0.69, 0.51)`, `grassLight (0.51, 0.74, 0.54)`, `sandClean (0.87, 0.79, 0.63)`.
- **Arbustos:** `bushLit (0.15, 0.45, 0.36)`, `bushMid (0.08, 0.31, 0.27)`, `bushDark (0.04, 0.20, 0.20)`.
- **Árboles frondosos:** `treeLit (0.18, 0.54, 0.38)`, `treeMid (0.10, 0.38, 0.30)`, `treeDark (0.05, 0.22, 0.21)`.
- **Pinos bosque oscuro:** `pineLit (0.11, 0.34, 0.25)`, `pineMid (0.06, 0.23, 0.19)`, `pineDark (0.03, 0.12, 0.13)`.
- **Troncos:** `trunkLit (0.47, 0.34, 0.26)`, `trunkDark (0.28, 0.20, 0.17)`.
- **Rocas:** 4 tonos cálidos marfil/caliza (`0.88–0.93` en R/G, `0.79–0.83` en B).
- **Nieve cel-shaded:** luz `(0.95, 0.97, 1.00)`, medio `(0.84, 0.90, 0.96)`, sombra azulada `(0.69, 0.79, 0.90)`.
- **4 Presets de iluminación (`LIGHTING_PRESETS`):** *Tarde de verano*, *Atardecer dorado*, *Mediodía luminoso* y *Noche de luna* (`isNight: true`).

---

## 5. Inventario de Shaders y Modelos 3D Reciclables (`sony0908/summer-world`)

### Núcleo y Shaders (`src/core/`, `src/shaders/`)
- `core/noise.js` — `mulberry32`, `SeededNoise` (ruido 2D/3D determinista por semilla).
- `core/palette.js` — `SURFACE_COLORS` y `LIGHTING_PRESETS` (día, atardecer, mediodía y noche de luna).
- `shaders/celPropMaterial.js` — Material vertex-color cel-shaded de 3 bandas + `colorizeGeometry(geo, hex)`.
- `shaders/sketchEdges.js` — `createSketchLines` para contornos dibujados a mano no uniformes.
- `shaders/paperFilter.js` — Post-proceso MSAA 4x con textura de papel acuarela y desaturación activable (`P`).
- `shaders/skyCloudGLSL.js` + `shaders/skyShader.js` — Cielo 360° sin costuras, nubes limpias *dual-phase* con bandas de volumen, estrellas + luna llena (`uNightAmount`), neblina (`uFogDensity`), clima (`uWeather`) y relámpagos (`uLightning`).
- `shaders/terrainMaterial.js` — Pasto gouache + playa con marea + modo nieve (`uSnowAmount`) + pozas difuminadas en zonas planas/depresiones (`uRainWetness`, `aDepression`) + `uFogDensity` + `uLightning`.
- `shaders/seaMaterial.js` — Mar espejo que refleja 1-a-1 las nubes/clima/relámpagos, marea viva, oleaje por viento (`uWindStrength`) y modo noche.
- `shaders/rockMaterial.js` — 3 bandas cel-shaded + nieve superior (`uSnowAmount`) + niebla/rayos.
- `shaders/bushMaterial.js`, `shaders/treeMaterial.js`, `shaders/grassMaterial.js` — Follaje Voronoi con viento (`uWindStrength`), fade por franjas horizontales al acercarse, nieve superior (`uSnowAmount`), niebla y rayos.

### Modelos 3D, Atmósfera y Escáner de Mapas (`src/world/`, `src/map/`, `src/player/`)
- **Terreno y jugador:** `TerrainBuilder.js` (con `aDepression`), `WorldManager.js`, `FirstPersonController.js` (colisiones BVH + joystick táctil flotante 360° con auto-sprint y cámara simultánea en celular).
- **Naturaleza:** `RockBuilder.js` (5 arquetipos), `BushBuilder.js` (Voronoi 1,280 tris), `GrassBuilder.js` (~2,200 matas instanciadas), `TreeBuilder.js` (5 especies), `PineBuilder.js` (pino cónico oscuro ~6,520 tris), `PalmBuilder.js` (palmera estilizada), `BirdBuilder.js` (bandada GPU).
- **Arquitectura hermética y Kit Modular:** `HouseBuilder.js` (7 tipos de casas), `ModularKit.js` (19 piezas armables, techos acanalados / tejas / 4 aguas nevado con margen de madera, persianas con lamas y tapaventanas de madera), `ModularAssembler.js` (cascos continuos sin costuras + Combinador modular), `WinterVillageKit.js` (11 piezas medievales nevadas + molino de agua + casa alpina).
- **Mobiliario:** `PropBuilder.js` (farol curvo y banca de madera con opción `{ snowy: true }`).
- **Clima dinámico:** `RainSystem.js` (4,200 gotas de tormenta vs 2,800 copos circulares de nieve mutuamente excluyentes), `LightningSystem.js` (rayos 3D ramificados), `LowMistSystem.js` (88 nubes bajas difuminadas entre los árboles).
- **Escáner de Mapa Real Ghibli (`map.html`, `src/map/`):** `GeoDataLoader.js` (relieve satelital AWS Terrarium + OpenStreetMap), `VillaSanPedroMap.js` (plano exacto de Villa San Pedro, Pucón), `MapTerrainMaterial.js`, `RealMapWorld.js` (validación estricta contra caminos + minimapa en vivo).
- **Estudio de Grabación 3D (`studio.html`, `src/studio/`):** `CameraDirector.js` (keyframes Catmull-Rom con suavizado cinematográfico, movimientos automáticos órbita/travelling/aéreo, guías `16:9`/`9:16`/`1:1` + tercios, grabación real WebM via `MediaRecorder` y capturas PNG), `ScenePropManager.js` (colocación/rotación/escala de casas, árboles, props, pájaros e importador de modelos `.glb`/`.gltf` con shader *cel-shaded gouache* + líneas a mano automáticas) y cambio en vivo entre locaciones (*Isla Costera*, *Villa San Pedro* y *Set Limpio*).
- **Catálogo 3D interactivo:** `catalog.html` + `src/catalog.js` (órbita, combinador modular lateral desplegable, rotación `E`, filtro de papel `P` y modo nieve `N`).

---

## 6. Mantenimiento Continuo

Cada vez que en `summer-world` se mejore un shader, se agregue un estilizador de modelos `.glb` o se añadan nuevos assets, actualizar tanto `.agents/skills/juegos-ghibli/SKILL.md` como la skill global `juegos-ghibli` (`update_skill`).
