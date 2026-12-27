/**
 * Vercel Serverless Function — Paso 2 del Cerebro Narrativo:
 * Convierte un Guion Narrativo aprobado + Género + Memoria de ese género + Catálogo
 * en un Storyboard Técnico Multi-Escena / Multi-Toma en formato vertical 9:16,
 * incluyendo detección de recursos 3D faltantes clasificados por complejidad.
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
    new Set([preferred, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))
  );
  let lastError = 'Error desconocido al llamar a Gemini';

  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    let res;
    try {
      res = await fetch(endpoint, {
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
    } catch (err) {
      clearTimeout(timer);
      lastError = `${model}: ${err?.name === 'AbortError' ? 'timeout (>14s)' : (err?.message || 'error de red')}`;
      continue;
    }
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (raw) return { raw, model };
      lastError = `Modelo ${model} devolvió respuesta vacía`;
      continue;
    }

    const errTxt = await res.text().catch(() => '');
    lastError = `${model} (HTTP ${res.status}): ${errTxt.slice(0, 220)}`;
    if (res.status === 401 || res.status === 403) break;
  }
  throw new Error(lastError);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    res.status(501).json({ fallback: true, error: 'GEMINI_API_KEY no configurada en Vercel.' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const script = String(body.script || '').trim();
    const title = String(body.title || 'Corto Ghibli').trim();
    const genre = String(body.genre || 'ciencia_datos');
    const catalog = Array.isArray(body.catalog) ? body.catalog : [];
    const driveAssets = Array.isArray(body.driveAssets) ? body.driveAssets : [];
    const memoryContext = String(body.memoryContext || '').trim();

    if (!script) {
      res.status(400).json({ error: 'El guion está vacío.' });
      return;
    }

    const catalogList = catalog.map((c) => `${c.id} (${c.label})`).join(', ');
    const driveList = driveAssets.length > 0 ? driveAssets.join(', ') : 'ninguno aún';

    const prompt = `Eres un Director de Fotografía y Escenografía 3D especializado en cortos verticales (9:16) estilo Studio Ghibli.
Convierte el guion aprobado en un STORYBOARD MULTI-TOMA completo y coherente en formato JSON estricto.

GÉNERO DEL CORTO: ${genre}

CATÁLOGO DE PROPS DISPONIBLES (usa ÚNICAMENTE estos ids exactos en "props"):
${catalogList}

MODELOS .GLB EXTRA EN GOOGLE DRIVE DEL USUARIO:
${driveList}

LOCACIONES DISPONIBLES ("location"):
- "diorama" (Escenario Diorama Explicativo: plataforma flotante con prado limpio, ideal para ciencia, datos curiosos y explicaciones; zona útil x: -10..10, z: -10..10)
- "island" (Isla Costera con colinas, mar, playa y bosque; tierra firme ideal x: -10..16, z: -12..12)
- "clean" (Set Limpio de prado plano infinito; zona útil x: -18..18, z: -18..18)

ILUMINACIÓN ("lightingIndex"):
- 0 = Tarde luminosa Ghibli
- 1 = Atardecer / Ocaso dorado cálido
- 2 = Mediodía brillante
- 3 = Noche con luna y estrellas

TRANSICIONES ("transition"):
- "cut" (corte ágil, ideal para ciencia/datos/sci-fi)
- "dissolve" (fundido cruzado suave, ideal para Ghibli/infantil/historia)
- "fade_black" (fundido a negro dramático, ideal para terror/misterio o apertura)

MOVIMIENTOS DE CÁMARA ("autoMotion"):
- "none", "dolly" (travelling lateral), "orbit", "push" (acercar/alejar), "crane" (subir/bajar), "pan" (paneo), "aerial" (aéreo)
- "motionDir": 1 (derecha/acercar/subir) o -1 (izquierda/alejar/bajar)
- "motionSpeed": 0.2 a 3.0
- "handheldAmount": 0.0 a 1.0

REGLAS CINEMATOGRÁFICAS (cinematografia-vertical 9:16):
1. Crea una toma ("shot") por cada bloque del guion (4 a 9 tomas, 3 a 6s c/u).
2. Alterna tamaños de plano (gancho cercano/detalle 0-2s -> plano general -> medio -> detalle/reacción -> cierre). NUNCA 3 planos iguales seguidos ni tomas fijas >5s.
3. Distancia cámara-sujeto >=5m (sin atravesar estructuras), movimiento lento (motionSpeed 0.5-1.2), 22% inferior libre para subtítulos y "focalX" (-1..1, default 0) si el sujeto va descentrado.
4. Presets por género: ciencia_datos (cortes secos, push-in en revelación), historia_origen (dissolve, general inicial), terror_misterio (estático/push-in lento, fade_black), ciencia_ficcion (aéreo/grúa/órbita), infantil_ghibli (centrado, suave, sin handheld).
5. Usa "char_summer" (con "animClip" y "walkPath" opcional) si hay personaje humano. Si faltan objetos/personajes que NO están en el catálogo, NO inventes ids; repórtalos en "missingAssets" con "complexity": "simple" o "complex" y "shotIndex".
${memoryContext ? `\nPREFERENCIAS APRENDIDAS DEL DIRECTOR PARA ESTE GÉNERO (${genre}):\n${memoryContext}\n` : ''}

Devuelve ÚNICAMENTE JSON válido con esta estructura:
{
  "title": "${title}",
  "genre": "${genre}",
  "aspect": "9:16",
  "shots": [
    {
      "index": 1,
      "narration": "Texto exacto de esta toma",
      "durationSec": 5.0,
      "transition": "fade_black",
      "location": "diorama",
      "atmosphere": {
        "lightingIndex": 0,
        "weather": 0.3,
        "fog": 0.0,
        "wind": 0.2,
        "isSnowy": false,
        "paperFilter": false
      },
      "camera": {
        "aspect": "9:16",
        "focalX": 0,
        "fov": 46,
        "position": [11, 8, 15],
        "target": [0, 3, -2],
        "autoMotion": "dolly",
        "motionDir": 1,
        "motionSpeed": 0.7,
        "handheldAmount": 0.0,
        "segmentDuration": 4.5,
        "keyframes": []
      },
      "props": [
        { "type": "coastal_house", "x": 0, "z": -3, "rotDeg": 15, "scale": 1.0 }
      ]
    }
  ],
  "missingAssets": [
    {
      "name": "Nombre del activo faltante",
      "complexity": "complex",
      "shotIndex": 2,
      "suggestion": "Descripción visual y cómo crearlo"
    }
  ]
}

GUION APROBADO:
${script}`;

    const { raw, model } = await callGeminiWithFallback(apiKey, prompt, { temperature: 0.65 });
    const storyboard = parseGeminiJson(raw);
    storyboard.version = 2;
    storyboard.genre = genre;
    storyboard.aspect = '9:16';
    storyboard.script = script;
    storyboard.model = model;
    storyboard.source = 'gemini';
    if (Array.isArray(storyboard.shots)) {
      storyboard.shots = storyboard.shots.map((s, i) => ({
        ...s,
        id: s.id || `shot_${i + 1}`,
        index: i + 1,
      }));
    }

    res.status(200).json({ storyboard });
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Error al dirigir el storyboard.' });
  }
}
