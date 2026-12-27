/**
 * Presets de exportación vertical 9:16 para Instagram Reels / YouTube Shorts / TikTok.
 * Prioriza MP4 (H.264) publicable (MediaRecorder MP4 nativo o WebCodecs + mp4-muxer),
 * manteniendo WebM (VP9/VP8) solo como fallback de vista previa.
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

// Zona segura vertical 9:16 alineada con la skill cinematografia-vertical
export const SAFE_ZONE_916 = {
  topRatio: 0.12,        // Evitar rostros arriba (UI/título plataforma)
  bottomRatio: 0.22,     // Zona de subtítulos + UI inferior
  sideRatio: 0.06,       // Margen lateral mínimo (6% cada lado)
  subtitleYRatio: 0.76,  // Altura guía de subtítulos
};

/**
 * Detecta si el navegador soporta grabación MP4 H.264 nativa vía MediaRecorder.
 */
export function pickNativeMp4MimeType({ withAudio = false } = {}) {
  if (typeof MediaRecorder === 'undefined') return null;

  const candidates = withAudio
    ? [
        { mimeType: 'video/mp4;codecs=avc1.640028,mp4a.40.2', codecLabel: 'MP4 H.264+AAC (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', codecLabel: 'MP4 H.264+AAC (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', codecLabel: 'MP4 H.264+AAC (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4', codecLabel: 'MP4 (Nativo)', ext: 'mp4' },
      ]
    : [
        { mimeType: 'video/mp4;codecs=avc1.640028', codecLabel: 'MP4 H.264 (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1.42E01E', codecLabel: 'MP4 H.264 (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4;codecs=avc1', codecLabel: 'MP4 H.264 (Nativo)', ext: 'mp4' },
        { mimeType: 'video/mp4', codecLabel: 'MP4 (Nativo)', ext: 'mp4' },
      ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch { /* ignore */ }
  }
  return null;
}

/**
 * Detecta la mejor configuración H.264 soportada por WebCodecs VideoEncoder.
 */
export async function pickWebCodecsH264Config(preset) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const codecs = [
    { codec: 'avc1.640028', label: 'MP4 H.264 High (WebCodecs)' },
    { codec: 'avc1.42001f', label: 'MP4 H.264 Baseline (WebCodecs)' },
  ];
  for (const c of codecs) {
    const cfg = {
      codec: c.codec,
      width: preset.width,
      height: preset.height,
      bitrate: preset.videoBitsPerSecond,
      framerate: preset.fps,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support?.supported) {
        return { config: cfg, codecLabel: c.label, ext: 'mp4', mimeType: 'video/mp4' };
      }
    } catch { /* try next codec */ }
  }
  return null;
}

/**
 * Fallback WebM (vista previa) si el navegador no soporta MP4 nativo ni WebCodecs.
 */
export function pickSupportedWebmMimeType({ withAudio = false } = {}) {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', codecLabel: 'unsupported', ext: 'webm' };
  }

  const candidates = withAudio
    ? [
        { mimeType: 'video/webm;codecs=vp9,opus', codecLabel: 'WebM VP9+Opus (Preview)', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8,opus', codecLabel: 'WebM VP8+Opus (Preview)', ext: 'webm' },
        { mimeType: 'video/webm', codecLabel: 'WebM (Preview)', ext: 'webm' },
      ]
    : [
        { mimeType: 'video/webm;codecs=vp9', codecLabel: 'WebM VP9 (Preview)', ext: 'webm' },
        { mimeType: 'video/webm;codecs=vp8', codecLabel: 'WebM VP8 (Preview)', ext: 'webm' },
        { mimeType: 'video/webm', codecLabel: 'WebM (Preview)', ext: 'webm' },
      ];

  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', codecLabel: 'WebM (Preview)', ext: 'webm' };
}

export function getExportPreset(presetId = 'hd720') {
  return EXPORT_PRESETS_916[presetId] || EXPORT_PRESETS_916.hd720;
}
