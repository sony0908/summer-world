# Sincronización automática de la skill `juegos-ghibli`

Este repositorio (`summer-world`) funciona como la biblioteca base y laboratorio visual de la skill **`juegos-ghibli`**.

## Regla para el agente
Cada vez que en este proyecto se realice un cambio significativo en:
- Modelos 3D procedurales (`src/world/*.js`: nuevos assets, rediseños de geometría o nuevas variantes),
- Shaders, iluminación, paleta o post-proceso (`src/shaders/*.js`, `src/core/palette.js`),
- Mecánicas reutilizables de mundo/cámara/colisiones (`src/player/`, `WorldManager.js`),

debes actualizar **al final de la tarea**:
1. La copia del repositorio en `.agents/skills/juegos-ghibli/SKILL.md` (y subirla en el mismo commit a `main`), y
2. La skill global `juegos-ghibli` mediante la herramienta `update_skill` (pasando `skill_dir: "/home/antigravity/summer-world/.agents/skills/juegos-ghibli"`),

manteniendo el inventario de modelos 3D, las reglas visuales y las lecciones aprendidas siempre al día y concisas.
