import * as THREE from 'three';

/**
 * Director de cámaras cinematográficas y grabador de video WebM / PNG para Estudio 3D:
 * - Keyframes de cámara (posición, target, FOV) con interpolación suave Catmull-Rom / ease.
 * - Movimientos automáticos de 1 clic (órbita lenta, travelling lateral, aéreo).
 * - Grabación real en vivo desde el canvas WebGL (MediaRecorder WebM VP9/VP8) + foto PNG.
 */
export class CameraDirector {
  constructor(camera, controls, renderer) {
    this.camera = camera;
    this.controls = controls;
    this.renderer = renderer;

    this.keyframes = [];
    this.isPlaying = false;
    this.isPaused = false;
    this.playTime = 0;
    this.segmentDuration = 4.0; // segundos entre cada keyframe
    this.autoMotion = 'none'; // 'none' | 'orbit' | 'dolly' | 'push' | 'crane' | 'pan' | 'aerial'
    this.motionDir = 1; // 1 = derecha / acercar / subir, -1 = izquierda / alejar / bajar
    this.motionSpeed = 1.0; // 0.2x .. 3.0x
    this.handheldAmount = 0.0; // 0 .. 1
    this.autoAngle = 0;
    this.motionOrigin = null; // { pos, target, fov, autoAngle }
    this._handheldTime = 0;
    this._lastBreathX = 0;
    this._lastBreathY = 0;

    this.isRecording = false;
    this.recordStartMs = 0;
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.stopRecOnPlaybackEnd = false;

    this._posCurve = null;
    this._tgtCurve = null;
    this._onStateChange = () => {};
  }

  onStateChange(cb) {
    this._onStateChange = cb;
  }

  _emit() {
    this._onStateChange({
      keyframes: this.keyframes,
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      isRecording: this.isRecording,
      autoMotion: this.autoMotion,
      motionDir: this.motionDir,
      motionSpeed: this.motionSpeed,
      handheldAmount: this.handheldAmount,
    });
  }

  saveMotionOrigin() {
    this.motionOrigin = {
      pos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      fov: this.camera.fov,
      autoAngle: Math.atan2(
        this.camera.position.x - this.controls.target.x,
        this.camera.position.z - this.controls.target.z
      ),
    };
  }

  addKeyframe(label = '') {
    const idx = this.keyframes.length + 1;
    this.keyframes.push({
      id: Date.now() + Math.random(),
      label: label || `Toma ${idx}`,
      pos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      fov: this.camera.fov,
    });
    this._rebuildCurves();
    this._emit();
  }

  removeKeyframe(index) {
    if (index < 0 || index >= this.keyframes.length) return;
    this.keyframes.splice(index, 1);
    if (this.keyframes.length < 2) this.stopPlayback();
    this._rebuildCurves();
    this._emit();
  }

  clearKeyframes() {
    this.stopPlayback();
    this.keyframes = [];
    this._posCurve = null;
    this._tgtCurve = null;
    this._emit();
  }

  jumpToKeyframe(index) {
    const kf = this.keyframes[index];
    if (!kf) return;
    this.stopPlayback();
    this.autoMotion = 'none';
    this.isPaused = false;
    this.camera.position.copy(kf.pos);
    this.controls.target.copy(kf.target);
    this.camera.fov = kf.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this._emit();
  }

  setSegmentDuration(sec) {
    this.segmentDuration = Math.max(1.0, Math.min(15.0, Number(sec) || 4.0));
  }

  setAutoMotion(mode) {
    const prev = this.autoMotion;
    this.autoMotion = mode;
    this.isPaused = false;
    if (mode !== 'none') {
      this.isPlaying = false;
      this.autoAngle = Math.atan2(
        this.camera.position.x - this.controls.target.x,
        this.camera.position.z - this.controls.target.z
      );
      if (prev === 'none' || !this.motionOrigin) {
        this.saveMotionOrigin();
      }
    }
    this._emit();
  }

  setMotionDirection(dir) {
    this.motionDir = Number(dir) < 0 ? -1 : 1;
    this._emit();
  }

  setMotionSpeed(speed) {
    this.motionSpeed = Math.max(0.2, Math.min(3.0, Number(speed) || 1.0));
    this._emit();
  }

  setHandheldAmount(amount) {
    this.handheldAmount = Math.max(0, Math.min(1, Number(amount) || 0));
    if (this.handheldAmount === 0) {
      this._lastBreathX = 0;
      this._lastBreathY = 0;
    }
    this._emit();
  }

  togglePause() {
    if (this.isPlaying || this.autoMotion !== 'none') {
      this.isPaused = !this.isPaused;
      this._emit();
      return this.isPaused;
    }
    if (this.keyframes.length >= 2) {
      this.startPlayback();
      return false;
    }
    return false;
  }

  rewindToStart() {
    if (this.keyframes.length >= 2 && (this.isPlaying || this.autoMotion === 'none')) {
      this.playTime = 0;
      this._applyKeyframeAtTime(0);
      this._emit();
      return true;
    }
    if (this.motionOrigin) {
      this.camera.position.copy(this.motionOrigin.pos);
      this.controls.target.copy(this.motionOrigin.target);
      this.camera.fov = this.motionOrigin.fov;
      this.camera.updateProjectionMatrix();
      this.autoAngle = this.motionOrigin.autoAngle;
      this.controls.update();
      this._emit();
      return true;
    }
    return false;
  }

