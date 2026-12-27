import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  getExportPreset,
  pickNativeMp4MimeType,
  pickWebCodecsH264Config,
  pickSupportedWebmMimeType,
} from './ExportPreset916.js';

/**
 * Exportador secuencial 9:16 publicable (MP4 H.264 prioritario, WebM fallback):
 * 1) Intenta MediaRecorder MP4 nativo ('video/mp4;codecs=avc1').
 * 2) Si no existe en el navegador, usa WebCodecs VideoEncoder + mp4-muxer (fastStart).
 * 3) Fallback final a MediaRecorder WebM (solo preview).
 * Soporta desplazamiento horizontal por toma (focalX -1..1), transiciones quemadas
 * (fade_black y dissolve) y métricas reales (avg/min FPS, MB, Mbps, códec).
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

    // Estado interno del backend elegido ('native-mp4' | 'webcodecs-mp4' | 'webm')
    this._mode = 'webm';
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this._muxer = null;
    this._muxTarget = null;
    this._videoEncoder = null;
    this._lastTimestampUs = -1;
    this._finishing = false;

    this.codecInfo = { mimeType: 'video/mp4', codecLabel: 'MP4 H.264', ext: 'mp4' };

    this._startMs = 0;
    this._frameCount = 0;
    this._windowStartMs = 0;
    this._windowFrames = 0;
    this._minFps = Infinity;
    this._expectedDurationSec = 0;
    this._cancelled = false;
    this._prevPixelRatio = 1;
    this._drawOverlay = null;
    this._exportSlug = 'corto-916';
    this._hasAudio = false;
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
      codec: this.codecInfo.codecLabel,
    });
  }

  /**
   * Calcula el rectángulo de recorte 9:16 sobre el canvas WebGL respetando focalX (-1..1).
   * -1 = extremo izquierdo, 0 = centro, +1 = extremo derecho.
   */
  _computeSourceCrop(srcW, srcH, targetAspect = 9 / 16, focalX = 0) {
    const clampedFocal = Math.max(-1, Math.min(1, Number(focalX) || 0));
    const srcAspect = srcW / Math.max(1, srcH);
    if (srcAspect > targetAspect) {
      const cropH = srcH;
      const cropW = Math.round(cropH * targetAspect);
      const maxShift = Math.max(0, (srcW - cropW) * 0.5);
      const sx = Math.round(maxShift + clampedFocal * maxShift);
      return { sx: Math.max(0, Math.min(srcW - cropW, sx)), sy: 0, sw: cropW, sh: cropH };
    }
    const cropW = srcW;
    const cropH = Math.round(cropW / targetAspect);
    return { sx: 0, sy: Math.round((srcH - cropH) * 0.5), sw: cropW, sh: cropH };
  }

  /**
   * Lee el focalX actual de la toma activa en StoryboardPlayer (compatible con storyboards antiguos).
   */
  _getActiveFocalX() {
    const shots = this.storyboardPlayer?.storyboard?.shots;
    const shot = shots?.[this.storyboardPlayer.currentIndex];
    if (!shot) return 0;
    const fx = shot.camera?.focalX ?? shot.focalX ?? 0;
    return Math.max(-1, Math.min(1, Number(fx) || 0));
  }

  /**
   * Inicia la exportación secuencial 9:16 en MP4 H.264 (o fallback WebM).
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

    const shots = this.storyboardPlayer.storyboard?.shots || [];
    this._expectedDurationSec = shots.reduce((acc, s) => acc + Math.max(1.5, Number(s.durationSec) || 5), 0);
    this.preset = getExportPreset(presetId);
    this.canvas.width = this.preset.width;
    this.canvas.height = this.preset.height;
    this._drawOverlay = drawOverlay;
    this._cancelled = false;
    this._finishing = false;
    this._frameCount = 0;
    this._windowFrames = 0;
    this._minFps = Infinity;
    this._lastTimestampUs = -1;
    this._hasAudio = Boolean(audioStream && audioStream.getAudioTracks && audioStream.getAudioTracks().length > 0);
    this._exportSlug = String(title || 'corto-916')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'corto-916';

    // Elegir la mejor ruta de exportación MP4 -> WebCodecs MP4 -> WebM
    const nativeMp4 = pickNativeMp4MimeType({ withAudio: this._hasAudio });
    let webCodecsCfg = null;
    if (nativeMp4) {
      this._mode = 'native-mp4';
      this.codecInfo = nativeMp4;
    } else {
      webCodecsCfg = await pickWebCodecsH264Config(this.preset);
      if (webCodecsCfg) {
        this._mode = 'webcodecs-mp4';
        this.codecInfo = webCodecsCfg;
      } else {
        this._mode = 'webm';
        this.codecInfo = pickSupportedWebmMimeType({ withAudio: this._hasAudio });
      }
    }

    // Bajar pixelRatio a 1 durante exportación para proteger FPS en PC iGPU y Android
    this._prevPixelRatio = this.renderer.getPixelRatio();
    if (this._prevPixelRatio > 1) {
      this.renderer.setPixelRatio(1);
    }

    this.onBeforeStart(this.preset);

    // Ir a Toma 1 limpia antes de iniciar el codificador
    this.storyboardPlayer.pause();
    await this.storyboardPlayer.goToShot(0, { transition: 'cut', keepPlaying: false });

    const exportPromise = new Promise((resolve) => {
      this._resolveExport = resolve;
    });

    if (this._mode === 'webcodecs-mp4' && webCodecsCfg) {
      this._muxTarget = new ArrayBufferTarget();
      this._muxer = new Muxer({
        target: this._muxTarget,
        video: {
          codec: 'avc',
          width: this.preset.width,
          height: this.preset.height,
        },
        // Hook preparado para pista AAC en P0.2 sin reescribir el muxer
        ...(this._hasAudio
          ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } }
          : {}),
        fastStart: 'in-memory',
      });

      this._videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (this._muxer) this._muxer.addVideoChunk(chunk, meta);
        },
        error: (err) => {
          console.error('VideoEncoder error:', err);
          this.cancel();
        },
      });
      this._videoEncoder.configure(webCodecsCfg.config);
    } else {
      if (!this.canvas.captureStream || typeof MediaRecorder === 'undefined') {
        this.renderer.setPixelRatio(this._prevPixelRatio);
        this.onAfterStop();
        throw new Error('Tu navegador no soporta MediaRecorder ni WebCodecs.');
      }
      const videoStream = this.canvas.captureStream(this.preset.fps);
      const combinedStream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...(this._hasAudio ? audioStream.getAudioTracks() : []),
      ]);
      this.recordedChunks = [];
      this.mediaRecorder = new MediaRecorder(combinedStream, {
        ...(this.codecInfo.mimeType ? { mimeType: this.codecInfo.mimeType } : {}),
        videoBitsPerSecond: this.preset.videoBitsPerSecond,
        ...(this._hasAudio ? { audioBitsPerSecond: this.preset.audioBitsPerSecond } : {}),
      });
      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
      };
      this.mediaRecorder.onstop = () => {
        const blob = this._cancelled
          ? null
          : new Blob(this.recordedChunks, { type: this.codecInfo.mimeType || 'video/webm' });
        this._finalizeExport(blob);
      };
      this.mediaRecorder.start(250);
    }

    this.isExporting = true;
    this._startMs = performance.now();
    this._windowStartMs = this._startMs;
    this._emitState();

    await this.storyboardPlayer.play();
    return exportPromise;
  }

  /**
   * Componer y codificar el frame actual. Llamar justo después de paperPost.render().
   */
  captureFrame() {
    if (!this.isExporting || this._finishing || !this.ctx) return;

    const srcCanvas = this.renderer.domElement;
    if (srcCanvas.width > 0 && srcCanvas.height > 0) {
      const focalX = this._getActiveFocalX();
      const { sx, sy, sw, sh } = this._computeSourceCrop(srcCanvas.width, srcCanvas.height, this.preset.aspect, focalX);
      const w = this.canvas.width;
      const h = this.canvas.height;

      // 1) Dibujar frame WebGL recortado a 9:16 exacto respetando focalX
      this.ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, w, h);

      // 2) Quemar transición 'dissolve' si está activa en StoryboardPlayer
      const dissImg = this.storyboardPlayer.dissolveImgEl;
      if (dissImg && dissImg.style.display !== 'none' && dissImg.complete && dissImg.naturalWidth > 0) {
        const dissAlpha = parseFloat(dissImg.style.opacity || '0');
        if (dissAlpha > 0.01) {
          const dCrop = this._computeSourceCrop(dissImg.naturalWidth, dissImg.naturalHeight, this.preset.aspect, focalX);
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

      // 5) Si estamos en WebCodecs MP4, enviar VideoFrame al codificador H.264
      if (this._mode === 'webcodecs-mp4' && this._videoEncoder && this._videoEncoder.state === 'configured') {
        const nowUs = Math.round((performance.now() - this._startMs) * 1000);
        const timestamp = Math.max(this._lastTimestampUs + 1000, nowUs);
        this._lastTimestampUs = timestamp;
        const frame = new VideoFrame(this.canvas, { timestamp });
        const keyFrame = this._frameCount % (this.preset.fps * 2) === 0;
        // Evitar saturar la cola en PC iGPU / Android
        if (this._videoEncoder.encodeQueueSize < 8) {
          this._videoEncoder.encode(frame, { keyFrame });
        }
        frame.close();
      }

      this._frameCount++;
      this._windowFrames++;

      // Calcular minFps en ventanas de 1 segundo
      const nowMs = performance.now();
      const winSec = (nowMs - this._windowStartMs) / 1000;
      if (winSec >= 1.0) {
        const winFps = this._windowFrames / winSec;
        if (winFps < this._minFps) this._minFps = winFps;
        this._windowStartMs = nowMs;
        this._windowFrames = 0;
      }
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
        codec: this.codecInfo.codecLabel,
      });
    }

    // Finalizar automáticamente cuando StoryboardPlayer termina la última toma
    const shots = this.storyboardPlayer.storyboard?.shots || [];
    const atLastShot = shots.length > 0 && this.storyboardPlayer.currentIndex >= shots.length - 1;
    if (atLastShot && !this.storyboardPlayer.isPlaying && !this.storyboardPlayer.isSwitching) {
      this._finishRecording();
    }
  }

  async _finishRecording() {
    if (this._finishing) return;
    this._finishing = true;

    if (this._mode === 'webcodecs-mp4') {
      try {
        if (this._videoEncoder && this._videoEncoder.state === 'configured') {
          await this._videoEncoder.flush();
          this._videoEncoder.close();
        }
        let blob = null;
        if (!this._cancelled && this._muxer && this._muxTarget) {
          this._muxer.finalize();
          blob = new Blob([this._muxTarget.buffer], { type: 'video/mp4' });
        }
        this._videoEncoder = null;
        this._muxer = null;
        this._muxTarget = null;
        this._finalizeExport(blob);
      } catch (err) {
        console.error('Error finalizando MP4 WebCodecs:', err);
        this._finalizeExport(null);
      }
      return;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this._finalizeExport(null);
    }
  }

  _finalizeExport(blob) {
    const elapsedSec = Math.max(0.05, (performance.now() - this._startMs) / 1000);
    const avgFps = this._frameCount / elapsedSec;
    const minFps = Number.isFinite(this._minFps) ? this._minFps : avgFps;

    this.renderer.setPixelRatio(this._prevPixelRatio);
    this.isExporting = false;
    this._finishing = false;
    this._drawOverlay = null;
    this.onAfterStop();
    this._emitState();

    if (this._cancelled || !blob) {
      this.recordedChunks = [];
      if (this._resolveExport) this._resolveExport(null);
      this._resolveExport = null;
      return;
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `${this._exportSlug}-${this.preset.width}x${this.preset.height}-${stamp}.${this.codecInfo.ext}`;

    // Descarga automática
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 6000);

    const realMbps = (blob.size * 8) / (elapsedSec * 1_000_000);
    const metrics = {
      filename,
      resolution: `${this.preset.width}×${this.preset.height}`,
      codec: this.codecInfo.codecLabel,
      ext: this.codecInfo.ext,
      frames: this._frameCount,
      avgFps: Number(avgFps.toFixed(1)),
      minFps: Number(minFps.toFixed(1)),
      elapsedSec: Number(elapsedSec.toFixed(1)),
      videoDurationSec: Number(this._expectedDurationSec.toFixed(1)),
      sizeMB: Number((blob.size / (1024 * 1024)).toFixed(2)),
      realMbps: Number(realMbps.toFixed(2)),
      hasAudio: this._hasAudio,
    };

    this._onComplete({ blob, filename, metrics });
    if (this._resolveExport) this._resolveExport({ blob, filename, metrics });
    this._resolveExport = null;
  }

  cancel() {
    if (!this.isExporting) return;
    this._cancelled = true;
    this.storyboardPlayer.pause();
    this._finishRecording();
  }
}
