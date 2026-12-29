/**
 * Vercel Serverless Function — Asistente IA bidireccional para Feather Web (Gemini).
 * Soporta:
 * - mode "blockout" (A: IA parte): idea del usuario -> 5 a 12 piezas grandes editables.
 * - mode "detail_all" (B: Yo parto): lista estructurada de piezas + captura visual -> detalles en coordenadas
 *   locales (u, v) [-0.5, 0.5] sobre el plano exacto de cada pieza, sin mover ni deformar la estructura.
 * - mode "detail_part": regenera el detalle SOLO de una pieza seleccionada.
 * Una sola llamada a Gemini por toque; formato JSON cerrado y validado pieza por pieza.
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

async function callGeminiSingleShot(apiKey, prompt, screenshotBase64 = '') {
  const preferred = (process.env.GEMINI_MODEL || '').trim();
  const candidates = Array.from(
    new Set([preferred, 'gemini-2.5-flash', 'gemini-2.0-flash'].filter(Boolean))
  );

  const parts = [{ text: prompt }];
  if (screenshotBase64 && typeof screenshotBase64 === 'string') {
    const cleanB64 = screenshotBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
    if (cleanB64.length > 100 && cleanB64.length < 2_500_000) {
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: cleanB64,
        },
      });
    }
  }

  let lastError = 'No se pudo conectar con Gemini';
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 16000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.75,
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
      lastError = err?.name === 'AbortError' ? `Timeout 16s (${model})` : String(err?.message || err);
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
    const mode = String(body.mode || 'detail_all');
    const idea = String(body.idea || '').trim().slice(0, 240);
    const detailLevel = ['poco', 'medio', 'mucho'].includes(body.detailLevel) ? body.detailLevel : 'poco';
    const pieces = Array.isArray(body.pieces) ? body.pieces.slice(0, 20) : [];
    const targetPieceId = body.targetPieceId ?? null;
    const palette = Array.isArray(body.palette) ? body.palette.slice(0, 8) : ['#2b241d', '#9ad1c2', '#5d8ea8', '#c9965b', '#d8a24a'];
    const memory = body.memory && typeof body.memory === 'object' ? body.memory : { approved: [], avoidNotes: [] };
    const screenshotBase64 = typeof body.screenshotBase64 === 'string' ? body.screenshotBase64 : '';

    const memoryBlock = `
MEMORIA DE GUSTO DEL ARTISTA (máx. 3 ejemplos aprobados):
- Ejemplos que SÍ le gustaron: ${JSON.stringify((memory.approved || []).slice(0, 3))}
- Notas "esto no" a evitar: ${JSON.stringify((memory.avoidNotes || []).slice(0, 3))}`;

    let prompt = '';

    if (mode === 'blockout') {
      prompt = `Eres un asistente de boceto 3D estilo Feather 3D / acuarela suave Studio Ghibli.
El artista eligió el modo "IA parte": debes crear una estructura base SIMPLE (blockout) de 5 a 10 piezas grandes para que el artista la detalle después a mano.

Idea del artista: "${idea || 'casita pequeña de madera y techo azul'}"
Paleta suave permitida: ${JSON.stringify(palette)}
${memoryBlock}

REGLAS:
- Devuelve entre 5 y 10 piezas grandes y claras (ej. Pared frontal, Pared lateral, Techo frontal, Ventana 1, Puerta, etc.).
- Cada pieza vive en su propio plano 3D: plane = { origin:[x,y,z], right:[rx,ry,rz], up:[ux,uy,uz], normal:[nx,ny,nz] } y tamaño size = { w, h }.
- Usa trazos simples en coordenadas locales normalizadas uvPoints: [[u, v], ...] donde u y v están entre -0.5 y 0.5.
- brush: "ink" o "flat". tip: "pointed", "round", "flat" o "chisel". width: entre 0.02 y 0.14. opacity: entre 0.65 y 1.0.

Responde SOLO JSON válido:
{
  "summary": "Frase corta en español describiendo el blockout creado",
  "pieces": [
    {
      "name": "Pared frontal",
      "pieceType": "wall",
      "shape": "rectangle",
      "plane": { "origin": [0, 1.2, 0.8], "right": [1,0,0], "up": [0,1,0], "normal": [0,0,1] },
      "size": { "w": 2.4, "h": 2.0 },
      "strokes": [
        { "brush": "ink", "tip": "pointed", "color": "#2b241d", "width": 0.032, "opacity": 0.95, "uvPoints": [[-0.5,-0.5],[0.5,-0.5],[0.5,0.5],[-0.5,0.5],[-0.5,-0.5]] }
      ]
    }
  ]
}`;
    } else {
      const activePieces = mode === 'detail_part' && targetPieceId != null
        ? pieces.filter((p) => p.pieceId === targetPieceId)
        : pieces.filter((p) => !p.locked);

      if (activePieces.length === 0) {
        res.status(400).json({ error: 'No hay piezas desbloqueadas para detallar.' });
        return;
      }

      const strokeBudget = detailLevel === 'poco' ? '2 a 4 trazos sutiles' : (detailLevel === 'medio' ? '4 a 7 trazos' : '7 a 12 trazos');

      prompt = `Eres un asistente de ilustración 3D estilo Feather 3D / acuarela suave Studio Ghibli.
El artista ya construyó su estructura 3D y quiere que añadas DETALLES ENCIMA de sus piezas, respetando exactamente la forma y el plano de cada pieza. NUNCA muevas ni deformes su estructura.

Nota/estilo del artista: "${idea || 'detalles suaves hechos a mano'}"
Nivel de detalle pedido: "${detailLevel}" (${strokeBudget} por pieza).
Paleta suave permitida: ${JSON.stringify(palette)}
${memoryBlock}

PIEZAS ESTRUCTURADAS DEL ARTISTA (trabaja SOLO sobre estos pieceId):
${JSON.stringify(activePieces)}

REGLAS ESTRICTAS:
1. Devuelve UN objeto en "pieceDetails" por cada pieza que detalles, usando exactamente su "pieceId".
2. Todos los trazos deben ir en coordenadas locales normalizadas de ESA pieza: uvPoints: [[u, v], ...] con u en [-0.48, 0.48] y v en [-0.48, 0.48]. Así quedan pegados exactamente al plano de la pieza sin flotar nunca.
3. Si la pieza es "triangle" (ej. techo triangular), mantén los puntos dentro del triángulo (|u| <= (0.5 - v) * 0.52).
4. "detailLabel" debe ser corto (ej. "tejas", "ventana", "madera", "ladrillos") para nombrar el grupo "IA detalle: <detailLabel>".
5. "detailStyle" describe en 3-6 palabras el estilo aplicado (ej. "tejas curvas suaves en tinta").
6. Usa pinceles del usuario: brush "ink" o "flat", tip "pointed"|"round"|"flat"|"chisel", width entre 0.018 y 0.09, opacity entre 0.45 y 0.95.

Responde SOLO JSON válido:
{
  "summary": "Resumen breve en español de los detalles agregados",
  "pieceDetails": [
    {
      "pieceId": 1,
      "detailLabel": "tejas",
      "detailStyle": "tejas suaves en filas",
      "strokes": [
        { "brush": "ink", "tip": "pointed", "color": "#2b241d", "width": 0.026, "opacity": 0.85, "uvPoints": [[-0.35, 0.1], [0.0, 0.12], [0.35, 0.1]] }
      ]
    }
  ]
}`;
    }

    const { model, data } = await callGeminiSingleShot(apiKey, prompt, screenshotBase64);
    res.status(200).json({
      ok: true,
      model,
      mode,
      summary: String(data?.summary || 'Listo'),
      pieces: Array.isArray(data?.pieces) ? data.pieces : [],
      pieceDetails: Array.isArray(data?.pieceDetails) ? data.pieceDetails : [],
    });
  } catch (err) {
    res.status(500).json({
      fallback: true,
      error: String(err?.message || 'Error al conectar con Gemini'),
    });
  }
}
