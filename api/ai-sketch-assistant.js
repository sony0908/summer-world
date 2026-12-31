/**
 * Vercel Serverless Function — Modelado IA por Recetas JSON + Bucle Visual (Gemini).
 * REGLA ESTRICTA: Gemini NUNCA devuelve puntos de trazo crudos.
 * - mode "recipe": idea del usuario -> receta JSON { name, parts:[{ name, type, position, size, rotationY, color, params }] }
 * - mode "critique": recibe 3 capturas PNG (front, side, diagonal) + receta actual ->
 *   devuelve SOLO correcciones numéricas a la receta o { ok: true }.
 */

const ALLOWED_TYPES = [
  'trunk',
  'canopy',
  'branch',
  'roundedBox',
  'tube',
  'roof',
  'wheel',
  'eye',
  'leaf',
  'wing',
];

function parseGeminiJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

async function callGeminiWithImages(apiKey, prompt, pngList = []) {
  const preferred = (process.env.GEMINI_MODEL || '').trim();
  const candidates = Array.from(
    new Set([preferred, 'gemini-2.5-flash', 'gemini-2.0-flash'].filter(Boolean))
  );

  const parts = [{ text: prompt }];
  for (const img of pngList) {
    if (!img || typeof img !== 'string') continue;
    const cleanB64 = img.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
    if (cleanB64.length > 100 && cleanB64.length < 2_500_000) {
      parts.push({
        inlineData: {
          mimeType: 'image/png',
          data: cleanB64,
        },
      });
    }
  }

  let lastError = 'No se pudo conectar con Gemini';
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 18000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.55,
          },
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${model})`;
        continue;
      }
      const json = await res.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!text) {
        lastError = `Respuesta vacía (${model})`;
        continue;
      }
      return { model, data: parseGeminiJson(text) };
    } catch (err) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? `Timeout 18s (${model})` : String(err?.message || err);
    }
  }
  throw new Error(lastError);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(501).json({
      fallback: true,
      error: 'GEMINI_API_KEY no configurada en Vercel.',
    });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const mode = String(body.mode || 'recipe');
    const idea = String(body.idea || '').trim().slice(0, 240);

    if (mode === 'critique') {
      const recipe = body.recipe && typeof body.recipe === 'object' ? body.recipe : null;
      const snapshots = body.snapshots && typeof body.snapshots === 'object' ? body.snapshots : {};
      const iteration = Number(body.iteration || 1);

      if (!recipe || !Array.isArray(recipe.parts) || recipe.parts.length === 0) {
        res.status(400).json({ error: 'Receta inválida para revisión visual.' });
        return;
      }

      const pngs = [snapshots.front, snapshots.side, snapshots.diagonal].filter(Boolean);
      const prompt = `Eres un director de arte 3D estilo Studio Ghibli / acuarela.
Te muestro 3 vistas PNG (1: frente, 2: lateral, 3: diagonal) del modelo 3D generado para: "${idea || recipe.name}".
Esta es la iteración ${iteration} de máximo 3.

RECETA ACTUAL (índices 0 a ${recipe.parts.length - 1}):
${JSON.stringify(recipe)}

REGLAS ESTRICTAS:
- NUNCA devuelvas puntos de trazo ni geometría cruda.
- Revisa si hay piezas flotando, desconectadas, mal proporcionadas o enterradas bajo y=0.
- Si el modelo ya se ve coherente y bien proporcionado en las 3 vistas, responde { "ok": true, "reason": "Proporciones correctas" }.
- Si necesita ajustes, devuelve SOLO correcciones numéricas a los índices existentes (position, size, rotationY, color o params).

Responde SOLO JSON válido:
{
  "ok": false,
  "reason": "Explicación corta en español",
  "corrections": [
    { "index": 0, "position": [0, 1.0, 0], "size": [0.5, 2.0, 0.5], "rotationY": 0 }
  ]
}`;

      const { model, data } = await callGeminiWithImages(apiKey, prompt, pngs);
      res.status(200).json({
        ok: Boolean(data?.ok),
        model,
        reason: String(data?.reason || (data?.ok ? 'Modelo aprobado' : 'Ajustes sugeridos')),
        corrections: Array.isArray(data?.corrections) ? data.corrections : [],
      });
      return;
    }

    // Modo por defecto: "recipe" — devolver SOLO receta JSON estructurada
    const approvedRecipes = Array.isArray(body.memory?.approvedRecipes)
      ? body.memory.approvedRecipes.slice(0, 3)
      : [];

    const prompt = `Eres un diseñador de modelos 3D estilizados (acuarela suave Studio Ghibli / Feather 3D).
Debes describir el objeto pedido como una RECETA JSON de piezas 3D simples bien conectadas entre sí.

Idea del usuario: "${idea || 'árbol pequeño con copa frondosa'}"

TIPOS DE PIEZA PERMITIDOS (usa SOLO estos valores exactos en "type"):
${JSON.stringify(ALLOWED_TYPES)}

RECETAS APROBADAS PREVIAMENTE POR EL ARTISTA (referencia de gusto y paleta):
${JSON.stringify(approvedRecipes)}

REGLAS ESTRICTAS:
1. NUNCA devuelvas puntos de trazo ni listas de vértices. SOLO la receta JSON.
2. El suelo está en y = 0. Apoya la base del objeto cerca de y = 0 y conecta las piezas sin huecos flotantes.
3. Usa entre 3 y 10 piezas claras, con nombres cortos en español en "name" (ej. "tronco", "copa principal", "techo", "rueda delantera izq").
4. Cada pieza debe tener:
   - "name": string corto en español
   - "type": uno de los tipos permitidos
   - "position": [x, y, z] centro de la pieza en metros (rango típico -3 a 3 en x/z, 0 a 4 en y)
   - "size": [sx, sy, sz] ancho, alto y profundidad en metros (valores positivos entre 0.15 y 4.0)
   - "rotationY": rotación en radianes alrededor de Y (0 por defecto)
   - "color": color hex suave estilo acuarela Ghibli (ej. "#6b5239", "#7ea874", "#5d8ea8", "#cf5444", "#d8a24a", "#e8e2d5")
   - "params": objeto opcional (ej. { "tilt": 0.35, "style": "gable" })

Responde SOLO JSON válido con este formato exacto:
{
  "name": "Nombre corto del modelo",
  "parts": [
    {
      "name": "tronco",
      "type": "trunk",
      "position": [0, 0.9, 0],
      "size": [0.45, 1.8, 0.45],
      "rotationY": 0,
      "color": "#6b5239",
      "params": {}
    }
  ]
}`;

    const { model, data } = await callGeminiWithImages(apiKey, prompt, []);
    res.status(200).json({
      ok: true,
      model,
      recipe: {
        name: String(data?.name || idea || 'Modelo IA').slice(0, 60),
        parts: Array.isArray(data?.parts) ? data.parts : [],
      },
    });
  } catch (err) {
    res.status(500).json({
      fallback: true,
      error: String(err?.message || 'Error al conectar con Gemini'),
    });
  }
}
