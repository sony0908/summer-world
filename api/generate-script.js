/**
 * Vercel Serverless Function — Sala de Guion Pro (3 acciones en 1 endpoint):
 * - action: "generate"     -> Guion narrado AV profesional (con Modo Fuente Real + Biblia de Serie)
 * - action: "hooks"        -> 3 alternativas de Gancho (Toma 1) para elegir la mejor
 * - action: "rewrite_shot" -> Reescritura quirúrgica de una sola toma manteniendo continuidad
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
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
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
      lastError = `${model}: ${err?.name === 'AbortError' ? 'timeout (>12s)' : (err?.message || 'error de red')}`;
      continue;
    }
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (raw) return { raw, model };
      lastError = `${model}: respuesta vacía`;
      continue;
    }

    const errTxt = await res.text().catch(() => '');
    lastError = `${model} (HTTP ${res.status}): ${errTxt.slice(0, 220)}`;
    if (res.status === 401 || res.status === 403) break;
  }
  throw new Error(lastError);
}

function normalizeBlock(b, idx) {
  const narration = String(b?.narration || '').trim();
  const words = narration ? narration.split(/\s+/).length : 0;
  const estDur = Math.max(3, Math.min(12, Math.round((words / 2.4) * 2) / 2));
  return {
    shot: idx + 1,
    durationSec: Math.max(2, Math.min(15, Number(b?.durationSec) || estDur || 5)),
    narration,
    voiceTone: String(b?.voiceTone || 'natural').trim(),
    sfx: String(b?.sfx || '').trim(),
    shotType: String(b?.shotType || 'Plano Medio').trim(),
    visualHint: String(b?.visualHint || '').trim(),
  };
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
    const action = String(body.action || 'generate');
    const genre = String(body.genre || 'ciencia_datos');
    const genreDesc = GENRE_PROMPTS[genre] || GENRE_PROMPTS.ciencia_datos;
    const bibleText = String(body.bibleText || '').trim();
    const sourceText = String(body.sourceText || '').trim();
    const strictSource = Boolean(body.strictSource);

    // =========================================================================
    // ACCIÓN 2: 3 ALTERNATIVAS DE GANCHO (TOMA 1)
    // =========================================================================
    if (action === 'hooks') {
      const idea = String(body.idea || body.currentNarration || '').trim();
      if (!idea) {
        res.status(400).json({ error: 'Escribe una idea o un guion antes de pedir ganchos.' });
        return;
      }
      const prompt = `Eres un guionista experto en retención para cortos verticales (9:16).
Crea exactamente 3 GANCHOS INICIALES DISTINTOS (de 3 a 5 segundos, 8 a 14 palabras cada uno) para la Toma 1 de un video narrado en español.

GÉNERO: ${genreDesc}
IDEA / TEMA: ${idea}
${sourceText ? `FUENTE REAL (respeta los hechos): ${sourceText.slice(0, 1800)}` : ''}
${bibleText ? `BIBLIA DE SERIE: ${bibleText.slice(0, 800)}` : ''}

Cada gancho debe usar una estrategia distinta:
1. Pregunta o dato impactante directo.
2. Imagen sensorial / misterio inmediato (in media res).
3. Afirmación contraintuitiva o giro que rompe una creencia común.

Devuelve ÚNICAMENTE JSON válido:
{
  "hooks": [
    { "label": "Dato impactante", "narration": "...", "voiceTone": "intrigante", "visualHint": "...", "shotType": "Primer Plano" }
  ]
}`;
      const { raw, model } = await callGemini(apiKey, prompt);
      const parsed = parseGeminiJson(raw);
      const hooks = Array.isArray(parsed.hooks) ? parsed.hooks : [];
      res.status(200).json({ hooks, model });
      return;
    }

    // =========================================================================
    // ACCIÓN 3: REESCRITURA QUIRÚRGICA DE UNA SOLA TOMA
    // =========================================================================
    if (action === 'rewrite_shot') {
      const currentBlock = body.currentBlock || {};
      const instruction = String(body.instruction || 'Hazla más cinematográfica y natural').trim();
      const prevNarration = String(body.prevNarration || '').trim();
      const nextNarration = String(body.nextNarration || '').trim();

      const prompt = `Eres un editor de guiones cinematográficos estilo Studio Ghibli.
Reescribe ÚNICAMENTE esta toma de un video narrado en español siguiendo la instrucción del director, manteniendo continuidad exacta con las tomas vecinas.

GÉNERO: ${genreDesc}
TOMA ANTERIOR: ${prevNarration || '(inicio del corto)'}
TOMA ACTUAL A PULIR:
- Narración: ${currentBlock.narration || ''}
- Plano: ${currentBlock.shotType || 'Plano Medio'}
- Idea visual: ${currentBlock.visualHint || ''}
- Duración objetivo: ${currentBlock.durationSec || 5}s
TOMA SIGUIENTE: ${nextNarration || '(cierre del corto)'}
${sourceText && strictSource ? `FUENTE REAL ESTRICTA: ${sourceText.slice(0, 1800)}` : ''}
${bibleText ? `BIBLIA DE SERIE: ${bibleText.slice(0, 800)}` : ''}

INSTRUCCIÓN DEL DIRECTOR:
${instruction}

Devuelve ÚNICAMENTE JSON válido:
{
  "block": {
    "durationSec": 5,
    "narration": "Nueva narración pulida",
    "voiceTone": "tono vocal (ej. susurro tenso, asombro cálido, documental claro)",
    "sfx": "sonido ambiental sugerido",
    "shotType": "Plano General | Plano Medio | Primer Plano | Contrapicado | Detalle",
    "visualHint": "Descripción visual concreta"
  }
}`;
      const { raw, model } = await callGemini(apiKey, prompt);
      const parsed = parseGeminiJson(raw);
      const block = normalizeBlock(parsed.block || parsed, (Number(currentBlock.shot) || 1) - 1);
      res.status(200).json({ block, model });
      return;
    }

    // =========================================================================
    // ACCIÓN 1 (DEFAULT): GENERAR GUION NARRADO COMPLETO EN FORMATO AV
    // =========================================================================
    const idea = String(body.idea || '').trim();
    const structure = String(body.structure || 'auto');
    const audience = String(body.audience || 'general');
    const durationSec = Math.max(20, Math.min(90, Number(body.durationSec) || 45));
    const alternativeAngle = Boolean(body.alternativeAngle);

    if (!idea && !sourceText) {
      res.status(400).json({ error: 'Escribe una idea o pega una fuente real primero.' });
      return;
    }

    const numShots = durationSec <= 30 ? 5 : durationSec >= 60 ? 9 : 7;
    const structDesc = STRUCTURE_PROMPTS[structure] || STRUCTURE_PROMPTS.auto;

    const prompt = `Eres un guionista galardonado de cortometrajes narrados verticales (9:16) con estética Studio Ghibli.
Redacta un guion narrado en formato profesional Audio/Video (AV) en español, ORIGINAL y ESPECÍFICO, dividido en exactamente ${numShots} tomas para un corto de ~${durationSec} segundos.

GÉNERO Y TONO: ${genreDesc}
ESTRUCTURA NARRATIVA: ${structDesc}
PÚBLICO OBJETIVO: ${audience}
${alternativeAngle ? 'ENFOQUE ALTERNATIVO: Propón un ángulo narrativo radicalmente distinto al obvio (perspectiva inesperada, metáfora visual o inicio en medio de la acción).' : ''}
${bibleText ? `\nBIBLIA DE SERIE / CONTINUIDAD (RESPETAR SIEMPRE):\n${bibleText.slice(0, 1500)}\n` : ''}
${sourceText ? `\nFUENTE REAL PROPORCIONADA POR EL USUARIO:\n${sourceText.slice(0, 3500)}\n${strictSource ? 'REGLA DE VERACIDAD ESTRICTA: Usa SOLO hechos y datos presentes en la fuente real; NO inventes fechas, cifras ni eventos.' : 'Usa esta fuente como base principal y hazla entretenida.'}\n` : ''}

REGLAS ESTRICTAS DE CALIDAD:
1. Formato 100% NARRADO (voz en off de un narrador, sin diálogos complejos todavía).
2. PROHIBIDO usar clichés genéricos como "¿Alguna vez te preguntaste el verdadero origen de...?" o "Aunque parece algo cotidiano...". Empieza directo con una imagen o afirmación poderosa.
3. Ritmo real de locución: ~2.4 palabras por segundo (una toma de 5s debe tener entre 10 y 14 palabras).
4. En cada toma especifica:
   - "voiceTone": emoción vocal exacta (ej. "asombro suave", "susurro tenso", "cálido nostálgico", "claro entusiasta").
   - "sfx": ambiente o efecto sonoro breve (ej. "viento en pinos", "lluvia suave", "silencio tenso", "olas lejanas").
   - "shotType": elige variando entre "Plano General", "Plano Medio", "Primer Plano", "Contrapicado", "Detalle".
   - "visualHint": descripción visual cinematográfica concreta para el director 3D.

Devuelve ÚNICAMENTE JSON válido con esta estructura exacta:
{
  "title": "Título creativo y breve del corto",
  "blocks": [
    {
      "shot": 1,
      "durationSec": 5,
      "narration": "Texto exacto del narrador",
      "voiceTone": "asombro suave",
      "sfx": "viento suave",
      "shotType": "Plano General",
      "visualHint": "Descripción visual concreta"
    }
  ]
}

IDEA / TEMA DEL USUARIO:
${idea || '(Usar la fuente real proporcionada)'}`;

    const { raw, model } = await callGemini(apiKey, prompt);
    const parsed = parseGeminiJson(raw);
    const rawBlocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
    if (rawBlocks.length === 0) {
      throw new Error('Gemini devolvió un guion sin bloques.');
    }

    const blocks = rawBlocks.map((b, i) => normalizeBlock(b, i));
    const scriptText = blocks
      .map((b) => `[Toma ${b.shot} · ${b.durationSec}s · ${b.shotType}] ${b.narration}`)
      .join('\n\n');

    res.status(200).json({
      title: parsed.title || (idea || 'Corto Ghibli').slice(0, 60),
      genre,
      durationSec,
      blocks,
      scriptText,
      model,
      source: 'gemini',
    });
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Error al generar el guion narrativo.' });
  }
}
