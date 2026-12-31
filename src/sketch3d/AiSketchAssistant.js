/**
 * Orquestador del Asistente IA por Recetas JSON + Bucle Visual (máx. 3 iteraciones).
 * REGLA ESTRICTA: NUNCA pide a Gemini puntos de trazo crudos.
 * 1. Pide a Gemini SOLO una receta JSON { name, parts:[{ name, type, position, size, rotationY, color, params }] }.
 * 2. Construye la receta con AiRecipeBuilder.js usando Guide3DManager y Stroke3DManager.
 * 3. Bucle visual (máx. 3 pasos): renderiza 3 capturas PNG (frente, lateral, diagonal), las envía a Gemini
 *    pidiendo SOLO correcciones numéricas a la receta, reconstruye si hubo cambios y se detiene si Gemini dice ok.
 */
import * as THREE from 'three';
import {
  buildRecipeIntoScene,
  validateRecipe,
  applyRecipeCorrections,
} from './AiRecipeBuilder.js';

const MAX_VISUAL_ITERATIONS = 3;

/**
 * Renderiza 3 vistas PNG (front, side, diagonal) del modelo actual sin alterar permanentemente
 * la cámara del usuario ni incluir la guía temporal en la captura.
 */
function captureThreeViewsPng({ renderer, scene, camera, pivot, strokeManager, guideManager, groupIds = [] }) {
  const prevPos = camera.position.clone();
  const prevQuat = camera.quaternion.clone();
  const prevGuideVis = guideManager?.group ? guideManager.group.visible : true;

  // Calcular centro y tamaño del modelo generado
  const box = new THREE.Box3();
  const targetSet = new Set(groupIds);
  for (const s of strokeManager.strokes) {
    if (targetSet.size === 0 || targetSet.has(s.groupId)) {
      if (s.mesh?.visible) box.expandByObject(s.mesh);
    }
  }
  const center = box.isEmpty() ? pivot.clone() : box.getCenter(new THREE.Vector3());
  const size = box.isEmpty() ? new THREE.Vector3(2.4, 2.4, 2.4) : box.getSize(new THREE.Vector3());
  const maxDim = Math.max(1.2, size.x, size.y, size.z);
  const dist = maxDim * 1.85;

  if (guideManager?.group) guideManager.group.visible = false;

  const snapAt = (dx, dy, dz) => {
    camera.position.set(center.x + dx, center.y + dy, center.z + dz);
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
    renderer.render(scene, camera);
    try {
      return renderer.domElement.toDataURL('image/png');
    } catch {
      return '';
    }
  };

  const snapshots = {
    front: snapAt(0, maxDim * 0.15, dist),
    side: snapAt(dist, maxDim * 0.15, 0),
    diagonal: snapAt(dist * 0.72, maxDim * 0.52, dist * 0.72),
  };

  // Restaurar cámara y visibilidad de guía exactamente como estaban
  camera.position.copy(prevPos);
  camera.quaternion.copy(prevQuat);
  camera.updateMatrixWorld(true);
  if (guideManager?.group) guideManager.group.visible = prevGuideVis;
  renderer.render(scene, camera);

  return snapshots;
}

/**
 * Genera una receta JSON local coherente (solo tipos permitidos v1, nunca puntos crudos)
 * como respaldo cuando /api/ai-sketch-assistant no está disponible localmente.
 */
