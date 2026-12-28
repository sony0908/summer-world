/**
 * Gestor de Modo Liviano (pensado para Microsoft Surface Pro 6 / Intel UHD 620).
 * - Auto-detecta GPU integrada débil por cadena WEBGL_debug_renderer_info o perfil de hardware.
 * - Reduce la escala de renderizado (0.58x, nunca nativo 2736×1824), apaga sombras y partículas de clima,
 *   y fija textura de pintura en 512px (vs 1024px en escritorio).
 * - Al desactivarlo o volver a Grabar, restaura el estado previo exacto sin afectar grabación/exportación.
 */

export class LiteModeManager {
  constructor({ renderer, sunLight, rainSystem, lowMistSystem, lightningSystem, onResize }) {
    this.renderer = renderer;
    this.sunLight = sunLight;
    this.rainSystem = rainSystem;
    this.lowMistSystem = lowMistSystem;
    this.lightningSystem = lightningSystem;
    this.onResize = onResize || (() => {});

    this.gpuRendererString = this._detectGpuString();
    this.autoDetected = this._shouldAutoEnable();
    this.enabled = false;
    this.renderScale = 0.58; // Dentro del rango 0.5-0.66 solicitado para Intel UHD 620

    this._savedState = null;
    this._onChange = () => {};
  }

  onChange(cb) {
    this._onChange = cb;
  }

  _detectGpuString() {
    try {
      const gl = this.renderer?.getContext?.();
      if (!gl) return '';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      }
      return String(gl.getParameter(gl.RENDERER) || '');
    } catch {
      return '';
    }
  }

  _shouldAutoEnable() {
    const gpu = this.gpuRendererString;
    if (/Intel.*(UHD|HD Graphics|Iris)/i.test(gpu)) return true;
    // Heurística adicional: pantallas HiDPI tipo Surface con <= 8 hilos
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 8) : 8;
    const isTouchSurface = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches && (navigator.maxTouchPoints || 0) >= 5;
    return isTouchSurface && dpr >= 1.5 && cores <= 8;
  }

  getPaintCanvasSize() {
    return this.enabled ? 512 : 1024;
  }

  setEnabled(active) {
    const next = Boolean(active);
    if (next === this.enabled) return;

    if (next) {
      // Guardar estado previo para restauración exacta
      this._savedState = {
        pixelRatio: this.renderer.getPixelRatio(),
        shadowEnabled: this.renderer.shadowMap.enabled,
        sunCastShadow: this.sunLight ? this.sunLight.castShadow : true,
        rainVisible: this.rainSystem?.mesh ? this.rainSystem.mesh.visible : true,
        mistVisible: this.lowMistSystem?.mesh ? this.lowMistSystem.mesh.visible : true,
        lightningVisible: this.lightningSystem?.group ? this.lightningSystem.group.visible : true,
      };

      // Aplicar perfil liviano (objetivo 60 fps en UHD 620)
      this.renderer.setPixelRatio(this.renderScale);
      this.renderer.shadowMap.enabled = false;
      if (this.sunLight) this.sunLight.castShadow = false;
      if (this.rainSystem?.mesh) this.rainSystem.mesh.visible = false;
      if (this.lowMistSystem?.mesh) this.lowMistSystem.mesh.visible = false;
      if (this.lightningSystem?.group) this.lightningSystem.group.visible = false;
      this.enabled = true;
    } else {
      // Restaurar estado completo para grabación/exportación
      if (this._savedState) {
        this.renderer.setPixelRatio(this._savedState.pixelRatio);
        this.renderer.shadowMap.enabled = this._savedState.shadowEnabled;
        if (this.sunLight) this.sunLight.castShadow = this._savedState.sunCastShadow;
        if (this.rainSystem?.mesh) this.rainSystem.mesh.visible = this._savedState.rainVisible;
        if (this.lowMistSystem?.mesh) this.lowMistSystem.mesh.visible = this._savedState.mistVisible;
        if (this.lightningSystem?.group) this.lightningSystem.group.visible = this._savedState.lightningVisible;
      }
      this.enabled = false;
    }

    this.onResize();
    this._onChange({
      enabled: this.enabled,
      autoDetected: this.autoDetected,
      renderScale: this.enabled ? this.renderScale : this.renderer.getPixelRatio(),
      paintSize: this.getPaintCanvasSize(),
      gpu: this.gpuRendererString,
    });
  }
}
