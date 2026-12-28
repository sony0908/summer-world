/**
 * Vercel Serverless Function — Afinar boceto 3D con IA (Gemini) para Feather Web.
 * Recibe los trazos 3D muestreados del usuario + una pista opcional ("casita", "farol", etc.),
 * entiende qué objeto está dibujando, cierra esquinas abiertas / alinea aristas chuecas,
 * y sugiere una paleta acuarela estilo Studio Ghibli.
 */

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

async function callGeminiWithFallback(apiKey, prompt) {
  const preferred = (process.env.GEMINI_MODEL || '').trim();
  const candidates = Array.from(
    new Set([preferred, 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.6-flash'].filter(Boolean))
  );
  let lastError = 'No se pudo conectar con Gemini';

  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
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
      lastError = err?.name === 'AbortError' ? `Timeout 14s (${model})` : String(err?.message || err);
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
    const strokes = Array.isArray(body.strokes) ? body.strokes.slice(0, 40) : [];
    const hint = String(body.hint || '').trim();

    if (strokes.length === 0) {
      res.status(400).json({ error: 'No hay trazos para afinar.' });
      return;
    }

    const prompt = `Eres un asistente de dibujo 3D estilo Feather 3D y Studio Ghibli.
Analiza estos trazos 3D dibujados a mano por el usuario y ayúdalo a limpiar y cerrar su boceto SIN deformar su intención artística.

Pista opcional del usuario: "${hint || 'ninguna, dedúcelo de los trazos'}"

TRAZOS ACTUALES (id, color, brush, points [[x,y,z], ...]):
${JSON.stringify(strokes)}

TAREA:
1. Identifica qué parece estar dibujando ("detectedObject", ej. "Casita japonesa", "Farol", "Árbol", "Boceto geométrico").
2. Da un consejo breve de 1 frase en español ("advice") sobre qué detalle o cara conviene agregar después.
3. Devuelve "refinedStrokes" manteniendo los MISMOS "id" de los trazos que necesiten limpieza:
   - Cierra esquinas cercanas (si dos extremos están a menos de 0.35 unidades, ponlos en el mismo punto [x,y,z] promedio).
   - Si un trazo parece una arista arquitectónica casi horizontal/vertical/recta, endereza suavemente sus puntos intermedios.
   - NO inventes coordenadas lejanas ni cambies la escala o posición general del dibujo.
4. Sugiere una paleta acuarela Ghibli de 4 colores hex ("palette": ["#...", ...]) armoniosos para este objeto.

Responde SOLO JSON válido con este formato exacto:
{
  "detectedObject": "string",
  "advice": "string",
  "palette": ["#hex1", "#hex2", "#hex3", "#hex4"],
  "refinedStrokes": [
    { "id": 1, "points": [[x,y,z], [x,y,z]] }
  ]
}`;

    const { model, data } = await callGeminiWithFallback(apiKey, prompt);
    res.status(200).json({
      ok: true,
      model,
      detectedObject: String(data?.detectedObject || 'Boceto 3D'),
      advice: String(data?.advice || 'Esquinas ajustadas y listas para pintar con acuarela.'),
      palette: Array.isArray(data?.palette) ? data.palette.slice(0, 5) : [],
      refinedStrokes: Array.isArray(data?.refinedStrokes) ? data.refinedStrokes : [],
    });
  } catch (err) {
    res.status(500).json({
      fallback: true,
      error: String(err?.message || 'Error al afinar con Gemini'),
    });
  }
}
