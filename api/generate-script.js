/**
 * Vercel Serverless Function — Sala de Guion Creativo (Paso 1):
 * Usa modelos Gemini vigentes (gemini-3.8-flash -> gemini-3.6-flash -> gemini-3.5-flash-lite)
 * para redactar guiones originales y profundos por género, estructura narrativa y público.
 */

const GENRE_PROMPTS = {
  ciencia_datos: 'Divulgación científica / dato curioso: gancho intrigante basado en un hecho real o pregunta fascinante, explicación clara y visual, cierre que deje pensando al espectador.',
  historia_origen: 'Historia / origen de algo: relato documental cinematográfico con contexto histórico concreto, un punto de quiebre sorprendente y conclusión memorable.',
  terror_misterio: 'Terror / misterio: atmósfera inquietante, detalles sensoriales (sombras, sonidos, silencios), tensión creciente y giro escalofriante en la última toma.',
  ciencia_ficcion: 'Ciencia ficción: premisa futurista o cósmica original, asombro visual, conflicto humano íntimo y cierre poético o impactante.',
  infantil_ghibli: 'Serie animada infantil estilo Studio Ghibli: tono cálido, mágico, tierno y visualmente poético, con personajes entrañables y una pequeña enseñanza natural.',
};

const STRUCTURE_PROMPTS = {
  auto: 'Elige la mejor estructura narrativa para el tema.',
  gancho_giro: 'Estructura: Gancho en 3s → Desarrollo con misterio creciente → Giro inesperado al final.',
  explicativo: 'Estructura: Pregunta sorprendente → Explicación paso a paso muy visual → Dato final impactante.',
  poetico_ghibli: 'Estructura: Inicio contemplativo → Descubrimiento mágico → Emoción cálida de cierre.',
  primera_persona: 'Estructura: Narrado en primera persona como testimonio vivido, íntimo e inmersivo.',
};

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

async function callGemini(apiKey, prompt) {
  const preferred = (process.env.GEMINI_MODEL || '').trim();
  const candidates = Array.from(
    new Set([preferred, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))
  );
  let lastError = 'No se pudo conectar con Gemini API';

  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
        },
      }),
    });

    if (res.ok) {
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (raw) return { raw, model };
      lastError = `${model}: respuesta vacía`;
      continue;
    }

    const errTxt = await res.text().catch(() => '');
    lastError = `${model} (HTTP ${res.status}): ${errTxt.slice(0, 220)}`;
    // Si es 401/403 (API key inválida), no seguir probando modelos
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
    const idea = String(body.idea || '').trim();
    const genre = String(body.genre || 'ciencia_datos');
    const structure = String(body.structure || 'auto');
    const audience = String(body.audience || 'general');
    const durationSec = Math.max(20, Math.min(90, Number(body.durationSec) || 45));
    const alternativeAngle = Boolean(body.alternativeAngle);

    if (!idea) {
      res.status(400).json({ error: 'Escribe una idea o tema primero.' });
      return;
    }

    const numShots = durationSec <= 30 ? 5 : durationSec >= 60 ? 9 : 7;
    const genreDesc = GENRE_PROMPTS[genre] || GENRE_PROMPTS.ciencia_datos;
    const structDesc = STRUCTURE_PROMPTS[structure] || STRUCTURE_PROMPTS.auto;

    const prompt = `Eres un guionista galardonado de cortometrajes animados verticales (9:16) con sensibilidad visual estilo Studio Ghibli.
Convierte la siguiente IDEA en un guion narrativo ORIGINAL, CREATIVO y ESPECÍFICO en español, dividido en exactamente ${numShots} tomas para un corto de ~${durationSec} segundos.

GÉNERO Y TONO: ${genreDesc}
ESTRUCTURA NARRATIVA: ${structDesc}
PÚBLICO OBJETIVO: ${audience}
${alternativeAngle ? 'ENFOQUE ALTERNATIVO: Propón un ángulo narrativo totalmente distinto y más original al más obvio (por ejemplo: metáfora visual, inicio in media res o perspectiva inesperada).' : ''}

REGLAS ESTRICTAS DE CALIDAD:
1. PROHIBIDO usar frases plantilla genéricas como "¿Alguna vez te preguntaste el verdadero origen de...?" o "Aunque parece algo cotidiano...". Empieza directo con una imagen o afirmación concreta y poderosa sobre la idea.
2. Cada toma dura entre 4 y 7 segundos (10 a 20 palabras habladas naturales, con ritmo de locución real).
3. Incluye en cada toma una "visualHint" concreta y cinematográfica (ej. "Plano contrapicado de una cabaña iluminada entre neblina nocturna", "Diorama flotante mostrando capas de la atmósfera").
4. Devuelve ÚNICAMENTE JSON válido con esta estructura exacta:
{
  "title": "Título creativo y breve del corto",
  "blocks": [
    {
      "shot": 1,
      "durationSec": 5,
      "narration": "Texto exacto que dirá la voz en off en esta toma",
      "visualHint": "Descripción visual concreta de lo que se ve en pantalla"
    }
  ]
}

IDEA / TEMA DEL USUARIO:
${idea}`;

    const { raw, model } = await callGemini(apiKey, prompt);
    const parsed = parseGeminiJson(raw);
    const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
    if (blocks.length === 0) {
      throw new Error('Gemini devolvió un guion sin bloques.');
    }

    const scriptText = blocks
      .map((b, i) => `[Toma ${b.shot || i + 1} · ${b.durationSec || 5}s] ${String(b.narration || '').trim()}`)
      .join('\n\n');

    res.status(200).json({
      title: parsed.title || idea.slice(0, 60),
      genre,
      durationSec,
      blocks: blocks.map((b, i) => ({
        shot: i + 1,
        durationSec: Math.max(2, Math.min(12, Number(b.durationSec) || 5)),
        narration: String(b.narration || '').trim(),
        visualHint: String(b.visualHint || '').trim(),
      })),
      scriptText,
      model,
      source: 'gemini',
    });
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Error al generar el guion narrativo.' });
  }
}
