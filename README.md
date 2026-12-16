# Colinas de Verano (`summer-world`)

Prototipo base de generación procedural 3D en primera persona hecho en **WebGL2** puro (sin dependencias externas), inspirado en el estilo gráfico *cel-shaded* y pictórico de *Summer Afternoon*.

## Qué incluye esta versión
- **Terreno procedural con semilla**: colinas suaves generadas con ruido FBM, pasto pastel uniforme y transición nítida a arena crema en laderas.
- **Piedras procedurales**: grupos de rocas crema escultóricas ancladas al terreno con colisión suave.
- **Sombras redondeadas en tiempo real**: mapa de sombras `2048×2048` centrado en el jugador con filtro circular bilineal de 12 muestras.
- **Cielo de tarde de verano**: nubes cúmulos pictóricas animadas y 3 modos de iluminación (*Tarde de verano*, *Atardecer dorado*, *Mediodía luminoso*).

## Controles
- `W A S D` o flechas: caminar
- `Shift`: correr
- `Espacio`: saltar
- **Arrastrar con el mouse** (o botón de mira arriba a la derecha): mirar alrededor
- `R`: generar nueva semilla procedural
- `L`: cambiar iluminación del día

## Desarrollo local en PC
```bash
git clone https://github.com/sony0908/summer-world.git
cd summer-world
npm run dev
```
O simplemente abre `index.html` con cualquier servidor estático (por ejemplo `python -m http.server 3000`).

## Despliegue en Vercel
El proyecto es estático y ya incluye `vercel.json`:
1. Entra a [vercel.com/new](https://vercel.com/new) e importa el repositorio `sony0908/summer-world`.
2. Deja **Framework Preset** en `Other` y **Build Command** vacío (sin comando de compilación).
3. Haz clic en **Deploy** — quedará publicado en segundos.
