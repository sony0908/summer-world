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
    this.playTime = 0;
    this.segmentDuration = 4.0; // segundos entre cada keyframe
    this.autoMotion = 'none'; // 'none' | 'orbit' | 'dolly' | 'aerial'
    this.autoAngle = 0;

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
      isRecording: this.isRecording,
      autoMotion: this.autoMotion,
    });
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
    this.autoMotion = mode;
    if (mode !== 'none') {
      this.isPlaying = false;
      this.autoAngle = Math.atan2(
        this.camera.position.x - this.controls.target.x,
        this.camera.position.z - this.controls.target.z
      );
    }
    this._emit();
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
    this.playTime = 0;
    if (this.stopRecOnPlaybackEnd && this.isRecording) {
      this.stopRecOnPlaybackEnd = false;
      this.stopRecording();
    }
    this._emit();
  }

  update(dt) {
    if (this.isPlaying && this._posCurve && this._tgtCurve) {
      const total = this.getTotalDuration();
      this.playTime += dt;
      const rawT = Math.min(1, this.playTime / Math.max(0.001, total));
      // Suavizado cinematográfico (ease-in-out suave al inicio y al final)
      const smoothT = rawT * rawT * (3 - 2 * rawT);

      const pos = this._posCurve.getPoint(smoothT);
      const tgt = this._tgtCurve.getPoint(smoothT);
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);

      // Interpolar FOV entre keyframes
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

      if (rawT >= 1) {
        this.stopPlayback();
      }
      return;
    }

    if (this.autoMotion !== 'none') {
      const tgt = this.controls.target;
      const dx = this.camera.position.x - tgt.x;
      const dz = this.camera.position.z - tgt.z;
      const radius = Math.max(4.0, Math.hypot(dx, dz));

      if (this.autoMotion === 'orbit') {
        this.autoAngle += dt * 0.22;
        this.camera.position.x = tgt.x + Math.sin(this.autoAngle) * radius;
        this.camera.position.z = tgt.z + Math.cos(this.autoAngle) * radius;
      } else if (this.autoMotion === 'dolly') {
        // Travelling lateral suave en arco
        const forward = new THREE.Vector3().subVectors(tgt, this.camera.position).setY(0).normalize();
        const right = new THREE.Vector3(-forward.z, 0, forward.x);
        this.camera.position.addScaledVector(right, dt * 2.4);
        this.controls.target.addScaledVector(right, dt * 2.4);
      } else if (this.autoMotion === 'aerial') {
        this.autoAngle += dt * 0.14;
        const aerialR = Math.max(18.0, radius);
        this.camera.position.x = tgt.x + Math.sin(this.autoAngle) * aerialR;
        this.camera.position.z = tgt.z + Math.cos(this.autoAngle) * aerialR;
        this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, tgt.y + 18.0, Math.min(1, dt * 1.4));
      }
      this.controls.update();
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = url;
      a.download = `ghibli-studio-${stamp}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      this.isRecording = false;
      this._emit();
    };

    this.mediaRecorder.start(200);
    this.isRecording = true;
    this.recordStartMs = performance.now();
    this._emit();
    return true;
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
    a.href = url;
    a.download = `ghibli-frame-${stamp}.png`;
    a.click();
  }
}
