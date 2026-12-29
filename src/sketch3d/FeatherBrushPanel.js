/**
 * Panel vertical de pincel estilo Feather 3D para sketch3d.html.
 * - Soporta mouse, touch y stylus (Pointer Events + setPointerCapture).
 * - Color activo: tap (<6px) abre selector Hue Ring + SB Square + Hex + recientes;
 *   mantener y arrastrar (>=6px) ajusta Saturación (horizontal) y Brillo (vertical) en vivo.
 * - Sliders verticales de Tamaño (1..300 mm) y Opacidad (0..100%): arrastrar arriba/abajo,
 *   o tap sin arrastrar para expandir y abrir teclado numérico/input exacto (Enter confirma, Esc cancela).
 * - Cursor circular en vivo con diámetro real y color activo.
 */

const RECENT_COLORS_KEY = 'feather_recent_colors_v1';
const PRESSURE_KEY = 'feather_pressure_enabled_v1';
const DRAG_THRESHOLD_PX = 6;

const DEFAULT_RECENT_COLORS = [
  '#2b241d', '#e8e2d5', '#c9965b', '#6b5239',
  '#9ad1c2', '#5d8ea8', '#cf5444', '#d8a24a',
];

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

export function hexToRgb(hex) {
  const clean = String(hex || '#2b241d').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 43, g: 36, b: 29 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

export function rgbToHex(r, g, b) {
  const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max > 1e-6 ? d / max : 0;
  return { h, s, v: max };
}

export function hsvToRgb(h, s, v) {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hh < 60) { rn = c; gn = x; }
  else if (hh < 120) { rn = x; gn = c; }
  else if (hh < 180) { gn = c; bn = x; }
  else if (hh < 240) { gn = x; bn = c; }
  else if (hh < 300) { rn = x; bn = c; }
  else { rn = c; bn = x; }
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

export function hexToHsv(hex) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsv(r, g, b);
}

export function hsvToHex(h, s, v) {
  const { r, g, b } = hsvToRgb(h, s, v);
  return rgbToHex(r, g, b);
}

export class FeatherBrushPanel {
  constructor({
    stageEl,
    initialColor = '#2b241d',
    initialSizeMm = 32,
    initialOpacityPct = 100,
    onBrushTypeTap,
    onColorChange,
    onSizeChangeMm,
    onOpacityChangePct,
    onPressureChange,
    onEyedropperTap,
    getPxPerWorldUnit,
  }) {
    this.stageEl = stageEl;
    this.onBrushTypeTap = onBrushTypeTap;
    this.onColorChange = onColorChange;
    this.onSizeChangeMm = onSizeChangeMm;
    this.onOpacityChangePct = onOpacityChangePct;
    this.onPressureChange = onPressureChange;
    this.onEyedropperTap = onEyedropperTap;
    this.getPxPerWorldUnit = getPxPerWorldUnit;

    // Estado interno del panel
    this.colorHex = initialColor;
    this.hsv = hexToHsv(initialColor);
    this.sizeMm = clamp(Math.round(initialSizeMm), 1, 300);
    this.opacityPct = clamp(Math.round(initialOpacityPct), 0, 100);
    this.pressureEnabled = this._loadPressurePref();
    this.recentColors = this._loadRecentColors();

    // Referencias DOM
    this.btnBrushType = document.getElementById('btn-brush-type-dock');
    this.btnColor = document.getElementById('btn-sk-color');
    this.colorDragBadge = document.getElementById('color-drag-badge');
    this.colorPopover = document.getElementById('color-popover');
    this.wheelCanvas = document.getElementById('color-wheel-canvas');
    this.wheelCtx = this.wheelCanvas?.getContext('2d') || null;
    this.inpHex = document.getElementById('inp-color-hex');
    this.recentRow = document.getElementById('recent-colors-row');
    this.btnColorEye = document.getElementById('btn-color-eyedropper');

    this.sizeTrack = document.getElementById('vslider-size');
    this.sizeFill = document.getElementById('vslider-size-fill');
    this.sizeValEl = document.getElementById('val-sk-width');

    this.opacityTrack = document.getElementById('vslider-opacity');
    this.opacityFill = document.getElementById('vslider-opacity-fill');
    this.opacityValEl = document.getElementById('val-sk-opacity');

    this.btnPressure = document.getElementById('btn-pressure-toggle');

    this.numpadPopover = document.getElementById('slider-numpad-popover');
    this.numpadTitle = document.getElementById('numpad-title');
    this.numpadInput = document.getElementById('numpad-input');
    this.numpadUnit = document.getElementById('numpad-unit');
    this._numpadTarget = null; // 'size' | 'opacity' | null

    this.liveCursor = document.getElementById('brush-live-cursor');
    this._cursorHideTimer = null;

    this._initBrushTypeButton();
    this._initColorCircle();
    this._initColorWheel();
    this._initVerticalSlider({
      kind: 'size',
      trackEl: this.sizeTrack,
      min: 1,
      max: 300,
      getVal: () => this.sizeMm,
      setVal: (v) => this.setSizeMm(v, { emit: true, showCursor: true }),
    });
    this._initVerticalSlider({
      kind: 'opacity',
      trackEl: this.opacityTrack,
      min: 0,
      max: 100,
      getVal: () => this.opacityPct,
      setVal: (v) => this.setOpacityPct(v, { emit: true }),
    });
    this._initNumpad();
    this._initPressureToggle();
    this._initLiveCursor();
    this._initGlobalCloseHandlers();

    // Sincronizar UI inicial
    this.setColor(this.colorHex, { emit: false, pushRecent: false });
    this.setSizeMm(this.sizeMm, { emit: false });
    this.setOpacityPct(this.opacityPct, { emit: false });
    this.setPressureEnabled(this.pressureEnabled, { emit: true, save: false });
    this._renderRecentColors();
  }

