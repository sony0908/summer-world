/**
 * Presets de exportación vertical 9:16 para Shorts / Reels / TikTok.
 * Incluye perfil seguro para PC con iGPU / Android (720p) y perfil HD (1080p),
 * además de zonas seguras de subtítulos para P0.2/P0.3.
 */

export const EXPORT_PRESETS_916 = {
  hd720: {
    id: 'hd720',
    label: '720×1280 · 30fps (Rápido iGPU/Móvil)',
    shortLabel: '720p 9:16',
    width: 720,
    height: 1280,
    fps: 30,
    videoBitsPerSecond: 5_000_000,
    audioBitsPerSecond: 128_000,
    aspect: 9 / 16,
  },
  fhd1080: {
    id: 'fhd1080',
    label: '1080×1920 · 30fps (Full HD)',
    shortLabel: '1080p 9:16',
    width: 1080,
    height: 1920,
    fps: 30,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 128_000,
    aspect: 9 / 16,
  },
};

// Zona segura vertical 9:16 (evita superponerse con UI de Reels/Shorts/TikTok)
export const SAFE_ZONE_916 = {
  topRatio: 0.13,
  bottomRatio: 0.22,
  sideRatio: 0.08,
  subtitleYRatio: 0.74,
};

/**
 * Selecciona el mejor contenedor/códec soportado por el navegador actual.
 */
export function pickSupportedVideoMimeType({ withAudio = false } = {}) {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', codecLabel: 'unsupported', ext: 'webm' };
  }

  const candidates = withAudio
    ? [
        { mimeType: 'video/webm;codecs=vp9,opus', codecLabel: 'VP9+Opus', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8,opus', codecLabel: 'VP8+Opus', ext: 'webm' },
        { mimeType: 'video/webm', codecLabel: 'WebM', ext: 'webm' },
      ]
    : [
        { mimeType: 'video/webm;codecs=vp9', codecLabel: 'VP9', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8', codecLabel: 'VP8', ext: 'webm' },
        { mimeType: 'video/webm', codecLabel: 'WebM', ext: 'webm' },
      ];

  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', codecLabel: 'WebM', ext: 'webm' };
}

export function getExportPreset(presetId = 'hd720') {
  return EXPORT_PRESETS_916[presetId] || EXPORT_PRESETS_916.hd720;
}
