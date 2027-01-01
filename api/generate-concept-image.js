/**
 * Vercel Serverless Function — Generador de imágenes 2D optimizadas para reconstrucción 3D (Hunyuan3D-2)
 * con la estética exacta de Summer World (Studio Ghibli / gouache limpio).
 * Usa la misma GEMINI_API_KEY configurada en Vercel.
 */

function buildOptimized3DConceptPrompt({ name, description, viewAngle = 'three_quarter', stylePreset = 'ghibli_gouache' }) {
  const subject = description && description.trim()
    ? `${name} — ${description.trim()}`
    : (name || 'wooden Japanese lantern');

  const viewText =
    viewAngle === 'a_pose_character'
      ? 'straight front full-body orthographic-like view in a clean symmetrical A-pose (arms slightly angled away from torso, relaxed hands, legs slightly apart, feet flat, no cape fused to arms, ready for 3D auto-rigging in Mixamo)'
      : viewAngle === 'front'
        ? 'straight front orthographic-like view'
        : viewAngle === 'side'
          ? 'clean side profile view'
          : 'clean 3/4 isometric-like view showing front, side and top clearly';

  const styleText =
    stylePreset === 'ghibli_gouache'
      ? 'Studio Ghibli hand-painted matte gouache illustration style, clean smooth color planes, warm pastel palette, soft cel-shaded look, no photorealistic metallic reflections, no noisy grunge texture'
      : 'clean stylized 3D game asset concept art, smooth matte painted surfaces, clear silhouette';

  return [
    `Single isolated 3D-ready concept object: ${subject}.`,
    `Camera: ${viewText}, full object completely visible inside frame with generous margin around all sides, nothing cropped.`,
    `Style: ${styleText}.`,
    `Lighting: even neutral studio lighting, NO harsh black shadows, NO cast floor shadow, NO ground plane, NO scenery, NO background elements.`,
    `Background: solid pure white (#FFFFFF) seamless background.`,
    `No text, no labels, no watermark, no multiple objects.`,
  ].join(' ');
}

async function callGenerateImageModel(apiKey, model, prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 28000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
        },
      }),
    });
    clearTimeout(timer);
    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message ? ` — ${errJson.error.message.slice(0, 140)}` : '';
      } catch {
        // Sin JSON de detalle
      }
      return { ok: false, status: res.status, error: `HTTP ${res.status} (${model})${detail}` };
    }
    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
    const inline = imgPart?.inlineData || imgPart?.inline_data;
    if (inline?.data) {
      return {
        ok: true,
        model,
        mimeType: inline.mimeType || inline.mime_type || 'image/png',
        base64: inline.data,
      };
    }
    return { ok: false, status: 200, error: `Sin imagen en respuesta (${model})` };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 0,
      error: err?.name === 'AbortError' ? `Timeout (${model})` : String(err?.message || err),
    };
  }
}

async function discoverImageModels(apiKey) {
  // Descubre dinámicamente modelos de imagen habilitados para esta API key
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) return [];
    const json = await res.json();
    const list = Array.isArray(json?.models) ? json.models : [];
    return list
      .filter((m) => {
        const name = String(m?.name || '').toLowerCase();
        const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return (name.includes('image') || name.includes('banana')) && methods.includes('generateContent');
      })
      .map((m) => String(m.name).replace(/^models\//, ''));
  } catch {
    return [];
  }
}

async function tryGeminiImageModels(apiKey, prompt) {
  const preferred = (process.env.GEMINI_IMAGE_MODEL || '').trim();
  const candidates = Array.from(
    new Set([
      preferred,
      'gemini-3.1-flash-lite-image',
      'gemini-3.1-flash-image',
      'gemini-2.5-flash-image',
      'gemini-nano-banana-3',
      'gemini-3-pro-image',
    ].filter(Boolean))
  );

  const tried = new Set();
  const errors = [];

  for (const model of candidates) {
    tried.add(model);
    const out = await callGenerateImageModel(apiKey, model, prompt);
    if (out.ok) return out;
    errors.push(out.error);
    // Si es error de cuota o facturación en un modelo válido, no tiene sentido seguir probando 404s
    if (out.status === 429 || out.status === 403) {
      throw new Error(out.error);
    }
  }

  // Respaldo dinámico: consultar qué modelos de imagen tiene habilitados esta API key
  const discovered = await discoverImageModels(apiKey);
  for (const model of discovered) {
    if (tried.has(model)) continue;
    tried.add(model);
    const out = await callGenerateImageModel(apiKey, model, prompt);
    if (out.ok) return out;
    errors.push(out.error);
  }

  throw new Error(errors[0] || 'No se encontró un modelo de generación de imágenes disponible para esta GEMINI_API_KEY.');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const name = String(body.name || '').trim().slice(0, 100);
  const description = String(body.description || '').trim().slice(0, 400);
  const viewAngle = String(body.viewAngle || 'three_quarter');
  const stylePreset = String(body.stylePreset || 'ghibli_gouache');

  const promptUsed = buildOptimized3DConceptPrompt({ name, description, viewAngle, stylePreset });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(501).json({
      fallback: true,
      promptUsed,
      error: 'GEMINI_API_KEY no configurada en Vercel.',
    });
    return;
  }

  try {
    const result = await tryGeminiImageModels(apiKey, promptUsed);
    res.status(200).json({
      ok: true,
      model: result.model,
      mimeType: result.mimeType,
      base64: result.base64,
      promptUsed,
    });
  } catch (err) {
    res.status(500).json({
      fallback: true,
      promptUsed,
      error: String(err?.message || 'Error al generar imagen'),
    });
  }
}
