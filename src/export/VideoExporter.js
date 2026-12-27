import { getExportPreset, pickSupportedVideoMimeType } from './ExportPreset916.js';

/**
 * Exportador secuencial 9:16 conectado a StoryboardPlayer + Timeline.
 * - Compone cada frame en un canvas 2D dedicado con proporción exacta 9:16 (720×1280 o 1080×1920).
 * - Quema las transiciones activas (fade_black y dissolve) directamente en el video final.
 * - Mide FPS efectivo de grabación, tiempo total de exportación y tamaño del archivo.
 * - Listo para recibir audioStream (P0.2) y drawOverlay para subtítulos quemados (P0.3).
 */
export class VideoExporter {
  constructor({ renderer, storyboardPlayer, onBeforeStart, onAfterStop }) {
    this.renderer = renderer;
    this.storyboardPlayer = storyboardPlayer;
    this.onBeforeStart = onBeforeStart || (() => {});
    this.onAfterStop = onAfterStop || (() => {});

    this.isExporting = false;
    this.preset = getExportPreset('hd720');
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });

    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.codecInfo = { mimeType: '', codecLabel: 'WebM', ext: 'webm' };

    this._startMs = 0;
    this._frameCount = 0;
    this._expectedDurationSec = 0;
    this._cancelled = false;
    this._prevPixelRatio = 1;
    this._drawOverlay = null;
    this._resolveExport = null;
    this._onProgress = () => {};
    this._onComplete = () => {};
    this._onStateChange = () => {};
  }

  onStateChange(cb) {
    this._onStateChange = cb;
  }

  onProgress(cb) {
    this._onProgress = cb;
  }

  onComplete(cb) {
    this._onComplete = cb;
  }

  _emitState() {
    this._onStateChange({
      isExporting: this.isExporting,
      preset: this.preset,
    });
  }

  /**
   * Calcula el rectángulo de recorte centrado 9:16 sobre el canvas WebGL fuente.
   */
  _computeSourceCrop(srcW, srcH, targetAspect = 9 / 16) {
    const srcAspect = srcW / Math.max(1, srcH);
    if (srcAspect > targetAspect) {
      const cropH = srcH;
      const cropW = Math.round(cropH * targetAspect);
      return { sx: Math.round((srcW - cropW) * 0.5), sy: 0, sw: cropW, sh: cropH };
    }
    const cropW = srcW;
    const cropH = Math.round(cropW / targetAspect);
    return { sx: 0, sy: Math.round((srcH - cropH) * 0.5), sw: cropW, sh: cropH };
  }

  /**
   * Inicia la exportación secuencial de todas las tomas del Storyboard actual.
   */
  async exportStoryboard({
    presetId = 'hd720',
    title = 'corto-916',
    audioStream = null,
    drawOverlay = null,
  } = {}) {
    if (this.isExporting) return null;
    if (!this.storyboardPlayer || !this.storyboardPlayer.hasShots()) {
      throw new Error('Primero crea o carga un Storyboard con al menos una toma.');
    }
    if (!this.canvas.captureStream || typeof MediaRecorder === 'undefined') {
      throw new Error('Tu navegador no soporta MediaRecorder / captureStream.');
    }

    const shots = this.storyboardPlayer.storyboard?.shots || [];
    this._expectedDurationSec = shots.reduce((acc, s) => acc + Math.max(1.5, Number(s.durationSec) || 5), 0);
    this.preset = getExportPreset(presetId);
    this.canvas.width = this.preset.width;
    this.canvas.height = this.preset.height;
    this._drawOverlay = drawOverlay;
    this._cancelled = false;
    this._frameCount = 0;

    // Bajar pixelRatio a 1 durante exportación para proteger FPS en PC iGPU y Android
    this._prevPixelRatio = this.renderer.getPixelRatio();
    if (this._prevPixelRatio > 1) {
      this.renderer.setPixelRatio(1);
    }

    this.onBeforeStart(this.preset);

    // Ir a la Toma 1 limpia antes de abrir el MediaRecorder
    this.storyboardPlayer.pause();
    await this.storyboardPlayer.goToShot(0, { transition: 'cut', keepPlaying: false });

    const videoStream = this.canvas.captureStream(this.preset.fps);
    const hasAudio = Boolean(audioStream && audioStream.getAudioTracks && audioStream.getAudioTracks().length > 0);
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...(hasAudio ? audioStream.getAudioTracks() : []),
    ]);

    this.codecInfo = pickSupportedVideoMimeType({ withAudio: hasAudio });
    this.recordedChunks = [];

    this.mediaRecorder = new MediaRecorder(combinedStream, {
      ...(this.codecInfo.mimeType ? { mimeType: this.codecInfo.mimeType } : {}),
      videoBitsPerSecond: this.preset.videoBitsPerSecond,
      ...(hasAudio ? { audioBitsPerSecond: this.preset.audioBitsPerSecond } : {}),
    });

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
    };

    const exportPromise = new Promise((resolve) => {
      this._resolveExport = resolve;
    });

    const slug = String(title || 'corto-916')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'corto-916';

    this.mediaRecorder.onstop = () => {
      const elapsedSec = Math.max(0.05, (performance.now() - this._startMs) / 1000);
      const avgFps = this._frameCount / elapsedSec;

      // Restaurar pixelRatio y estado de la UI del Estudio
      this.renderer.setPixelRatio(this._prevPixelRatio);
      this.isExporting = false;
      this._drawOverlay = null;
      this.onAfterStop();
      this._emitState();

      if (this._cancelled) {
        this.recordedChunks = [];
        if (this._resolveExport) this._resolveExport(null);
        this._resolveExport = null;
        return;
      }

      const blob = new Blob(this.recordedChunks, { type: this.codecInfo.mimeType || 'video/webm' });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const filename = `${slug}-${this.preset.width}x${this.preset.height}-${stamp}.${this.codecInfo.ext}`;

      // Descarga automática al equipo / celular
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);

      const metrics = {
        filename,
        resolution: `${this.preset.width}×${this.preset.height}`,
        codec: this.codecInfo.codecLabel,
        frames: this._frameCount,
        avgFps: Number(avgFps.toFixed(1)),
        elapsedSec: Number(elapsedSec.toFixed(1)),
        videoDurationSec: Number(this._expectedDurationSec.toFixed(1)),
        sizeMB: Number((blob.size / (1024 * 1024)).toFixed(2)),
        hasAudio,
      };

      this._onComplete({ blob, filename, metrics });
      if (this._resolveExport) this._resolveExport({ blob, filename, metrics });
      this._resolveExport = null;
    };

    this.isExporting = true;
    this._startMs = performance.now();
    this._emitState();

    this.mediaRecorder.start(250);
    await this.storyboardPlayer.play();

    return exportPromise;
  }

  /**
   * Debe llamarse una vez por frame al final de animate(), justo después de renderizar Three.js.
   */
  captureFrame() {
    if (!this.isExporting || !this.ctx) return;

    const srcCanvas = this.renderer.domElement;
    if (srcCanvas.width > 0 && srcCanvas.height > 0) {
      const { sx, sy, sw, sh } = this._computeSourceCrop(srcCanvas.width, srcCanvas.height, this.preset.aspect);
      const w = this.canvas.width;
      const h = this.canvas.height;

      // 1) Dibujar frame WebGL recortado a 9:16 exacto
      this.ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, w, h);

      // 2) Quemar transición 'dissolve' si está activa en StoryboardPlayer
      const dissImg = this.storyboardPlayer.dissolveImgEl;
      if (dissImg && dissImg.style.display !== 'none' && dissImg.complete && dissImg.naturalWidth > 0) {
        const dissAlpha = parseFloat(dissImg.style.opacity || '0');
        if (dissAlpha > 0.01) {
          const dCrop = this._computeSourceCrop(dissImg.naturalWidth, dissImg.naturalHeight, this.preset.aspect);
          this.ctx.save();
          this.ctx.globalAlpha = Math.min(1, Math.max(0, dissAlpha));
          this.ctx.drawImage(dissImg, dCrop.sx, dCrop.sy, dCrop.sw, dCrop.sh, 0, 0, w, h);
          this.ctx.restore();
        }
      }

      // 3) Quemar transición 'fade_black' si está activa en StoryboardPlayer
      const fadeEl = this.storyboardPlayer.overlayEl;
      if (fadeEl) {
        const fadeAlpha = parseFloat(fadeEl.style.opacity || '0');
        if (fadeAlpha > 0.01) {
          this.ctx.save();
          this.ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, Math.max(0, fadeAlpha)).toFixed(3)})`;
          this.ctx.fillRect(0, 0, w, h);
          this.ctx.restore();
        }
      }

      // 4) Hook opcional para subtítulos quemados en P0.3
      if (this._drawOverlay) {
        this._drawOverlay(this.ctx, w, h, {
          currentIndex: this.storyboardPlayer.currentIndex,
          shotElapsed: this.storyboardPlayer.shotElapsed,
        });
      }

      this._frameCount++;
    }

    // Reportar progreso en vivo cada ~6 frames
    if (this._frameCount % 6 === 0) {
      const shots = this.storyboardPlayer.storyboard?.shots || [];
      let elapsedBefore = 0;
      for (let i = 0; i < this.storyboardPlayer.currentIndex; i++) {
        elapsedBefore += Number(shots[i]?.durationSec) || 5;
      }
      const totalElapsed = elapsedBefore + (this.storyboardPlayer.shotElapsed || 0);
      const pct = Math.min(100, (totalElapsed / Math.max(0.5, this._expectedDurationSec)) * 100);
      const wallSec = Math.max(0.1, (performance.now() - this._startMs) / 1000);
      this._onProgress({
        percent: pct,
        currentShot: this.storyboardPlayer.currentIndex + 1,
        totalShots: shots.length,
        liveFps: Number((this._frameCount / wallSec).toFixed(1)),
        elapsedSec: Number(wallSec.toFixed(1)),
      });
    }

    // Finalizar automáticamente cuando StoryboardPlayer termina la última toma
    const shots = this.storyboardPlayer.storyboard?.shots || [];
    const atLastShot = shots.length > 0 && this.storyboardPlayer.currentIndex >= shots.length - 1;
    if (atLastShot && !this.storyboardPlayer.isPlaying && !this.storyboardPlayer.isSwitching) {
      this._finishRecording();
    }
  }

  _finishRecording() {
    if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') return;
    this.mediaRecorder.stop();
  }

  cancel() {
    if (!this.isExporting) return;
    this._cancelled = true;
    this.storyboardPlayer.pause();
    this._finishRecording();
  }
}