function buildLocalFallbackRecipe(idea = '') {
  const low = String(idea || '').toLowerCase();

  if (/casa|casita|tienda|cabaña|cabana|edificio|house|shop/.test(low)) {
    return {
      name: idea.trim() || 'Casita acuarela',
      parts: [
        { name: 'cuerpo casa', type: 'roundedBox', position: [0, 1.0, 0], size: [2.2, 2.0, 1.8], rotationY: 0, color: '#e8e2d5', params: {} },
        { name: 'techo', type: 'roof', position: [0, 2.55, 0], size: [2.6, 1.15, 2.2], rotationY: 0, color: '#5d8ea8', params: { style: 'gable' } },
        { name: 'puerta', type: 'roundedBox', position: [0, 0.55, 0.92], size: [0.55, 1.05, 0.14], rotationY: 0, color: '#6b5239', params: {} },
        { name: 'ventana izq', type: 'roundedBox', position: [-0.62, 1.25, 0.92], size: [0.46, 0.46, 0.14], rotationY: 0, color: '#9ad1c2', params: {} },
        { name: 'ventana der', type: 'roundedBox', position: [0.62, 1.25, 0.92], size: [0.46, 0.46, 0.14], rotationY: 0, color: '#9ad1c2', params: {} },
      ],
    };
  }

  if (/auto|coche|carro|bus|camion|camión|car/.test(low)) {
    return {
      name: idea.trim() || 'Auto retro',
      parts: [
        { name: 'carroceria', type: 'roundedBox', position: [0, 0.65, 0], size: [2.5, 0.72, 1.25], rotationY: 0, color: '#cf5444', params: {} },
        { name: 'cabina', type: 'roundedBox', position: [-0.15, 1.28, 0], size: [1.35, 0.62, 1.12], rotationY: 0, color: '#e8e2d5', params: {} },
        { name: 'rueda del izq', type: 'wheel', position: [0.78, 0.34, 0.66], size: [0.64, 0.64, 0.22], rotationY: 0, color: '#2b241d', params: {} },
        { name: 'rueda tras izq', type: 'wheel', position: [-0.78, 0.34, 0.66], size: [0.64, 0.64, 0.22], rotationY: 0, color: '#2b241d', params: {} },
        { name: 'rueda del der', type: 'wheel', position: [0.78, 0.34, -0.66], size: [0.64, 0.64, 0.22], rotationY: 0, color: '#2b241d', params: {} },
        { name: 'rueda tras der', type: 'wheel', position: [-0.78, 0.34, -0.66], size: [0.64, 0.64, 0.22], rotationY: 0, color: '#2b241d', params: {} },
      ],
    };
  }

  if (/pajaro|pájaro|buho|búho|ave|pato|bird|owl/.test(low)) {
    return {
      name: idea.trim() || 'Pájaro acuarela',
      parts: [
        { name: 'cuerpo', type: 'canopy', position: [0, 1.05, 0], size: [1.15, 1.35, 1.05], rotationY: 0, color: '#5d8ea8', params: {} },
        { name: 'ala izq', type: 'wing', position: [-0.78, 1.15, 0], size: [0.95, 0.55, 0.25], rotationY: 0.2, color: '#d8a24a', params: {} },
        { name: 'ala der', type: 'wing', position: [0.78, 1.15, 0], size: [0.95, 0.55, 0.25], rotationY: -0.2, color: '#d8a24a', params: {} },
        { name: 'ojo izq', type: 'eye', position: [-0.22, 1.35, 0.52], size: [0.22, 0.22, 0.14], rotationY: 0, color: '#e8e2d5', params: {} },
        { name: 'ojo der', type: 'eye', position: [0.22, 1.35, 0.52], size: [0.22, 0.22, 0.14], rotationY: 0, color: '#e8e2d5', params: {} },
      ],
    };
  }

  // Por defecto: árbol estilo Ghibli (tronco + ramas + copa + hojas)
  return {
    name: idea.trim() || 'Árbol Ghibli',
    parts: [
      { name: 'tronco', type: 'trunk', position: [0, 0.95, 0], size: [0.52, 1.9, 0.52], rotationY: 0, color: '#6b5239', params: { taper: 0.65 } },
      { name: 'rama izq', type: 'branch', position: [-0.55, 1.55, 0], size: [0.85, 0.45, 0.25], rotationY: 0.2, color: '#6b5239', params: { tilt: 0.65 } },
      { name: 'rama der', type: 'branch', position: [0.55, 1.48, 0.1], size: [0.82, 0.42, 0.25], rotationY: -0.25, color: '#6b5239', params: { tilt: 0.55 } },
      { name: 'copa principal', type: 'canopy', position: [0, 2.35, 0], size: [2.1, 1.55, 1.95], rotationY: 0, color: '#7ea874', params: {} },
      { name: 'copa lateral', type: 'canopy', position: [0.75, 2.05, 0.25], size: [1.15, 0.95, 1.05], rotationY: 0.4, color: '#9ad1c2', params: {} },
      { name: 'hoja acento', type: 'leaf', position: [-0.92, 1.92, 0.55], size: [0.46, 0.26, 0.14], rotationY: 0.35, color: '#d8a24a', params: {} },
    ],
  };
}

