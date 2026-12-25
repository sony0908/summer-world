/**
 * Vercel Serverless Function: Director de Cine IA para Estudio 3D Ghibli.
 * Recibe un guion en lenguaje natural + catálogo de objetos + memoria de preferencias
 * del usuario, y devuelve una receta JSON ejecutable por SceneSerializer.applySceneRecipe().
 *
 * Variables de entorno en Vercel:
 * - GEMINI_API_KEY (requerida para generación con Gemini)
 * - GEMINI_MODEL (opcional, por defecto "gemini-2.5-flash")
 */

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(501).json({
      fallback: true,
      error: 'GEMINI_API_KEY no está configurada en Vercel todavía.',
    });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const script = String(body.script || '').trim();
    const catalog = Array.isArray(body.catalog) ? body.catalog : [];
    const memoryContext = String(body.memoryContext || '').trim();
    const currentLocation = String(body.currentLocation || 'island');

    if (!script) {
      res.status(400).json({ error: 'El guion está vacío.' });
      return;
    }

    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const catalogList = catalog.map((c) => `${c.id} (${c.label})`).join(', ');

    const systemPrompt = `Eres un Director de Fotografía y Escenografía 3D especializado en animación estilo Studio Ghibli y Summer Afternoon.
Tu tarea es convertir el guion del usuario en un objeto JSON estricto que arme una escena 3D completa en Three.js.

CATÁLOGO DE PROPS DISPONIBLES (usa SOLO estos ids en "props"):
${catalogList}

LOCACIONES DISPONIBLES ("location"):
- "island" (Isla Costera con colinas, mar, playa y árboles; tierra firme ideal alrededor de x: -12..18, z: -14..14)
- "villa_san_pedro" (Villa San Pedro en Pucón, pueblo real con calles y casas; zona central alrededor de x: -16..16, z: -16..16)
- "clean" (Set Limpio de prado plano infinito para armar desde cero; zona central x: -20..20, z: -20..20)

ILUMINACIÓN ("lightingIndex"):
- 0 = Tarde luminosa Ghibli
- 1 = Atardecer / Ocaso dorado cálido
- 2 = Mediodía brillante
- 3 = Noche con luna y estrellas

MOVIMIENTOS DE CÁMARA ("autoMotion"):
- "none" (Fija), "dolly" (Travelling lateral), "orbit" (Órbita), "push" (Acercar/Alejar), "crane" (Grúa vertical), "pan" (Paneo en trípode), "aerial" (Aéreo)
- "motionDir": 1 (derecha / acercar / subir) o -1 (izquierda / alejar / bajar)
- "motionSpeed": número entre 0.2 y 3.0
- "handheldAmount": número entre 0.0 y 1.0

REGLAS IMPORTANTES:
1. Usa ÚNICAMENTE los ids EXACTOS del catálogo (por ejemplo: "coastal_house", "dormer_house", "porch_house", "l_house", "tower_house", "shed", "snowy_townhouse", "snowy_watermill", "wooden_walkway", "pine", "tree", "palm", "lamp", "bench", "birds").
2. Coloca la estructura principal cerca de camera.target (ej. alrededor de x: 0..6, z: -6..0) y separa casas al menos 9 metros entre sí para que SIEMPRE aparezcan bien encuadradas.
3. Coloca la cámara a 14–22 m frente a camera.target, mirando directamente hacia las casas/objetos que colocaste.
4. Si el guion pide un plano secuencia complejo, incluye 2 o 3 "keyframes" suaves.
5. Si el guion menciona elementos que NO existen en el catálogo (por ejemplo: puente, barco, tren, personaje, auto, fogata), NO inventes ids inválidos en "props"; repórtalos en "missingAssets" con nombre y sugerencia de cómo modelarlos en estilo Ghibli.
${memoryContext ? `\nPREFERENCIAS APRENDIDAS DEL DIRECTOR HUMANO (RESPÉTALAS PRIORITARIAMENTE):\n${memoryContext}\n` : ''}

Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta:
{
  "title": "Nombre corto de la escena",
  "location": "island" | "villa_san_pedro" | "clean",
  "atmosphere": {
    "lightingIndex": 0,
    "weather": 0.35,
    "fog": 0.0,
    "wind": 0.2,
    "isSnowy": false,
    "paperFilter": false
  },
  "camera": {
    "aspect": "16:9",
    "fov": 48,
    "position": [12, 9, 16],
    "target": [0, 3, -4],
    "autoMotion": "dolly",
    "motionDir": 1,
    "motionSpeed": 0.8,
    "handheldAmount": 0.0,
    "segmentDuration": 4.5,
    "keyframes": []
  },
  "props": [
    { "type": "coastal_house", "x": 0, "z": -4, "rotDeg": 20, "scale": 1.0 },
    { "type": "pine", "x": -7, "z": -8, "rotDeg": 0, "scale": 1.1 },
    { "type": "lamp", "x": 4, "z": 1, "rotDeg": 0, "scale": 1.0 }
  ],
  "missingAssets": [
    { "name": "Nombre del recurso faltante", "suggestion": "Cómo crearlo en estilo Ghibli" }
  ]
}`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${systemPrompt}\n\nLocación actual del estudio: ${currentLocation}\n\nGUION DEL USUARIO:\n${script}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.6,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!geminiRes.ok) {
      const errTxt = await geminiRes.text().catch(() => '');
      res.status(502).json({ error: `Gemini API error (${geminiRes.status}): ${errTxt.slice(0, 220)}` });
      return;
    }

    const geminiData = await geminiRes.json();
    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawText) {
      res.status(502).json({ error: 'Gemini devolvió una respuesta vacía.' });
      return;
    }

    const recipe = JSON.parse(rawText);
    recipe.version = 1;
    recipe.script = script;
    recipe.source = 'gemini';

    res.status(200).json({ recipe });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Error interno al generar la escena con IA.' });
  }
}
