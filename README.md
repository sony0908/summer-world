# Colinas de Verano (`summer-world`)

Prototipo modular de juego 3D procedural en primera persona construido con **Vite + Three.js + `three-mesh-bvh`**, inspirado en el estilo visual *cel-shaded* / *gouache* de *Summer Afternoon* (Vicente Lucendo).

## Arquitectura modular (base para la receta maestra)
```text
src/
├── main.js                       # Orquestador: renderer, sombras centradas en el jugador, bucle y HUD
├── style.css                     # HUD estilo tarjetas inclinadas y controles táctiles
├── core/
│   ├── noise.js                  # PRNG determinista (Mulberry32) + ruido 2D/3D y FBM con semilla
│   └── palette.js                # Paleta gouache y presets de iluminación de la tarde
├── shaders/
│   ├── skyShader.js              # Domo de cielo y nubes cúmulos pictóricas animadas
│   ├── terrainMaterial.js        # Pasto uniforme, borde nítido de arena y sombras redondeadas
│   └── rockMaterial.js           # Rocas crema limpias con cel-shading de 3 bandas
├── world/
│   ├── TerrainBuilder.js         # Generador de colinas procedurales y muestreador de altura
│   ├── RockBuilder.js            # Generador de grupos de rocas escultóricas en 1 draw call
│   └── WorldManager.js           # Ensambla el mundo y construye el colisionador MeshBVH unificado
└── player/
    └── FirstPersonController.js  # Cápsula contra MeshBVH (caminar, deslizar y saltar sobre rocas)
```

## Controles
- `W A S D` o flechas: caminar
- `Shift`: correr
- `Espacio`: saltar (puedes subir encima de las rocas)
- **Arrastrar con el mouse** (o botón de mira arriba a la derecha): mirar alrededor
- `R`: generar nueva semilla procedural
- `L`: cambiar iluminación (*Tarde de verano*, *Atardecer dorado*, *Mediodía luminoso*)

## Desarrollo local en PC
```bash
git clone https://github.com/sony0908/summer-world.git
cd summer-world
npm install
npm run dev
```

## Despliegue en Vercel
Ya incluye `vercel.json` configurado para Vite (`npm run build` -> `dist/`):
1. Entra a [vercel.com/new](https://vercel.com/new) e importa `sony0908/summer-world`.
2. Vercel detectará Vite automáticamente; pulsa **Deploy**.