/**
 * Ejecuta el pipeline completo de modelado IA:
 * 1) Pide receta JSON a Gemini (con recetas aprobadas de AiTasteMemory).
 * 2) Construye trazos reales estilo acuarela con AiRecipeBuilder.
 * 3) Bucle visual (máx. 3 iteraciones) enviando front/side/diagonal PNGs y aplicando solo correcciones numéricas.
 */
export async function runAiRecipePipeline({
  idea,
  guideManager,
  strokeManager,
  renderer,
  scene,
  camera,
  pivot,
  tasteMemory,
  onProgress = () => {},
}) {
  const cleanIdea = String(idea || '').trim() || 'árbol frondoso estilo Ghibli';
  const approvedRecipes = tasteMemory ? tasteMemory.selectRelevantRecipes(cleanIdea, 3) : [];

  onProgress('Pidiendo receta 3D a Gemini...');

  let rawRecipe = null;
  let usedLocal = false;

  try {
    const res = await fetch('/api/ai-sketch-assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'recipe',
        idea: cleanIdea,
        memory: { approvedRecipes },
      }),
    });
    const json = await res.json();
    if (!res.ok || json.fallback || !json.recipe) {
      throw new Error(json.error || 'Sin respuesta de Gemini');
    }
    rawRecipe = json.recipe;
  } catch {
    usedLocal = true;
    rawRecipe = buildLocalFallbackRecipe(cleanIdea);
  }

  let recipe = validateRecipe(rawRecipe);
  if (!recipe) {
    usedLocal = true;
    recipe = validateRecipe(buildLocalFallbackRecipe(cleanIdea));
  }

  onProgress(`Construyendo "${recipe.name}" (${recipe.parts.length} piezas)...`);

  let built = buildRecipeIntoScene({
    recipe,
    guideManager,
    strokeManager,
    previousGroupIds: [],
    recordUndo: true,
  });

  // Bucle visual: máximo 3 iteraciones enviando front/side/diagonal PNGs a Gemini
  let iterations = 0;
  let lastReason = usedLocal ? 'Receta local construida' : 'Receta construida';

  if (!usedLocal) {
    for (let iter = 1; iter <= MAX_VISUAL_ITERATIONS; iter++) {
      iterations = iter;
      onProgress(`Revisando 3 vistas (${iter}/${MAX_VISUAL_ITERATIONS})...`);

      const snapshots = captureThreeViewsPng({
        renderer,
        scene,
        camera,
        pivot,
        strokeManager,
        guideManager,
        groupIds: built.groupIds,
      });

      try {
        const res = await fetch('/api/ai-sketch-assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'critique',
            idea: cleanIdea,
            recipe,
            snapshots,
            iteration: iter,
          }),
        });
        const critique = await res.json();
        if (!res.ok || critique.fallback) break;

        lastReason = String(critique.reason || lastReason);
        if (critique.ok) {
          onProgress(`Listo ✓ ${lastReason}`);
          break;
        }

        const { recipe: corrected, changed } = applyRecipeCorrections(recipe, critique.corrections);
        if (!changed) {
          onProgress(`Listo ✓ ${lastReason}`);
          break;
        }

        recipe = corrected;
        onProgress(`Ajustando proporciones (${iter}/${MAX_VISUAL_ITERATIONS}): ${lastReason}`);
        built = buildRecipeIntoScene({
          recipe,
          guideManager,
          strokeManager,
          previousGroupIds: built.groupIds,
          recordUndo: true,
        });
      } catch {
        break;
      }
    }
  }

  onProgress(
    usedLocal
      ? `Listo ✓ "${recipe.name}" (${built.partCount} piezas · modo local)`
      : `Listo ✓ "${recipe.name}" (${built.partCount} piezas · ${iterations} revisión/es)`
  );

  return {
    recipe,
    groupIds: built.groupIds,
    partCount: built.partCount,
    iterations,
    usedLocal,
    reason: lastReason,
  };
}
