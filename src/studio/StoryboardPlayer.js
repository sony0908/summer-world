/**
 * Reproductor Secuencial de Storyboard Multi-Toma con Reloj Maestro Único:
 * - Recorre automáticamente todas las tomas de un proyecto 9:16.
 * - Ejecuta transiciones reales entre tomas: 'cut', 'fade_black' y 'dissolve' (crossfade).
 * - Sincroniza duración, subtítulos en pantalla y barra horizontal de Timeline.
 */

export class StoryboardPlayer {
  constructor({ onLoadShot, getCanvas, overlayEl, dissolveImgEl }) {
    this.onLoadShot = onLoadShot;
    this.getCanvas = getCanvas;
    this.overlayEl = overlayEl;
    this.dissolveImgEl = dissolveImgEl;

    this.storyboard = null;
    this.currentIndex = 0;
    this.isPlaying = false;
    this.isSwitching = false;
    this.shotElapsed = 0;
    this.fadePhase = 0; // 0 = limpio, >0 = opacidad de fade_black
    this._dissolveTimer = 0;
    this._onStateChange = () => {};
  }

  onStateChange(cb) {
    this._onStateChange = cb;
  }

  _emit() {
    const shots = this.storyboard?.shots || [];
    const cur = shots[this.currentIndex] || null;
    const totalDuration = shots.reduce((acc, s) => acc + (Number(s.durationSec) || 5), 0);
    let elapsedBefore = 0;
    for (let i = 0; i < this.currentIndex; i++) {
      elapsedBefore += Number(shots[i].durationSec) || 5;
    }
    this._onStateChange({
      storyboard: this.storyboard,
      shots,
      currentIndex: this.currentIndex,
      currentShot: cur,
      isPlaying: this.isPlaying,
      shotElapsed: this.shotElapsed,
      shotDuration: Number(cur?.durationSec) || 5,
      totalElapsed: elapsedBefore + this.shotElapsed,
      totalDuration,
    });
  }

  hasShots() {
    return Boolean(this.storyboard && Array.isArray(this.storyboard.shots) && this.storyboard.shots.length > 0);
  }

  async setStoryboard(storyboard, { autoStartShot = 0 } = {}) {
    this.isPlaying = false;
    this.storyboard = storyboard;
    this.currentIndex = 0;
    this.shotElapsed = 0;
    this._clearTransitions();
    if (this.hasShots()) {
      await this.goToShot(autoStartShot, { transition: 'cut' });
    } else {
      this._emit();
    }
  }

  _clearTransitions() {
    this.fadePhase = 0;
    this._dissolveTimer = 0;
    if (this.overlayEl) this.overlayEl.style.opacity = '0';
    if (this.dissolveImgEl) {
      this.dissolveImgEl.style.opacity = '0';
      this.dissolveImgEl.style.display = 'none';
    }
  }

  async goToShot(index, { transition = 'cut', keepPlaying = false } = {}) {
    if (!this.hasShots() || this.isSwitching) return;
    const shots = this.storyboard.shots;
    const clamped = Math.max(0, Math.min(shots.length - 1, index));
    const shot = shots[clamped];
    if (!shot) return;

    this.isSwitching = true;
    try {
      if (transition === 'dissolve' && this.dissolveImgEl && this.getCanvas) {
        try {
          const canvas = this.getCanvas();
          if (canvas) {
            this.dissolveImgEl.src = canvas.toDataURL('image/jpeg', 0.72);
            this.dissolveImgEl.style.display = 'block';
            this.dissolveImgEl.style.opacity = '1';
            this._dissolveTimer = 0.55;
          }
        } catch { /* ignore */ }
      } else if (transition === 'fade_black' && this.overlayEl) {
        this.overlayEl.style.opacity = '1';
        this.fadePhase = 1.0;
      }

      this.currentIndex = clamped;
      this.shotElapsed = 0;
      if (!keepPlaying) this.isPlaying = false;
      await this.onLoadShot(shot, clamped);
      this._emit();
    } finally {
      this.isSwitching = false;
    }
  }

  async play() {
    if (!this.hasShots()) return false;
    const shots = this.storyboard.shots;
    // Si estaba al final de la última toma, volver a la Toma 1
    const curDur = Number(shots[this.currentIndex]?.durationSec) || 5;
    if (this.currentIndex >= shots.length - 1 && this.shotElapsed >= curDur - 0.15) {
      await this.goToShot(0, { transition: 'fade_black', keepPlaying: true });
    }
    this.isPlaying = true;
    this._emit();
    return true;
  }

  pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this._emit();
  }

  async togglePlay() {
    if (this.isPlaying) {
      this.pause();
      return false;
    }
    return this.play();
  }

  async stop() {
    this.isPlaying = false;
    this._clearTransitions();
    if (this.hasShots()) {
      await this.goToShot(0, { transition: 'cut', keepPlaying: false });
    } else {
      this._emit();
    }
  }

  async nextShot() {
    if (!this.hasShots()) return;
    const next = Math.min(this.storyboard.shots.length - 1, this.currentIndex + 1);
    const tr = this.storyboard.shots[next]?.transition || 'cut';
    await this.goToShot(next, { transition: tr, keepPlaying: this.isPlaying });
  }

  async prevShot() {
    if (!this.hasShots()) return;
    const prev = Math.max(0, this.currentIndex - 1);
    await this.goToShot(prev, { transition: 'cut', keepPlaying: this.isPlaying });
  }

  update(dt) {
    // Desvanecer transición dissolve activa
    if (this._dissolveTimer > 0 && this.dissolveImgEl) {
      this._dissolveTimer = Math.max(0, this._dissolveTimer - dt);
      const alpha = this._dissolveTimer / 0.55;
      this.dissolveImgEl.style.opacity = alpha.toFixed(3);
      if (this._dissolveTimer <= 0) {
        this.dissolveImgEl.style.display = 'none';
      }
    }

    // Abrir desde negro en fade_black entrante
    if (this.fadePhase > 0 && this.overlayEl) {
      this.fadePhase = Math.max(0, this.fadePhase - dt * 2.6);
      this.overlayEl.style.opacity = this.fadePhase.toFixed(3);
    }

    if (!this.isPlaying || !this.hasShots() || this.isSwitching) return;

    const shots = this.storyboard.shots;
    const cur = shots[this.currentIndex];
    const dur = Math.max(1.5, Number(cur?.durationSec) || 5.0);
    this.shotElapsed += dt;

    // Fade a negro de salida si la siguiente toma usa fade_black
    const nextShot = shots[this.currentIndex + 1];
    if (nextShot && nextShot.transition === 'fade_black' && this.overlayEl) {
      const rem = dur - this.shotElapsed;
      if (rem < 0.38 && rem > 0) {
        const outAlpha = 1.0 - rem / 0.38;
        this.overlayEl.style.opacity = Math.max(this.fadePhase, outAlpha).toFixed(3);
      }
    }

    if (this.shotElapsed >= dur) {
      if (this.currentIndex < shots.length - 1) {
        const nextIdx = this.currentIndex + 1;
        const tr = shots[nextIdx]?.transition || 'cut';
        this.goToShot(nextIdx, { transition: tr, keepPlaying: true });
      } else {
        this.isPlaying = false;
        this.shotElapsed = dur;
        this._clearTransitions();
        this._emit();
      }
      return;
    }

    this._emit();
  }
}
