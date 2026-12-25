/**
 * Vercel Serverless Function — Paso 1 del Cerebro Narrativo:
 * Convierte una Idea + Género + Duración objetivo (30s / 45s / 60s) en un
 * Guion Narrativo dividido en bloques de tomas editables por el director humano.
 */

const GENRE_PROMPTS = {
  ciencia_datos: 'Divulgación científica / dato curioso: gancho intrigante en los primeros 3 segundos, tono claro, sorprendente y ágil.',
  historia_origen: 'Historia / origen de algo: tono narrativo cálido y envolvente, con sentido de descubrimiento y cierre memorable.',
  terror_misterio: 'Terror / misterio: atmósfera tensa, frases pausadas que construyen suspenso progresivo y giro inquietante al final.',
  ciencia_ficcion: 'Ciencia ficción: tono cinematográfico, visionario y épico, mezclando asombro tecnológico con emoción humana.',
  infantil_ghibli: 'Serie animada infantil estilo Studio Ghibli: tono cálido, poético, mágico y tierno, fácil de entender y visualmente evocador.',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(501).json({ fallback: true, error: 'GEMINI_API_KEY no configurada en Vercel.' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const idea = String(body.idea || '').trim();
    const genre = String(body.genre || 'ciencia_datos');
    const durationSec = Math.max(20, Math.min(90, Number(body.durationSec) || 45));

    if (!idea) {
      res.status(400).json({ error: 'La idea está vacía.' });
      return;
    }

    const numShots = durationSec <= 30 ? 5 : durationSec >= 60 ? 9 : 7;
    const genreDesc = GENRE_PROMPTS[genre] || GENRE_PROMPTS.ciencia_datos;
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

    const prompt = `Eres un guionista experto en cortos verticales cinematográficos (9:16) con estética Studio Ghibli.
Convierte la siguiente IDEA en un guion narrativo en español dividido exactamente en ${numShots} tomas para un video de ~${durationSec} segundos.

GÉNERO Y TONO:
${genreDesc}

REGLAS:
1. Cada toma debe durar entre 4 y 7 segundos (aprox. 10 a 18 palabras por toma).
2. La Toma 1 DEBE tener un gancho fuerte que atrape atención en 3 segundos.
3. Escribe textos visuales que sugieran escenas 3D concretas (paisajes, casas, dioramas, noche, lluvia, bosque, faroles, etc.).
4. Devuelve ÚNICAMENTE JSON válido con esta estructura:
{
  "title": "Título breve del corto",
  "blocks": [
    { "shot": 1, "durationSec": 5, "narration": "Texto exacto que dirá la voz en off", "visualHint": "Breve idea visual de la toma" }
  ]
}

IDEA DEL USUARIO:
${idea}`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.75,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!geminiRes.ok) {
      const errTxt = await geminiRes.text().catch(() => '');
      res.status(502).json({ error: `Gemini error (${geminiRes.status}): ${errTxt.slice(0, 200)}` });
      return;
    }

    const data = await geminiRes.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(raw);
    const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
    const scriptText = blocks
      .map((b, i) => `[Toma ${b.shot || i + 1} · ${b.durationSec || 5}s] ${String(b.narration || '').trim()}`)
      .join('\n\n');

    res.status(200).json({
      title: parsed.title || idea.slice(0, 60),
      genre,
      durationSec,
      blocks,
      scriptText,
      source: 'gemini',
    });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Error al generar el guion narrativo.' });
  }
}
