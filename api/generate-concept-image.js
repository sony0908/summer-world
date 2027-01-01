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
    viewAngle === 'front'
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

async function tryGeminiImageModels(apiKey, prompt) {
  const preferred = (process.env.GEMINI_IMAGE_MODEL || '').trim();
  const candidates = Array.from(
    new Set([
      preferred,
      'gemini-2.5-flash-image-preview',
      'gemini-2.0-flash-exp-image-generation',
    ].filter(Boolean))
  );

  let lastError = '';
  for (const model of candidates) {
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
            responseModalities: ['IMAGE', 'TEXT'],
          },
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${model})`;
        continue;
      }
      const json = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find((p) => p?.inlineData?.data);
      if (imgPart?.inlineData?.data) {
        return {
          model,
          mimeType: imgPart.inlineData.mimeType || 'image/png',
          base64: imgPart.inlineData.data,
        };
      }
      lastError = `Sin imagen en respuesta (${model})`;
    } catch (err) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? `Timeout (${model})` : String(err?.message || err);
    }
  }

  // Respaldo con Imagen 3 en Gemini API (misma API key)
  const imagenModels = ['imagen-3.0-generate-002', 'imagen-3.0-fast-generate-001'];
  for (const model of imagenModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predict?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: '1:1',
            outputOptions: { mimeType: 'image/png' },
          },
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${model})`;
        continue;
      }
      const json = await res.json();
      const b64 = json?.predictions?.[0]?.bytesBase64Encoded;
      if (b64) {
        return {
          model,
          mimeType: 'image/png',
          base64: b64,
        };
      }
      lastError = `Sin bytesBase64Encoded (${model})`;
    } catch (err) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? `Timeout (${model})` : String(err?.message || err);
    }
  }

  throw new Error(lastError || 'No se pudo generar la imagen con Gemini');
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