  _loadPressurePref() {
    try {
      const saved = localStorage.getItem(PRESSURE_KEY);
      if (saved === '0') return false;
      if (saved === '1') return true;
    } catch { /* ignorar */ }
    return true;
  }

  _loadRecentColors() {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_COLORS_KEY) || 'null');
      if (Array.isArray(raw) && raw.length > 0) return raw.slice(0, 8);
    } catch { /* ignorar */ }
    return [...DEFAULT_RECENT_COLORS];
  }

  _saveRecentColors() {
    try {
      localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(this.recentColors.slice(0, 8)));
    } catch { /* ignorar */ }
  }

  _pushRecentColor(hex) {
    const norm = hex.toLowerCase();
    this.recentColors = [norm, ...this.recentColors.filter((c) => c.toLowerCase() !== norm)].slice(0, 8);
    this._saveRecentColors();
    this._renderRecentColors();
  }

  _renderRecentColors() {
    if (!this.recentRow) return;
    this.recentRow.innerHTML = '';
    this.recentColors.forEach((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-swatch' + (hex.toLowerCase() === this.colorHex.toLowerCase() ? ' active' : '');
      btn.style.background = hex;
      btn.title = hex;
      btn.addEventListener('click', () => {
        this.setColor(hex, { emit: true, pushRecent: false });
      });
      this.recentRow.appendChild(btn);
    });
  }

  // ==================== 1. TIPO DE PINCEL ====================

  _initBrushTypeButton() {
    this.btnBrushType?.addEventListener('click', () => {
      this.closeColorPopover();
      this.closeNumpad();
      this.onBrushTypeTap?.();
    });
  }

  setBrushTypeIcon(brush) {
    if (!this.btnBrushType) return;
    this.btnBrushType.textContent = brush === 'flat' ? '🎨' : brush === 'tube' ? '◉' : '✒';
  }

  // ==================== 2. COLOR ACTIVO (TAP = POPOVER, ARRASTRE = S/B EN VIVO) ====================

  _initColorCircle() {
    if (!this.btnColor) return;
    let down = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startS = 0;
    let startV = 0;

    this.btnColor.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      down = true;
      dragging = false;
      startX = e.clientX;
      startY = e.clientY;
      startS = this.hsv.s;
      startV = this.hsv.v;
      try { this.btnColor.setPointerCapture(e.pointerId); } catch { /* ignorar */ }
    });

    this.btnColor.addEventListener('pointermove', (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        dragging = true;
        // Al arrastrar no se abre el popover
        this.closeColorPopover();
        this.closeNumpad();
      }
      if (!dragging) return;

      // Arrastre horizontal = Saturación, arrastre vertical (arriba = más brillo) = Brillo
      const nextS = clamp(startS + dx / 160, 0, 1);
      const nextV = clamp(startV - dy / 160, 0, 1);
      this.hsv.s = nextS;
      this.hsv.v = nextV;
      const hex = hsvToHex(this.hsv.h, nextS, nextV);
      this.setColor(hex, { emit: true, pushRecent: false, preserveHue: true });

      if (this.colorDragBadge) {
        this.colorDragBadge.textContent = `S ${Math.round(nextS * 100)}% · B ${Math.round(nextV * 100)}%`;
        this.colorDragBadge.classList.remove('hidden');
      }
    });

    const finish = (e) => {
      if (!down) return;
      down = false;
      try { this.btnColor.releasePointerCapture(e.pointerId); } catch { /* ignorar */ }
      if (this.colorDragBadge) this.colorDragBadge.classList.add('hidden');

      if (dragging) {
        this._pushRecentColor(this.colorHex);
      } else {
        // Tap limpio: abrir/cerrar popover de color
        this.closeNumpad();
        const willOpen = this.colorPopover?.classList.contains('hidden');
        this.colorPopover?.classList.toggle('hidden', !willOpen);
        if (willOpen) this._drawColorWheel();
      }
    };

    this.btnColor.addEventListener('pointerup', finish);
    this.btnColor.addEventListener('pointercancel', finish);
  }

  closeColorPopover() {
    this.colorPopover?.classList.add('hidden');
  }

  setColor(hex, { emit = true, pushRecent = false, preserveHue = false } = {}) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    this.colorHex = hex.toLowerCase();
    const nextHsv = hexToHsv(this.colorHex);
    if (preserveHue) {
      this.hsv.s = nextHsv.s;
      this.hsv.v = nextHsv.v;
    } else {
      // Conservar tono previo si el color es acromático (gris/negro/blanco)
      if (nextHsv.s < 0.01) {
        this.hsv.s = nextHsv.s;
        this.hsv.v = nextHsv.v;
      } else {
        this.hsv = nextHsv;
      }
    }

    if (this.btnColor) this.btnColor.style.background = this.colorHex;
    if (this.inpHex && document.activeElement !== this.inpHex) {
      this.inpHex.value = this.colorHex;
    }
    this._drawColorWheel();
    this._renderRecentColors();
    this._updateLiveCursorStyle();
    if (pushRecent) this._pushRecentColor(this.colorHex);
    if (emit) this.onColorChange?.(this.colorHex);
  }

  // ==================== SELECTOR HUE RING + SB SQUARE ====================

  _initColorWheel() {
    if (!this.wheelCanvas || !this.wheelCtx) return;
    const size = 188;
    this.wheelCanvas.width = size;
    this.wheelCanvas.height = size;
    this._wheelGeom = {
      size,
      cx: size / 2,
      cy: size / 2,
      outerR: size / 2 - 4,
      innerR: size / 2 - 22,
    };
    const sqHalf = Math.floor((this._wheelGeom.innerR - 6) * Math.SQRT1_2);
    this._wheelGeom.sqX = this._wheelGeom.cx - sqHalf;
    this._wheelGeom.sqY = this._wheelGeom.cy - sqHalf;
    this._wheelGeom.sqSize = sqHalf * 2;

    let dragTarget = null; // 'hue' | 'sb' | null

    const updateFromPointer = (e) => {
      const rect = this.wheelCanvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * size;
      const y = ((e.clientY - rect.top) / rect.height) * size;
      const g = this._wheelGeom;

      if (dragTarget === 'hue') {
        const ang = Math.atan2(y - g.cy, x - g.cx);
        this.hsv.h = ((ang * 180) / Math.PI + 360) % 360;
        const hex = hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);
        this.setColor(hex, { emit: true, pushRecent: false, preserveHue: true });
      } else if (dragTarget === 'sb') {
        const s = clamp((x - g.sqX) / g.sqSize, 0, 1);
        const v = clamp(1 - (y - g.sqY) / g.sqSize, 0, 1);
        this.hsv.s = s;
        this.hsv.v = v;
        const hex = hsvToHex(this.hsv.h, s, v);
        this.setColor(hex, { emit: true, pushRecent: false, preserveHue: true });
      }
    };

    this.wheelCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = this.wheelCanvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * size;
      const y = ((e.clientY - rect.top) / rect.height) * size;
      const g = this._wheelGeom;
      const dist = Math.hypot(x - g.cx, y - g.cy);

      if (dist >= g.innerR - 4 && dist <= g.outerR + 6) {
        dragTarget = 'hue';
      } else {
        dragTarget = 'sb';
      }
      try { this.wheelCanvas.setPointerCapture(e.pointerId); } catch { /* ignorar */ }
      updateFromPointer(e);
    });

    this.wheelCanvas.addEventListener('pointermove', (e) => {
      if (!dragTarget) return;
      updateFromPointer(e);
    });

    const endWheel = (e) => {
      if (!dragTarget) return;
      dragTarget = null;
      try { this.wheelCanvas.releasePointerCapture(e.pointerId); } catch { /* ignorar */ }
      this._pushRecentColor(this.colorHex);
    };
    this.wheelCanvas.addEventListener('pointerup', endWheel);
    this.wheelCanvas.addEventListener('pointercancel', endWheel);

    // Input HEX manual
    this.inpHex?.addEventListener('change', () => {
      let raw = this.inpHex.value.trim();
      if (!raw.startsWith('#')) raw = `#${raw}`;
      if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
        this.setColor(raw, { emit: true, pushRecent: true });
      } else {
        this.inpHex.value = this.colorHex;
      }
    });
    this.inpHex?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeColorPopover();
      } else if (e.key === 'Enter') {
        this.inpHex.blur();
      }
    });

    this.btnColorEye?.addEventListener('click', () => {
      this.closeColorPopover();
      this.onEyedropperTap?.();
    });

    this._drawColorWheel();
  }

  _drawColorWheel() {
    const ctx = this.wheelCtx;
    const g = this._wheelGeom;
    if (!ctx || !g) return;

    ctx.clearRect(0, 0, g.size, g.size);

    // 1. Anillo de tono (Hue ring)
    const ringWidth = g.outerR - g.innerR;
    const midR = (g.outerR + g.innerR) * 0.5;
    for (let deg = 0; deg < 360; deg += 2) {
      const a0 = ((deg - 1) * Math.PI) / 180;
      const a1 = ((deg + 2) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, midR, a0, a1);
      ctx.strokeStyle = `hsl(${deg}, 100%, 50%)`;
      ctx.lineWidth = ringWidth;
      ctx.stroke();
    }

    // 2. Cuadrado interior Saturación / Brillo (SB square)
    ctx.save();
    ctx.fillStyle = `hsl(${this.hsv.h}, 100%, 50%)`;
    ctx.fillRect(g.sqX, g.sqY, g.sqSize, g.sqSize);

    const gradWhite = ctx.createLinearGradient(g.sqX, g.sqY, g.sqX + g.sqSize, g.sqY);
    gradWhite.addColorStop(0, 'rgba(255,255,255,1)');
    gradWhite.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradWhite;
    ctx.fillRect(g.sqX, g.sqY, g.sqSize, g.sqSize);

    const gradBlack = ctx.createLinearGradient(g.sqX, g.sqY, g.sqX, g.sqY + g.sqSize);
    gradBlack.addColorStop(0, 'rgba(0,0,0,0)');
    gradBlack.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = gradBlack;
    ctx.fillRect(g.sqX, g.sqY, g.sqSize, g.sqSize);
    ctx.restore();

    // 3. Indicador de tono en el anillo
    const hRad = (this.hsv.h * Math.PI) / 180;
    const hx = g.cx + Math.cos(hRad) * midR;
    const hy = g.cy + Math.sin(hRad) * midR;
    ctx.beginPath();
    ctx.arc(hx, hy, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${this.hsv.h}, 100%, 50%)`;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // 4. Indicador de Saturación/Brillo dentro del cuadrado
    const sbx = g.sqX + this.hsv.s * g.sqSize;
    const sby = g.sqY + (1 - this.hsv.v) * g.sqSize;
    ctx.beginPath();
    ctx.arc(sbx, sby, 6, 0, Math.PI * 2);
    ctx.fillStyle = this.colorHex;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  // ==================== 3 y 4. SLIDERS VERTICALES TÁCTILES + NUMPAD ====================

  _initVerticalSlider({ kind, trackEl, min, max, getVal, setVal }) {
    if (!trackEl) return;
    let down = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;

    const valueFromClientY = (clientY) => {
      const rect = trackEl.getBoundingClientRect();
      // Arriba = máximo, abajo = mínimo
      const ratio = clamp(1 - (clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      return Math.round(min + ratio * (max - min));
    };

    trackEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      down = true;
      dragging = false;
      startX = e.clientX;
      startY = e.clientY;
      try { trackEl.setPointerCapture(e.pointerId); } catch { /* ignorar */ }
    });

    trackEl.addEventListener('pointermove', (e) => {
      if (!down) return;
      if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) >= DRAG_THRESHOLD_PX) {
        dragging = true;
        this.closeColorPopover();
        this.closeNumpad();
        trackEl.classList.add('is-dragging');
      }
      if (!dragging) return;
      setVal(valueFromClientY(e.clientY));
      if (kind === 'size') {
        this._showCenterPreviewCursor();
      }
    });

    const endSlider = (e) => {
      if (!down) return;
      down = false;
      trackEl.classList.remove('is-dragging');
      try { trackEl.releasePointerCapture(e.pointerId); } catch { /* ignorar */ }
      if (!dragging) {
        // Tap sin arrastrar -> expandir slider y abrir teclado numérico exacto
        this._openNumpad(kind, getVal());
      }
    };

    trackEl.addEventListener('pointerup', endSlider);
    trackEl.addEventListener('pointercancel', endSlider);
  }

  setSizeMm(mm, { emit = true, showCursor = false } = {}) {
    const clamped = clamp(Math.round(Number(mm) || 1), 1, 300);
    this.sizeMm = clamped;
    const pct = ((clamped - 1) / (300 - 1)) * 100;
    if (this.sizeFill) this.sizeFill.style.height = `${pct}%`;
    if (this.sizeValEl) this.sizeValEl.textContent = `${clamped}`;
    this._updateLiveCursorStyle();
    if (showCursor) this._showCenterPreviewCursor();
    if (emit) this.onSizeChangeMm?.(clamped);
  }

  setOpacityPct(pct, { emit = true } = {}) {
    const clamped = clamp(Math.round(Number(pct)), 0, 100);
    this.opacityPct = Number.isFinite(clamped) ? clamped : 100;
    if (this.opacityFill) this.opacityFill.style.height = `${this.opacityPct}%`;
    if (this.opacityValEl) this.opacityValEl.textContent = `${this.opacityPct}%`;
    if (emit) this.onOpacityChangePct?.(this.opacityPct);
  }

  _initNumpad() {
    if (!this.numpadPopover) return;
    this.numpadPopover.querySelectorAll('[data-np-digit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.numpadInput) return;
        const d = btn.dataset.npDigit;
        if (this.numpadInput.dataset.fresh === '1') {
          this.numpadInput.value = d;
          this.numpadInput.dataset.fresh = '0';
        } else if (this.numpadInput.value.length < 3) {
          this.numpadInput.value += d;
        }
      });
    });

    document.getElementById('btn-np-back')?.addEventListener('click', () => {
      if (!this.numpadInput) return;
      this.numpadInput.dataset.fresh = '0';
      this.numpadInput.value = this.numpadInput.value.slice(0, -1);
    });

    document.getElementById('btn-np-ok')?.addEventListener('click', () => this._confirmNumpad());
    document.getElementById('btn-np-cancel')?.addEventListener('click', () => this.closeNumpad());

    this.numpadInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._confirmNumpad();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeNumpad();
      }
    });
  }

  _openNumpad(kind, currentValue) {
    this.closeColorPopover();
    this._numpadTarget = kind;
    this.sizeTrack?.classList.toggle('is-expanded', kind === 'size');
    this.opacityTrack?.classList.toggle('is-expanded', kind === 'opacity');
    if (this.numpadTitle) {
      this.numpadTitle.textContent = kind === 'size' ? 'Tamaño (1–300 mm)' : 'Opacidad (0–100%)';
    }
    if (this.numpadUnit) {
      this.numpadUnit.textContent = kind === 'size' ? 'mm' : '%';
    }
    if (this.numpadInput) {
      this.numpadInput.min = kind === 'size' ? '1' : '0';
      this.numpadInput.max = kind === 'size' ? '300' : '100';
      this.numpadInput.value = String(currentValue);
      this.numpadInput.dataset.fresh = '1';
    }
    this.numpadPopover?.classList.remove('hidden');
    this.numpadInput?.focus();
    this.numpadInput?.select();
  }

  _confirmNumpad() {
    if (!this._numpadTarget || !this.numpadInput) return;
    const val = Number(this.numpadInput.value);
    if (Number.isFinite(val)) {
      if (this._numpadTarget === 'size') {
        this.setSizeMm(val, { emit: true, showCursor: true });
      } else {
        this.setOpacityPct(val, { emit: true });
      }
    }
    this.closeNumpad();
  }

  closeNumpad() {
    this._numpadTarget = null;
    this.sizeTrack?.classList.remove('is-expanded');
    this.opacityTrack?.classList.remove('is-expanded');
    this.numpadPopover?.classList.add('hidden');
  }

  // ==================== 5. TOGGLE DE PRESIÓN ====================

  _initPressureToggle() {
    this.btnPressure?.addEventListener('click', () => {
      this.setPressureEnabled(!this.pressureEnabled, { emit: true, save: true });
    });
  }

  setPressureEnabled(enabled, { emit = true, save = true } = {}) {
    this.pressureEnabled = Boolean(enabled);
    if (this.btnPressure) {
      this.btnPressure.classList.toggle('active', this.pressureEnabled);
      this.btnPressure.setAttribute('aria-pressed', this.pressureEnabled ? 'true' : 'false');
      this.btnPressure.title = this.pressureEnabled
        ? 'Presión del lápiz ACTIVA (toca para tamaño constante)'
        : 'Presión del lápiz DESACTIVADA (tamaño constante)';
    }
    if (save) {
      try { localStorage.setItem(PRESSURE_KEY, this.pressureEnabled ? '1' : '0'); } catch { /* ignorar */ }
    }
    if (emit) this.onPressureChange?.(this.pressureEnabled);
  }

  // ==================== CURSOR CIRCULAR EN VIVO ====================

  _initLiveCursor() {
    if (!this.liveCursor || !this.stageEl) return;

    const moveCursor = (e) => {
      // Mostrar cursor circular sobre el lienzo con mouse o lápiz
      if (e.pointerType === 'touch') {
        this.liveCursor.classList.add('hidden');
        return;
      }
      this._positionLiveCursor(e.clientX, e.clientY);
    };

    this.stageEl.addEventListener('pointermove', moveCursor);
    this.stageEl.addEventListener('pointerenter', moveCursor);
    this.stageEl.addEventListener('pointerleave', () => {
      this.liveCursor.classList.add('hidden');
    });
  }

  _computeCursorDiameterPx() {
    const pxPerUnit = this.getPxPerWorldUnit ? this.getPxPerWorldUnit() : 140;
    const worldDiameter = this.sizeMm / 1000;
    return clamp(worldDiameter * pxPerUnit, 5, 220);
  }

  _updateLiveCursorStyle() {
    if (!this.liveCursor) return;
    const d = this._computeCursorDiameterPx();
    this.liveCursor.style.width = `${d}px`;
    this.liveCursor.style.height = `${d}px`;
    this.liveCursor.style.borderColor = this.colorHex;
    this.liveCursor.style.background = `${this.colorHex}26`;
  }

  _positionLiveCursor(x, y) {
    if (!this.liveCursor) return;
    this._updateLiveCursorStyle();
    this.liveCursor.style.left = `${x}px`;
    this.liveCursor.style.top = `${y}px`;
    this.liveCursor.classList.remove('hidden');
  }

  _showCenterPreviewCursor() {
    if (!this.liveCursor) return;
    this._positionLiveCursor(window.innerWidth * 0.5, window.innerHeight * 0.5);
    clearTimeout(this._cursorHideTimer);
    this._cursorHideTimer = setTimeout(() => {
      this.liveCursor?.classList.add('hidden');
    }, 900);
  }

  // ==================== CIERRE POR TAP EXTERNO O ESC ====================

  _initGlobalCloseHandlers() {
    window.addEventListener('pointerdown', (e) => {
      if (this.colorPopover && !this.colorPopover.classList.contains('hidden')) {
        if (!this.colorPopover.contains(e.target) && !this.btnColor?.contains(e.target)) {
          this.closeColorPopover();
        }
      }
      if (this.numpadPopover && !this.numpadPopover.classList.contains('hidden')) {
        if (
          !this.numpadPopover.contains(e.target) &&
          !this.sizeTrack?.contains(e.target) &&
          !this.opacityTrack?.contains(e.target)
        ) {
          this.closeNumpad();
        }
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeColorPopover();
        this.closeNumpad();
      }
    });
  }
}