  stopAndReset() {
    const hadMotion = this.isPlaying || this.autoMotion !== 'none';
    this.isPaused = false;
    if (this.isPlaying) {
      this.stopPlayback();
    }
    this.autoMotion = 'none';
    if (this.keyframes.length >= 2 && !this.motionOrigin) {
      this._applyKeyframeAtTime(0);
    } else if (this.motionOrigin) {
      this.camera.position.copy(this.motionOrigin.pos);
      this.controls.target.copy(this.motionOrigin.target);
      this.camera.fov = this.motionOrigin.fov;
      this.camera.updateProjectionMatrix();
      this.autoAngle = this.motionOrigin.autoAngle;
      this.controls.update();
    }
    this._emit();
    return hadMotion;
  }

  stepMotion(seconds = 2.0) {
    if (this.keyframes.length >= 2 && (this.isPlaying || this.autoMotion === 'none')) {
      this._rebuildCurves();
      const total = this.getTotalDuration();
      this.playTime = THREE.MathUtils.clamp(this.playTime + seconds, 0, total);
      this._applyKeyframeAtTime(this.playTime);
      this._emit();
      return true;
    }
    if (this.autoMotion !== 'none') {
      this._applyAutoMotionStep(seconds);
      this.controls.update();
      return true;
    }
    // En cámara fija, adelantar/retroceder desplaza suavemente en travelling lateral
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0);
    if (forward.lengthSq() > 0.0001) {
      forward.normalize();
      const right = new THREE.Vector3(-forward.z, 0, forward.x);
      const step = seconds * 2.2 * this.motionSpeed * this.motionDir;
      this.camera.position.addScaledVector(right, step);
      this.controls.target.addScaledVector(right, step);
      this.controls.update();
    }
    return true;
  }

  _rebuildCurves() {
    if (this.keyframes.length < 2) {
      this._posCurve = null;
      this._tgtCurve = null;
      return;
    }
    this._posCurve = new THREE.CatmullRomCurve3(
      this.keyframes.map((k) => k.pos.clone()),
      false,
      'centripetal',
      0.5
    );
    this._tgtCurve = new THREE.CatmullRomCurve3(
      this.keyframes.map((k) => k.target.clone()),
      false,
      'centripetal',
      0.5
    );
  }

  getTotalDuration() {
    if (this.keyframes.length < 2) return 0;
    return (this.keyframes.length - 1) * this.segmentDuration;
  }

  startPlayback({ recordTake = false } = {}) {
    if (this.keyframes.length < 2) return false;
    this.autoMotion = 'none';
    this.isPaused = false;
    this._rebuildCurves();
    this.isPlaying = true;
    this.playTime = 0;
    this.stopRecOnPlaybackEnd = recordTake;
    if (recordTake && !this.isRecording) {
      this.startRecording();
    }
    this._emit();
    return true;
  }

  stopPlayback() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.isPaused = false;
    this.playTime = 0;
    if (this.stopRecOnPlaybackEnd && this.isRecording) {
      this.stopRecOnPlaybackEnd = false;
      this.stopRecording();
    }
    this._emit();
  }

  _applyKeyframeAtTime(timeSec) {
    if (!this._posCurve || !this._tgtCurve) return 0;
    const total = this.getTotalDuration();
    const rawT = THREE.MathUtils.clamp(timeSec / Math.max(0.001, total), 0, 1);
    const smoothT = rawT * rawT * (3 - 2 * rawT);

    const pos = this._posCurve.getPoint(smoothT);
    const tgt = this._tgtCurve.getPoint(smoothT);
    this.camera.position.copy(pos);
    this.controls.target.copy(tgt);

    const fIdx = smoothT * (this.keyframes.length - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(this.keyframes.length - 1, i0 + 1);
    const frac = fIdx - i0;
    const fov = THREE.MathUtils.lerp(this.keyframes[i0].fov, this.keyframes[i1].fov, frac);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
    return rawT;
  }

  _applyAutoMotionStep(dt) {
    const tgt = this.controls.target;
    const dx = this.camera.position.x - tgt.x;
    const dz = this.camera.position.z - tgt.z;
    const radius = Math.max(4.0, Math.hypot(dx, dz));
    const dir = this.motionDir;
    const spd = this.motionSpeed;

    if (this.autoMotion === 'orbit') {
      this.autoAngle += dt * 0.22 * spd * dir;
      this.camera.position.x = tgt.x + Math.sin(this.autoAngle) * radius;
      this.camera.position.z = tgt.z + Math.cos(this.autoAngle) * radius;
    } else if (this.autoMotion === 'dolly') {
      const forward = new THREE.Vector3().subVectors(tgt, this.camera.position).setY(0);
      if (forward.lengthSq() > 0.0001) {
        forward.normalize();
        const right = new THREE.Vector3(-forward.z, 0, forward.x);
        const step = dt * 2.6 * spd * dir;
        this.camera.position.addScaledVector(right, step);
        this.controls.target.addScaledVector(right, step);
      }
    } else if (this.autoMotion === 'push') {
      const toTarget = new THREE.Vector3().subVectors(tgt, this.camera.position);
      const dist = toTarget.length();
      if (dist > 0.001) {
        toTarget.divideScalar(dist);
        const step = dt * 2.8 * spd * dir;
        if (step > 0 && dist - step < 2.8) {
          this.camera.position.addScaledVector(toTarget, step);
          this.controls.target.addScaledVector(toTarget, step);
        } else {
          this.camera.position.addScaledVector(toTarget, step);
        }
      }
    } else if (this.autoMotion === 'crane') {
      const stepY = dt * 1.9 * spd * dir;
      const nextY = this.camera.position.y + stepY;
      if (nextY > 1.2 || stepY > 0) {
        this.camera.position.y = nextY;
        this.controls.target.y += stepY * 0.65;
      }
    } else if (this.autoMotion === 'pan') {
      const offset = new THREE.Vector3().subVectors(tgt, this.camera.position);
      const angle = -dt * 0.24 * spd * dir;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const nx = offset.x * cosA + offset.z * sinA;
      const nz = -offset.x * sinA + offset.z * cosA;
      tgt.set(this.camera.position.x + nx, tgt.y, this.camera.position.z + nz);
    } else if (this.autoMotion === 'aerial') {
      this.autoAngle += dt * 0.14 * spd * dir;
      const aerialR = Math.max(18.0, radius);
      this.camera.position.x = tgt.x + Math.sin(this.autoAngle) * aerialR;
      this.camera.position.z = tgt.z + Math.cos(this.autoAngle) * aerialR;
      if (dt > 0) {
        this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, tgt.y + 18.0, Math.min(1, dt * 1.4));
      }
    }
  }

  update(dt) {
    if (this.isPlaying && this._posCurve && this._tgtCurve) {
      if (this.isPaused) return;
      this.playTime += dt;
      const rawT = this._applyKeyframeAtTime(this.playTime);
      if (rawT >= 1) {
        this.stopPlayback();
      }
      return;
    }

    if (this.autoMotion !== 'none' && !this.isPaused) {
      this._applyAutoMotionStep(dt);
      this.controls.update();
    }

    // Respiración orgánica opcional (cámara en mano sin deriva acumulada)
    if (this.handheldAmount > 0.001) {
      this._handheldTime += dt;
      const amp = this.handheldAmount * 0.16;
      const bx = (Math.sin(this._handheldTime * 1.35) * 0.65 + Math.sin(this._handheldTime * 2.9) * 0.35) * amp;
      const by = (Math.cos(this._handheldTime * 1.05) * 0.70 + Math.sin(this._handheldTime * 2.3) * 0.30) * amp * 0.85;
      const dBx = bx - this._lastBreathX;
      const dBy = by - this._lastBreathY;
      this._lastBreathX = bx;
      this._lastBreathY = by;

      const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0);
      if (forward.lengthSq() > 0.0001) {
        forward.normalize();
        const right = new THREE.Vector3(-forward.z, 0, forward.x);
        this.camera.position.addScaledVector(right, dBx);
        this.camera.position.y += dBy;
        this.controls.target.addScaledVector(right, dBx * 0.45);
        this.controls.target.y += dBy * 0.45;
      }
    }
  }

  startRecording(fps = 30) {
    if (this.isRecording) return false;
    const canvas = this.renderer.domElement;
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
      alert('Tu navegador no soporta grabación directa de video (MediaRecorder).');
      return false;
    }

    const stream = canvas.captureStream(fps);
    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    this.recordedChunks = [];
    this.mediaRecorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 6_500_000,
    });

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
    };

    this.mediaRecorder.onstop = () => {
      const blob = new Blob(this.recordedChunks, { type: mimeType || 'video/webm' });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const filename = `ghibli-studio-${stamp}.webm`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      this.isRecording = false;
      this._emit();
      if (this._onRecordingComplete) {
        this._onRecordingComplete(blob, filename);
      }
    };

    this.mediaRecorder.start(200);
    this.isRecording = true;
    this.recordStartMs = performance.now();
    this._emit();
    return true;
  }

  onRecordingComplete(cb) {
    this._onRecordingComplete = cb;
  }

  stopRecording() {
    if (!this.isRecording || !this.mediaRecorder) return;
    this.stopRecOnPlaybackEnd = false;
    if (this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }

  getRecordingElapsedText() {
    if (!this.isRecording) return '00:00';
    const sec = Math.floor((performance.now() - this.recordStartMs) / 1000);
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  captureSnapshotPNG() {
    const canvas = this.renderer.domElement;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `ghibli-frame-${stamp}.png`;
    a.href = url;
    a.download = filename;
    a.click();
    return filename;
  }

  captureSnapshotBlob() {
    const canvas = this.renderer.domElement;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `ghibli-frame-${stamp}.png`;
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve({ blob, filename }), 'image/png');
    });
  }
}
